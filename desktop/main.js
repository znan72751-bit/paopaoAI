/**
 * paopaoAI 桌面应用主进程。
 *
 * 职责：
 *   1. 用项目自带的 Python 虚拟环境启动 FastAPI 后端；
 *   2. 等端口真的能连上再切入界面，避免白屏或「无法连接」；
 *   3. 退出时回收后端进程，不留孤儿；
 *   4. 记住窗口尺寸与位置。
 *
 * 之所以由 Electron 负责拉起后端，而不是让用户先开一个终端跑 uvicorn：
 * 这个应用的目标就是「双击即用」。后端的启动命令与 apps/api/run.py 等价。
 */

const {
  app, BrowserWindow, shell, dialog, ipcMain,
  Tray, Menu, nativeImage, screen, desktopCapturer, powerMonitor, Notification,
} = require('electron');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';        // 窗口自己访问后端用这个
// 后端要监听局域网，手机才连得上。安全性靠 lan.py 那道令牌：
// 本机来源免令牌，局域网来源必须带令牌。
// 另外 Windows 防火墙默认会拦入站连接，这是外面还有一道门。
const BIND_HOST = '0.0.0.0';
const PORT = Number(process.env.PAOPAO_PORT || 8731);
const APP_URL = `http://${HOST}:${PORT}/`;

/** 宠物窗口边长。正方形，泡泡在中间 */
const PET_SIZE = 160;

let backend = null;
let backendInfo = null;
let win = null;
let tray = null;
let petWin = null;
let petExpanded = false;
/** 宠物是否应该显示（用户可以从托盘菜单关掉它） */
let petEnabled = true;
let isQuitting = false;

// ------------------------------------------------------------------ 工具

/**
 * 找出该用哪个 Python、以及后端源码在哪。
 *
 * 两种形态：
 *   开发时 —— 项目里的 .venv（apps/api/.venv）
 *   打包后 —— 随包分发的自包含运行时 <resources>/runtime/python
 *
 * 之所以要自带运行时：虚拟环境不可重定位（site-packages 里记的是绝对路径），
 * 复制到别的机器就废了。可嵌入版 Python 没这个问题。
 */
function resolveBackend() {
  const packagedRoot = process.resourcesPath ?? '';

  if (app.isPackaged) {
    // 必须保持 apps/api 与 apps/web 的相对结构：后端的 config.py 用
    // API_DIR.parents[1] / "apps" / "web" 推前端目录，拆开就找不到静态资源了。
    const python = path.join(packagedRoot, 'runtime', 'python', 'python.exe');
    const apiDir = path.join(packagedRoot, 'apps', 'api');
    if (fs.existsSync(python) && fs.existsSync(apiDir)) {
      return { python, apiDir, kind: '打包运行时' };
    }
  }

  const apiDir = path.join(PROJECT_ROOT, 'apps', 'api');
  const candidates = [
    path.join(apiDir, '.venv', 'Scripts', 'python.exe'), // Windows 虚拟环境
    path.join(apiDir, '.venv', 'bin', 'python'), // macOS / Linux
    path.join(PROJECT_ROOT, 'desktop', 'runtime', 'python', 'python.exe'), // 本地自包含运行时
  ];
  const python = candidates.find((p) => fs.existsSync(p));
  return python ? { python, apiDir, kind: '本地虚拟环境' } : null;
}

/**
 * 找窗口/任务栏图标。
 *
 * 三个平台各要一种格式：Windows 用 .ico（多尺寸）、macOS 用 .icns、
 * Linux 用 .png。都从同一份设计稿导出，放在 apps/web/assets 下。
 * 打包后它们随 extraResources 一起进 resources/apps/web/assets。
 */
