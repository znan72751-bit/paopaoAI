// Windows dictation receives echo-cancelled PCM from the renderer, never raw commands.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const CSHARP = `
using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Threading;
using System.Speech.Recognition;
using System.Speech.AudioFormat;
using System.Web.Script.Serialization;
// SAPI asks for Position/Length even for a live input stream.
public sealed class LiveAudioStream : Stream {
  readonly Stream input;
  long position;
  public LiveAudioStream(Stream input) { this.input = input; }
  public override bool CanRead { get { return true; } }
  public override bool CanSeek { get { return true; } }
  public override bool CanWrite { get { return false; } }
  public override long Length { get { return int.MaxValue; } }
  public override long Position { get { return position; } set { Seek(value, SeekOrigin.Begin); } }
  public override int Read(byte[] buffer, int offset, int count) {
    // SAPI treats a short pipe read as EOF, so fill its requested block.
    int total = 0;
    while (total < count) {
      int read = input.Read(buffer, offset + total, count - total);
      if (read == 0) break;
      total += read;
    }
    position += total; return total;
  }
  public override long Seek(long offset, SeekOrigin origin) {
    long target = origin == SeekOrigin.Current ? position + offset : offset;
    if (target != position) throw new NotSupportedException("Live audio cannot rewind");
    return position;
  }
  public override void Flush() { }
  public override void SetLength(long value) { throw new NotSupportedException(); }
  public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
}
public static class PaopaoDictation {
  static readonly object gate = new object();
  static void Emit(string type, string text, float confidence) {
    lock (gate) {
      Console.WriteLine(new JavaScriptSerializer().Serialize(new { type, text, confidence }));
      Console.Out.Flush();
    }
  }
  public static void Run() {
    Console.OutputEncoding = new UTF8Encoding(false);
    try {
      var info = SpeechRecognitionEngine.InstalledRecognizers().FirstOrDefault(r => r.Culture.Name.StartsWith("zh"));
      if (info == null) { Emit("error", "这台电脑尚未安装中文语音识别包，请在 Windows 语言设置中安装中文语音。", 0); return; }
      using (var engine = new SpeechRecognitionEngine(info))
      using (var done = new ManualResetEvent(false)) {
        engine.LoadGrammar(new DictationGrammar());
        engine.InitialSilenceTimeout = TimeSpan.Zero;
        engine.BabbleTimeout = TimeSpan.Zero;
        engine.EndSilenceTimeout = TimeSpan.FromMilliseconds(650);
        engine.EndSilenceTimeoutAmbiguous = TimeSpan.FromMilliseconds(850);
        engine.SpeechDetected += (s, e) => Emit("speech-start", "", 0);
        engine.SpeechHypothesized += (s, e) => Emit("partial", e.Result.Text, e.Result.Confidence);
        engine.SpeechRecognized += (s, e) => Emit("final", e.Result.Text, e.Result.Confidence);
        engine.SpeechRecognitionRejected += (s, e) => Emit("no-match", "", 0);
        engine.RecognizeCompleted += (s, e) => {
          if (e.Error != null) Emit("error", e.Error.Message, 0);
          Emit("completed", "ended=" + e.InputStreamEnded + "; cancelled=" + e.Cancelled, 0);
          done.Set();
        };
        engine.SetInputToAudioStream(new LiveAudioStream(Console.OpenStandardInput()), new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
        engine.RecognizeAsync(RecognizeMode.Multiple);
        Emit("ready", info.Name, 0);
        done.WaitOne();
      }
    } catch (Exception e) { Emit("error", e.Message, 0); }
  }
}
`;

function recognitionCommand() {
  return `$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\nAdd-Type -TypeDefinition @'\n${CSHARP}\n'@ -ReferencedAssemblies System.Speech,System.Web.Extensions,System.Core\n[PaopaoDictation]::Run()`;
}

function registerVoiceIpc({ ipcMain, app, allowedOrigin }) {
  const sessions = new Map();
  function allowed(sender) {
    try { return new URL(sender.getURL()).origin === new URL(allowedOrigin).origin; }
    catch { return false; }
  }
  function dispose(owner) {
    const entry = sessions.get(owner);
    if (!entry) return;
    sessions.delete(owner);
    entry.sender.removeListener('destroyed', entry.onDestroyed);
    clearTimeout(entry.timer);
    entry.resolve?.({ ok: false, reason: '语音会话已停止' });
    entry.child.stdin.destroy();
    entry.child.kill();
  }
  ipcMain.handle('voice:start', (event) => {
    const sender = event.sender;
    if (!allowed(sender)) return { ok: false, reason: '请从本机桌面主窗口开启语音对话' };
    if (process.platform !== 'win32') return { ok: false, reason: '当前连续语音仅支持 Windows 桌面版' };
    dispose(sender.id);
    const sessionId = randomUUID();
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(recognitionCommand(), 'utf16le').toString('base64')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const entry = { child, sender, sessionId, pending: '', ready: false, resolve: null, timer: null, onDestroyed: null };
    entry.onDestroyed = () => { if (sessions.get(sender.id) === entry) dispose(sender.id); };
    sessions.set(sender.id, entry);
    const emit = (data) => {
      if (sessions.get(sender.id) === entry && !sender.isDestroyed()) sender.send('voice:event', { ...data, sessionId });
    };
    const fail = (message) => {
      if (sessions.get(sender.id) !== entry) return;
      emit({ type: 'error', text: message });
      entry.resolve?.({ ok: false, reason: message });
      dispose(sender.id);
    };
    const result = new Promise(resolve => { entry.resolve = resolve; });
    entry.timer = setTimeout(() => fail('语音识别启动超时，请检查 Windows 中文语音包'), 20000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      entry.pending += chunk;
      if (entry.pending.length > 65536) return fail('语音识别返回数据异常');
      let newline;
      while ((newline = entry.pending.indexOf('\n')) !== -1) {
        const line = entry.pending.slice(0, newline).replace(/^\uFEFF/, '').trim();
        entry.pending = entry.pending.slice(newline + 1);
        if (!line) continue;
        let data;
        try { data = JSON.parse(line); } catch { continue; }
        if (data.type === 'error') { fail(data.text || '语音识别失败'); return; }
        if (data.type === 'ready') {
          entry.ready = true;
          clearTimeout(entry.timer);
          entry.resolve({ ok: true, sessionId, engine: data.text });
          entry.resolve = null;
        } else { emit(data); }
      }
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-1500); });
    child.stdin.on('error', error => fail('音频输入中断：' + error.message));
    child.on('error', error => fail('无法启动系统语音识别：' + error.message));
    child.on('close', () => fail(stderr.trim() || '语音识别已断开，请重新开启'));
    sender.once('destroyed', entry.onDestroyed);
    return result;
  });
  ipcMain.on('voice:audio', (event, sessionId, pcm) => {
    const entry = sessions.get(event.sender.id);
    if (!entry?.ready || entry.sessionId !== sessionId || !(pcm instanceof ArrayBuffer) || pcm.byteLength > 16384 || pcm.byteLength % 2) return;
    if (entry.child.stdin.writableLength > 64000) {
      event.sender.send('voice:event', { sessionId, type: 'error', text: '语音处理跟不上，请重新开启连续语音' });
      dispose(event.sender.id);
      return;
    }
    if (!entry.child.stdin.destroyed) entry.child.stdin.write(Buffer.from(pcm));
  });
  ipcMain.handle('voice:stop', (event, sessionId) => {
    if (sessions.get(event.sender.id)?.sessionId === sessionId) dispose(event.sender.id);
    return { ok: true };
  });
  app.on('before-quit', () => { for (const owner of sessions.keys()) dispose(owner); });
}

module.exports = { registerVoiceIpc, recognitionCommand };