function resolveIcon() {
  const names =
    process.platform === 'darwin'
      ? ['app-icon.icns', 'app-icon.png']
      : ['app-icon.ico', 'app-icon.png'];
  const roots = [
    path.join(process.resourcesPath ?? '', 'apps', 'web', 'assets'),
    path.join(PROJECT_ROOT, 'apps', 'web', 'assets'),
  ];
  for (const name of names) {
    for (const root of roots) {
      const candidate = path.join(root, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

/** 端口能连上就说明后端已经 accept 连接了 */
function probe(port, timeout = 800) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: HOST, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function waitForBackend(timeoutMs = 90000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await probe(PORT)) return true;
    if (backend && backend.exitCode !== null) return false; // 进程已死，不必再等
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// ------------------------------------------------------------ 窗口状态记忆

function stateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveState() {
  // 主窗口和宠物各自记位置，所以是**合并**写而不是覆盖。
  // 早先这里在主窗口销毁后就整个 return，结果宠物的位置永远存不下来。
  const next = loadState();
  if (win && !win.isDestroyed()) {
    Object.assign(next, win.getNormalBounds(), { maximized: win.isMaximized() });
  }
  if (petWin && !petWin.isDestroyed()) {
    const b = petWin.getBounds();
    Object.assign(next, { petX: b.x + b.width - PET_SIZE, petY: b.y + b.height - PET_SIZE });
  }
  next.petEnabled = petEnabled;
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(next));
  } catch {
    /* 写不了就算了，不影响使用 */
  }
}

// ------------------------------------------------------------------ 后端

function startBackend() {
  const resolved = resolveBackend();
  if (!resolved) {
    dialog.showErrorBox(
      '找不到运行环境',
      '没有找到可用的 Python 运行时。\n\n' +
        '开发模式下需要先建虚拟环境：\n' +
        '  cd apps\\api\n' +
        '  python -m venv .venv\n' +
        '  .venv\\Scripts\\pip install -r requirements.txt\n\n' +
        `预期位置：\n${path.join(PROJECT_ROOT, 'apps', 'api', '.venv')}`
    );
    return false;
  }

  const { python, apiDir, kind } = resolved;
  backendInfo = resolved;
  process.stdout.write(`[paopao] 运行时：${kind} → ${python}\n`);

  // 打包后程序目录通常在 Program Files，不可写，所以数据库放到用户目录。
  // 开发时不动它，后端自己用 apps/api/data/paopao.db。
  const childEnv = { ...process.env };
  if (app.isPackaged) {
    childEnv.PAOPAO_DATABASE = path.join(app.getPath('userData'), 'paopao.db');
    // 告诉后端该去哪里读配置，所有面向用户的提示文案都用这个路径，
    // 不然打包后它会一直让用户去找并不存在的 apps/api/.env
    const envPath = ensureLocalEnvTemplate();
    if (envPath) childEnv.PAOPAO_CONFIG_PATH = envPath;
    Object.assign(childEnv, readLocalEnv());
  }

  backend = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:app', '--host', BIND_HOST, '--port', String(PORT), '--log-level', 'warning'],
    { cwd: apiDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: childEnv }
  );

  backend.stdout.on('data', (d) => process.stdout.write(`[paopao] ${d}`));
  backend.stderr.on('data', (d) => process.stderr.write(`[paopao] ${d}`));
  backend.on('exit', (code) => {
    process.stdout.write(`[paopao] 后端退出，code=${code}\n`);
    backend = null;
  });
  return true;
}

function stopBackend() {
  if (!backend) return;
  const proc = backend;
  backend = null;
  try {
    if (process.platform === 'win32') {
      // uvicorn 可能有子进程，用 taskkill 连树一起收掉
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    try { proc.kill(); } catch { /* 已经没了 */ }
  }
}

/**
 * 首次运行时写一份带注释的配置模板。
 *
 * 为什么不把 .env 直接打进安装包：那等于把 API Key 随安装包一起发出去。
 * 所以改成「运行时在用户目录生成一个空模板」，用户填完重启即可。
 */
function ensureLocalEnvTemplate() {
  const file = path.join(app.getPath('userData'), '.env');
  if (fs.existsSync(file)) return file;

  const template = `# paopaoAI 配置
#
# 这个文件是首次运行时自动生成的，不在安装包里 —— 这样把应用拷给别人时
# 不会连你自己的 API Key 一起送出去。填好保存后重启应用即可生效。

# DeepSeek（在 https://platform.deepseek.com 申请，按 token 计费）
DEEPSEEK_API_KEY=

# 通义千问（可选，不填就只显示 DeepSeek 的模型）
# QWEN_API_KEY=

# 默认模型：deepseek-chat / deepseek-reasoner / qwen-plus / qwen-max
# PAOPAO_DEFAULT_MODEL=deepseek-chat

# 接口地址，一般不用改
# DEEPSEEK_BASE_URL=https://api.deepseek.com
`;

  try {
    fs.writeFileSync(file, template, 'utf8');
    process.stdout.write(`[paopao] 已生成配置模板：${file}\n`);
    return file;
  } catch (error) {
    process.stderr.write(`[paopao] 写配置模板失败：${error.message}\n`);
    return null;
  }
}

/**
 * 从用户目录读 .env 并转成环境变量。
 *
 * 环境变量优先级高于 .env（后端配置层本来就是这么设计的），
 * 所以这里注入之后不需要改后端。
 */
function readLocalEnv() {
  const file = path.join(app.getPath('userData'), '.env');
  const out = {};
  if (!fs.existsSync(file)) return out;
  try {
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key) out[key] = value;
    }
    process.stdout.write(`[paopao] 已从用户目录读取 ${Object.keys(out).length} 项配置\n`);
  } catch (error) {
    process.stderr.write(`[paopao] 读取 .env 失败：${error.message}\n`);
  }
  return out;
}

// ------------------------------------------------------------------ 启动画面

const SPLASH = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden}
body{display:grid;place-items:center;background:#eaf0fb;
     font:14px/1.6 "Noto Sans SC","Microsoft YaHei UI",sans-serif;color:#697fa2}
.box{text-align:center}
h1{margin:0 0 6px;font-size:30px;color:#6b8cc4;letter-spacing:.5px}
p{margin:0;font-size:13px;color:#9aabc4}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#86a7d7;
     margin:0 3px;animation:b 1.2s ease-in-out infinite}
.dot:nth-child(2){animation-delay:.18s}.dot:nth-child(3){animation-delay:.36s}
@keyframes b{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-6px);opacity:1}}
</style></head><body><div class="box">
<h1>paopaoAI</h1>
<p>正在启动，请稍候 <span class="dot"></span><span class="dot"></span><span class="dot"></span></p>
</div></body></html>`;

// ------------------------------------------------------------------ 主流程

// ------------------------------------------------------------------ 托盘

/**
 * 系统托盘。
 *
 * 它存在的理由不只是「方便」：关掉窗口就退出的话，后端会被一起杀掉，
 * 定时任务就永远不会到点触发。托盘让应用能待在后台继续干活，
 * 同时给用户一个明确的入口（显示界面 / 桌面宠物 / 退出）。
 */
function createTray() {
  if (tray) return;

  // .ico 里含 16x16，正好是托盘要的尺寸，不用再单独准备
  const icon = resolveIcon();
  let image = icon ? nativeImage.createFromPath(icon) : nativeImage.createEmpty();
  if (process.platform === 'win32' && !image.isEmpty()) {
    image = image.resize({ width: 16, height: 16 });
  }
  tray = new Tray(image);
  tray.setToolTip('paopaoAI');
  refreshTrayMenu();
  process.stdout.write('[paopao] 系统托盘已创建（关窗不退出，后端继续跑）\n');

  // 单击托盘：在主界面和隐藏之间切换
  tray.on('click', () => toggleMainWindow());
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示主界面', click: () => showMainWindow() },
      { label: '停止桌面观察', click: () => workMode.stop() },
      {
        label: '桌面宠物',
        type: 'checkbox',
        checked: petEnabled,
        click: (item) => setPetEnabled(item.checked),
      },
      { type: 'separator' },
      {
        label: '退出 paopaoAI',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ])
  );
}

function showMainWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleMainWindow() {
  if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) {
    win.hide();
  } else {
    showMainWindow();
  }
}

// ------------------------------------------------------------------ 宠物

/** 默认位置：主屏工作区右下角，留一点边距 */
function defaultPetPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: Math.round(workArea.x + workArea.width - PET_SIZE - 32),
    y: Math.round(workArea.y + workArea.height - PET_SIZE - 32),
  };
}

function createPetWindow() {
  if (petWin && !petWin.isDestroyed()) return;
  petExpanded = false;

  const saved = loadState();
  const fallback = defaultPetPosition();

  petWin = new BrowserWindow({
    width: PET_SIZE,
    height: PET_SIZE,
    x: Number.isFinite(saved.petX) ? saved.petX : fallback.x,
    y: Number.isFinite(saved.petY) ? saved.petY : fallback.y,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,   // 不在任务栏占一格
    hasShadow: false,    // 透明窗口加阴影会露出生硬的方框
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  });

  // 'floating' 会浮在普通窗口之上，但**不会盖住全屏应用**。
  // 换成 'screen-saver' 就会盖在全屏视频上 —— 那是骚扰，不做。
  petWin.setAlwaysOnTop(true, 'floating');
  petWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });

  petWin.loadURL(`${APP_URL}pet.html`);

  petWin.once('ready-to-show', () => {
    if (petEnabled) petWin.show();
    process.stdout.write(
      `[paopao] 桌面宠物已创建 ${PET_SIZE}x${PET_SIZE} @(${petWin.getBounds().x},${petWin.getBounds().y})` +
      `  显示=${petWin.isVisible()}\n`
    );
  });
  petWin.on('closed', () => { petWin = null; });
}

function setPetEnabled(on) {
  petEnabled = Boolean(on);
  saveState();
  refreshTrayMenu();
  if (petEnabled) {
    if (!petWin || petWin.isDestroyed()) createPetWindow();
    else petWin.show();
  } else if (petWin && !petWin.isDestroyed()) {
    workMode.stop();
    petWin.hide();
  }
}

// ------------------------------------------------------------------ 宠物 IPC

function registerPetIpc() {
  ipcMain.on('companion:claim-voice', event => {
    const peers=[win,petWin].filter(window=>window&&!window.isDestroyed()).map(window=>window.webContents);
    if(!peers.includes(event.sender)) return;
    for(const peer of peers) if(peer!==event.sender) peer.send('companion:stop-voice');
  });
  ipcMain.on('pet:expand', (event, expanded) => {
    if(!petWin || petWin.isDestroyed() || event.sender !== petWin.webContents || petExpanded===Boolean(expanded)) return;
    const b=petWin.getBounds();
    const area=screen.getDisplayMatching(b).workArea;
    petExpanded=Boolean(expanded);
    const width=petExpanded?Math.min(430,area.width):PET_SIZE;
    const height=petExpanded?Math.min(570,area.height):PET_SIZE;
    petWin.setBounds({x:Math.max(area.x,Math.min(b.x+b.width-width,area.x+area.width-width)),y:Math.max(area.y,Math.min(b.y+b.height-height,area.y+area.height-height)),width,height});
  });
  // 主窗口上报表情 → 转发给宠物
  ipcMain.on('pet:state', (_event, state) => {
    if (petWin && !petWin.isDestroyed()) {
      petWin.webContents.send('pet:state', state);
    }
  });

  ipcMain.on('pet:move', (_event, { x, y }) => {
    if (petWin && !petWin.isDestroyed()) petWin.setPosition(Math.round(x), Math.round(y));
  });

  ipcMain.on('pet:end-drag', () => saveState());

  ipcMain.on('pet:open-main', () => showMainWindow());

  ipcMain.on('pet:context-menu', () => {
    if (!petWin || petWin.isDestroyed()) return;
    Menu.buildFromTemplate([
      { label: '打开 paopaoAI', click: () => showMainWindow() },
      { type: 'separator' },
      { label: '隐藏宠物', click: () => setPetEnabled(false) },
      {
        label: '退出 paopaoAI',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]).popup({ window: petWin });
  });
}

async function createWindow() {
  const saved = loadState();

  win = new BrowserWindow({
    width: saved.width ?? 1440,
    height: saved.height ?? 900,
    x: saved.x,
    y: saved.y,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#eaf0fb', // 与设计底色一致，避免加载瞬间闪白
    title: 'paopaoAI',
    icon: resolveIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // 只为了让主窗口能把「正在回复」报给主进程，进而驱动宠物表情。
      // 暴露的能力极窄，见 preload.js。
      preload: path.join(__dirname, 'preload.js'),
      // 朗读的音频由页面播放。**回复到达时用户没有做任何操作**，
      // Chromium 默认会拦掉这种「无手势自动播放」—— 表现为
      // 「点了朗读有声音，但回复不念」。桌面应用里没有这个顾虑，
      // 直接放开。
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  // 外部链接交给系统浏览器，不要在应用窗口里打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(APP_URL)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  ['resize', 'move', 'maximize', 'unmaximize'].forEach((evt) =>
    win.on(evt, () => saveState())
  );
  // 关闭窗口不退出，收进托盘 —— 这样后端继续跑，定时任务才会真的到点触发。
  // 想真退出用托盘菜单里的「退出」，那时 isQuitting 已经是 true。
  win.on('close', (event) => {
    saveState();
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; });

  // 先显示启动画面
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(SPLASH));

  const ready = await waitForBackend();
  if (!ready) {
    await win.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(
          `<!DOCTYPE html><meta charset="utf-8"><body style="font:14px/1.7 system-ui;padding:48px;background:#eaf0fb;color:#4f6381">
           <h2 style="color:#e0685f">后端启动失败</h2>
           <p>请在终端里手动跑一次，看具体报错：</p>
           <pre style="background:#fff;padding:14px;border-radius:10px">cd apps\\api\n.venv\\Scripts\\python.exe run.py</pre>
           <p>常见原因：虚拟环境缺失、依赖未安装、端口 ${PORT} 被占用。</p></body>`
        )
    );
    win.show();
    return;
  }

  await win.loadURL(APP_URL);
  win.show();
  win.focus();

  // 开发用：--screenshot=<路径> 时截下窗口内容后退出。
  // 这样自动化验证能看到 Electron 里的真实渲染，而不只是「后端起来了」。
  const shotArg = process.argv.find((a) => a.startsWith('--screenshot='));
  if (shotArg) {
    await new Promise((r) => setTimeout(r, 3500));
    try {
      const image = await win.webContents.capturePage();
      ftmpWrite(shotArg.slice('--screenshot='.length), image.toPNG());
      process.stdout.write('[paopao] 已截图\n');
    } catch (error) {
      process.stderr.write(`[paopao] 截图失败: ${error.message}\n`);
    }
    // 截图是给自动化验证用的，必须真的退出 —— 否则托盘会让进程一直挂着，
    // 后端的存亡也就说不清了。所以这里绕过「关窗不退出」直接退。
    isQuitting = true;
    app.quit();
  }
}

function ftmpWrite(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

// 单实例：第二次启动时聚焦已有窗口，而不是再起一个后端
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // 必须 show()，不能只 focus()。
    //
    // 「关窗不退出」之后，窗口的状态是**隐藏**而不是最小化。
    // 对一个隐藏的窗口调 focus() 是没有任何视觉效果的 ——
    // 用户点桌面图标发现什么也没发生，就会以为应用打不开了。
    // （这个 bug 是加了托盘之后才有的：以前关窗就是真退出，
    //   再点图标会重新启动，看不出问题。）
    showMainWindow();
  });

  app.whenReady().then(async () => {
    // 端口已被占用说明后端已在跑（比如开发者自己起了一个），直接复用
    const already = await probe(PORT);
    if (!already && !startBackend()) return;

    registerPetIpc();
    await createWindow();

    // 托盘 + 宠物。顺序要紧：托盘先建好，用户才有一个明确的退出入口，
    // 否则「关窗不退出」会让人以为关不掉。
    createTray();
    const saved = loadState();
    petEnabled = saved.petEnabled !== false; // 默认开
    if (petEnabled) createPetWindow();

    // 自动化验证用的自检：关掉主窗口，看它是不是真的留在后台。
    // 这条路径用户走不到（用户是点窗口的 ×），但它是「关窗不退出」的
    // 唯一可靠证据 —— 光看代码不算。
    if (process.argv.includes('--test-tray')) {
      await new Promise((r) => setTimeout(r, 4000));
      win.close();
      await new Promise((r) => setTimeout(r, 3000));
      const alive = await probe(PORT);

      // 把宠物也截一份（透明窗口，PNG 保留 alpha）——
      // 光看日志「宠物还在」不够，得看到它长什么样。
      const petShotArg = process.argv.find((a) => a.startsWith('--pet-shot='));
      if (petShotArg && petWin && !petWin.isDestroyed()) {
        try {
          const img = await petWin.webContents.capturePage();
          ftmpWrite(petShotArg.slice('--pet-shot='.length), img.toPNG());
          process.stdout.write(`[paopao] 宠物已截图\n`);
        } catch (error) {
          process.stderr.write(`[paopao] 宠物截图失败: ${error.message}\n`);
        }
      }

      // 逐个表情截图。
      //
      // 为什么要这么测：表情是「主窗口 → 主进程 → 宠物窗口 → CSS 类」四段接力，
      // 光看代码或只看空闲态，中间任何一段断了都发现不了 ——
      // 比如 IPC 通道名写错、preload 没暴露 onPetState、data-state 名字对不上。
      // 这里直接把四种状态推给宠物窗口，各截一张。
      const statesArg = process.argv.find((a) => a.startsWith('--pet-states='));
      if (statesArg && petWin && !petWin.isDestroyed()) {
        const dir = statesArg.slice('--pet-states='.length);
        for (const state of ['idle', 'thinking', 'done', 'error']) {
          petWin.webContents.send('pet:state', state);
          // 一次性动画（done/error）要等它播到最有辨识度的那一帧
          await new Promise((r) => setTimeout(r, state === 'idle' ? 900 : 380));
          try {
            const img = await petWin.webContents.capturePage();
            ftmpWrite(path.join(dir, `pet-${state}.png`), img.toPNG());
            process.stdout.write(`[paopao] 已截表情 ${state}\n`);
          } catch (error) {
            process.stderr.write(`[paopao] 截 ${state} 失败: ${error.message}\n`);
          }
        }
      }

      process.stdout.write(
        '[paopao] 关窗后自检：\n' +
          `     主窗口已隐藏 = ${!win.isVisible()}\n` +
          `     窗口对象还在 = ${!win.isDestroyed()}\n` +
          `     托盘还在     = ${Boolean(tray)}\n` +
          `     宠物还在     = ${Boolean(petWin && !petWin.isDestroyed())}\n` +
          `     后端仍在线   = ${alive}\n`
      );
      isQuitting = true;
      app.quit();
      return;
    }

    app.on('activate', () => {
      if (!win || win.isDestroyed()) createWindow();
      else showMainWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    saveState();
    stopBackend();
    if (tray) {
      tray.destroy();
      tray = null;
    }
    if (petWin && !petWin.isDestroyed()) petWin.destroy();
  });

  app.on('window-all-closed', () => {
    // 托盘还在就继续待在后台：后端不停，定时任务才能到点触发。
    // 真正退出走托盘菜单里的「退出」，那时 isQuitting 已经是 true。
    if (isQuitting || !tray) {
      stopBackend();
      if (process.platform !== 'darwin') app.quit();
    }
  });

  // 兜底：进程被强杀时也尽量回收后端
  ['SIGINT', 'SIGTERM', 'exit'].forEach((sig) =>
    process.on(sig, () => {
      if (!isQuitting) stopBackend();
    })
  );
}

ipcMain.handle('paopao:port', () => PORT);

require('./voice-recognizer.js').registerVoiceIpc({ ipcMain, app, allowedOrigin: APP_URL });
const workMode = require('./work-mode.js').registerWorkModeIpc({
  app, ipcMain, desktopCapturer, screen, powerMonitor, BrowserWindow, Notification,
  allowedOrigin:APP_URL,
  runtimeRoot:process.env.PAOPAO_LOCAL_AI_DIR || path.join(app.isPackaged ? path.dirname(app.getPath('exe')) : PROJECT_ROOT, 'local-ai'),
  showMain:showMainWindow,
  getPeerContents:()=>[win,petWin].filter(window=>window&&!window.isDestroyed()).map(window=>window.webContents),
  getPetContents:()=>petEnabled&&petWin&&!petWin.isDestroyed()&&petWin.isVisible()?petWin.webContents:null,
});

// ---------------------------------------------------------------- 朗读
require('./image-generation.js').registerImageGenerationIpc({
  app,ipcMain,dialog,shell,allowedOrigin:APP_URL,
  getPeerContents:()=>[win,petWin].filter(window=>window&&!window.isDestroyed()).map(window=>window.webContents),
  workMode,
  runtimeDir:path.join(process.env.PAOPAO_LOCAL_AI_DIR || path.join(app.isPackaged ? path.dirname(app.getPath('exe')) : PROJECT_ROOT,'local-ai'),'comfy'),
});
//
// **为什么不用浏览器自带的语音合成。**
//
// 实测（Windows + Chromium）：speak() 被接受、speaking 一直是 true，
// 但 onstart / onend / onerror 一个都不触发 —— 卡死，没有任何声音。
// 原因之一是这台机器上**所有中文声音都是「在线」声音**
// （Microsoft 晓晓/云希 Online），要联网到微软服务器；
// 拿不到就永远悬在那里。
//
// 而系统自己的 SAPI 是好的（实测能出声，中文声音 Microsoft Huihui）。
// 所以桌面端改走系统语音：**离线、免费、不依赖网络**。
//
// 文本通过 **stdin** 传给 PowerShell，而不是拼进命令行 ——
// 这样完全不用操心转义，中文、引号、换行都安全。
let speaking = null;

/**
 * 朗读的排查日志。
 *
 * 写文件而不是 console.log：安装版没有终端，看不到 stdout。
 * 「按了没声音」这种情况必须能区分三种可能：
 *   1. 新的 main.js 根本没被加载（还在跑旧的 asar）
 *   2. 加载了，但页面没调到 IPC
 *   3. 调到了，但 PowerShell 那边失败
 * 只有日志能把这三者分开。
 */
const SPEECH_LOG = path.join(require('node:os').tmpdir(), 'paopao-speech.log');

function speechLog(message) {
  try {
    fs.appendFileSync(
      SPEECH_LOG,
      `${new Date().toISOString()}  ${message}\n`,
      'utf8'
    );
  } catch {
    /* 日志写不进去不该影响功能 */
  }
}

speechLog('--- main.js 已加载（这一行证明新代码在跑）---');

// 让页面和 preload 也能往这个日志里写。
// 没有它的话，「页面到底有没有拿到 shell.speak」只能靠猜 ——
// 而这次的问题恰恰就出在那一层。
ipcMain.on('paopao:log', (_event, message) => speechLog(`[页面] ${message}`));

// 窗口生命周期也记下来。
// 上一次排查的盲点：日志显示 preload 没执行，但分不清是
// 「preload 有问题」还是「窗口压根还没加载」——
// 桌面应用可能启动时只驻留托盘，主窗口要用户点了才显示。
app.on('browser-window-created', (_event, win) => {
  speechLog(`创建窗口：${win.getTitle?.() ?? '(无标题)'}`);
  win.webContents.on('preload-error', (_e, preloadPath, error) => {
    // 这一条最关键：preload 抛错的话 exposeInMainWorld 就不会执行，
    // 页面里 window.paopaoShell 是 undefined，而且**主进程默认不报**。
    speechLog(`✗ preload 出错：${preloadPath} → ${error?.message ?? error}`);
  });
  win.webContents.on('did-finish-load', () => speechLog('页面加载完成（渲染端已启动）'));
  win.webContents.on('did-fail-load', (_e, code, desc) => speechLog(`✗ 页面加载失败：${code} ${desc}`));
  win.on('show', () => speechLog('窗口已显示'));
});

function stopSpeaking() {
  if (speaking) {
    try { speaking.kill(); } catch { /* 已经退出了就算了 */ }
    speaking = null;
  }
}

/**
 * 念一段话，**返回音频数据而不是直接播放**。
 *
 * 为什么不直接让 PowerShell 播（之前的做法）：
 *   实测合成是好的（能产出 6.16 秒的真实 WAV），但用户听不到。
 *   原因很可能是 Windows「音量合成器」是**按程序**分别控制的 ——
 *   应用调的是 powershell.exe，和别的程序是两个独立条目，
 *   那一条被静音或拉到 0 的话，就会「合成正常、退出码 0、就是没声音」。
 *
 *   所以改成：这里只负责**合成出 WAV**，把数据交给页面，
 *   由**应用自己**播放。声音从应用自己的音频通道出来，
 *   绕开 powershell.exe 的音量设置。
 *
 * 合成仍然走系统语音（离线、免费）。文本走 stdin，不经过命令行。
 */
function synthesize(text) {
  return new Promise((resolve) => {
    const wav = path.join(require('node:os').tmpdir(), `paopao-say-${require('node:crypto').randomUUID()}.wav`);
    const script = wav + '.ps1';

    const lines = [
      'Add-Type -AssemblyName System.Speech',
      '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      // 优先中文声音
      "$zh = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1",
      'if ($zh) { $s.SelectVoice($zh.VoiceInfo.Name) }',
      '$s.Rate = 1',
      '$s.Volume = 100',
      `$s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}')`,
      '$text = [Console]::In.ReadToEnd()',
      'if ($text) { $s.Speak($text) }',
      '$s.Dispose()',
    ];
    try {
      fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
    } catch (error) {
      speechLog(`✗ 合成脚本写入失败：${error.message}`);
      resolve(null);
      return;
    }

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }
    );
    speaking = child;
    child.stdin.on('error', () => {}); // A barge-in may close stdin mid-write.

    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString(); });

    child.on('error', (error) => {
      speechLog(`✗ 合成进程启动失败：${error.message}`);
      resolve(null);
    });

    child.on('close', (code) => {
      if (speaking === child) speaking = null;
      try { fs.unlinkSync(script); } catch { /* already removed */ }
      if (code && stderr) speechLog(`合成 stderr: ${stderr.trim().slice(0, 200)}`);
      try {
        const data = fs.readFileSync(wav);
        fs.unlinkSync(wav);
        // 44 字节是 WAV 头；比它大不了多少说明没合成出内容
        if (data.length <= 45) {
          speechLog(`✗ 合成出来是空的（${data.length} 字节）`);
          resolve(null);
          return;
        }
        speechLog(`✓ 合成成功，${data.length} 字节`);
        resolve(data.toString('base64'));
      } catch (error) {
        speechLog(`✗ 读不到合成结果：${error.message}`);
        resolve(null);
      }
    });

    child.stdin.write(text, 'utf8');
    child.stdin.end();
  });
}

ipcMain.handle('speech:say', async (_event, text) => {
  const clean = String(text ?? '').trim();
  speechLog(`收到朗读请求，长度 ${clean.length}：${clean.slice(0, 40)}`);
  if (!clean) return { ok: false, reason: 'empty' };

  stopSpeaking();
  const audio = await synthesize(clean);
  if (!audio) return { ok: false, reason: 'synthesis-failed' };

  // 音频交给页面去播 —— 声音从应用自己的通道出来，
  // 不经过 powershell.exe，也就不受它那条音量设置的影响。
  return { ok: true, audio };
});

ipcMain.handle('speech:stop', () => {
  stopSpeaking();
  return { ok: true };
});

// 这一行在**所有 ipcMain.handle 都注册完之后**才执行。
// 如果日志里只有开头那句「main.js 已加载」而没有这一句，
// 说明文件中间某处抛错了 —— 页面调用 invoke 会因为
// 「No handler registered」直接失败，而**页面侧 catch 掉之后什么都不报**。
speechLog('--- 所有 IPC 处理器已注册（speech:say 可用）---');
