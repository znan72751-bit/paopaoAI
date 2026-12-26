import {createVoiceChat} from './voice-chat.js';
import {createSpeechQueue} from './speech.js';
const shell=window.paopaoShell;
const $=id=>document.getElementById(id);
let sessionId=null,starting=false,asking=false,expanded=false,hovered=false,dragging=false,moved=false;
let speechEnabled=true;
let hoverTimer,closeTimer,offsetX=0,offsetY=0,startX=0,startY=0;
const status=$('status'),panel=$('companion'),stage=$('stage');
const queue=createSpeechQueue({onStart:()=>document.body.classList.add('speaking'),onIdle:()=>{document.body.classList.remove('speaking');scheduleClose();},onError:message=>{status.textContent=message;}});
function stopSpeech(){queue.cancel();document.body.classList.remove('speaking');}
const voice=createVoiceChat({
  keepListeningWhenHidden:()=>Boolean(sessionId),
  onStatus:(state,text)=>{status.textContent=text;$('voice').classList.toggle('is-on',state!=='off');$('voice').textContent=state==='off'?'语音输入':'结束语音';document.body.classList.toggle('listening',state!=='off');$('work-badge').textContent=state==='off'?'本地观察':'语音监听中';stage.title=state==='off'?'悬停输入，拖动移动':'语音正在监听，悬停可结束';if(state!=='starting')scheduleClose();},
  onError:message=>{status.textContent=message;},
  onInterrupt:()=>{stopSpeech();if(sessionId)shell.interruptWorkMode(sessionId).catch(()=>{});},
  onText:text=>ask(text),
});
function setExpanded(value){
  expanded=value;panel.hidden=!value;document.body.classList.toggle('expanded',value);shell?.expandPet?.(value);
  if(!value)document.activeElement?.blur();
}
function scheduleClose(delay=1000){
  clearTimeout(closeTimer);
  closeTimer=setTimeout(()=>{
    if(hovered||dragging||voice.starting||asking||starting||queue.busy||(document.hasFocus()&&document.activeElement?.matches('input,textarea')&&panel.contains(document.activeElement)))return;
    setExpanded(false);
  },delay);
}
function updateActive(snapshot){
  sessionId=snapshot.active?snapshot.sessionId:null;
  document.body.classList.toggle('has-work',Boolean(sessionId));
  $('work').textContent=sessionId?'结束工作模式':'开启工作模式';$('work').classList.toggle('is-on',Boolean(sessionId));
  $('goal').disabled=Boolean(sessionId);
  for(const id of ['look','question','send','voice'])$(id).disabled=!sessionId;
  if(snapshot.goal)$('goal').value=snapshot.goal;
  if(typeof snapshot.speech==='boolean')speechEnabled=snapshot.speech;
  $('mute').textContent='语音提醒：'+(speechEnabled?'开':'关');
  if(!sessionId){stopSpeech();voice.stop();status.textContent='已停止观察桌面';document.body.dataset.state='idle';}
  else status.textContent='本地观察中 · 可以切回作品窗口继续工作';
}
function displayAdvice(data,read=true){
  $('advice').hidden=false;$('advice').textContent=[data.location,data.issue,data.suggestion].filter(Boolean).join('\n');
  $('palette').replaceChildren();
  for(const hex of data.palette||[]){if(!/^#[0-9a-f]{6}$/i.test(hex))continue;const button=document.createElement('button');button.textContent=hex;button.style.borderLeft='16px solid '+hex;button.title='复制建议色号';button.addEventListener('click',()=>navigator.clipboard.writeText(hex).catch(()=>{}));$('palette').append(button);}
  document.body.dataset.state='done';setExpanded(true);scheduleClose(12000);
  if(read&&speechEnabled&&data.speech!==false&&data.speakInPet!==false){stopSpeech();queue.enqueue(data.spoken||data.suggestion);}
}
async function toggleWork(){
  if(starting)return;
  if(sessionId){const id=sessionId;updateActive({active:false});await shell.stopWorkMode(id);return;}
  starting=true;$('work').disabled=true;status.textContent='正在准备本地视觉模型…';
  localStorage.setItem('paopao.workGoal',$('goal').value);
  try{const result=await shell.startWorkMode({goal:$('goal').value,speech:speechEnabled});if(!result.ok)throw new Error(result.reason||'开启失败');updateActive({...result,active:true});}
  catch(error){status.textContent=error.message;}
    finally{starting=false;$('work').disabled=false;scheduleClose();}
}
async function ask(text){
  if(!sessionId||asking)return;
  const id=sessionId;asking=true;stopSpeech();document.body.dataset.state='thinking';status.textContent='正在本地看图，稍等一下…';
  try{const result=await shell.askWorkMode(id,text);if(sessionId===id&&!result.ok)status.textContent=result.reason==='busy'?'上一次分析还在收尾，请稍后再问':result.reason||'这次没有完成，请重试';}
  catch(error){status.textContent=error.message;}
  finally{asking=false;document.body.dataset.state='idle';scheduleClose();}
}
if(!shell?.attachWorkMode){document.body.classList.add('no-shell');if(shell)$('fallback').textContent='请从托盘彻底退出并重新打开 paopaoAI，以更新宠物功能。';}
else{
  $('goal').value=localStorage.getItem('paopao.workGoal')||'';
  shell.onWorkEvent(data=>{
    if(data.type==='session'&&data.active){updateActive(data);return;}
    if(data.sessionId!==sessionId)return;
    if(data.type==='interrupted'){stopSpeech();return;}
    if(data.type==='settings'){speechEnabled=data.speech;$('mute').textContent='语音提醒：'+(speechEnabled?'开':'关');if(!speechEnabled)stopSpeech();return;}
    if(data.type==='advice')displayAdvice(data);
    else if(data.type==='error'){status.textContent=data.text;document.body.dataset.state='error';}
    else if(data.type==='status'){
      if(data.phase==='off')updateActive({active:false});
      else{status.textContent=data.text;document.body.dataset.state=data.phase==='analyzing'?'thinking':'idle';}
    }
  });
  shell.attachWorkMode().then(snapshot=>{if(snapshot.active){updateActive(snapshot);if(snapshot.advice)displayAdvice({...snapshot.advice,speech:false},false);}}).catch(error=>status.textContent=error.message);
  shell.onPetState?.(state=>{if(!sessionId)document.body.dataset.state=state;});
}
stage.addEventListener('mouseenter',()=>{hovered=true;clearTimeout(closeTimer);hoverTimer=setTimeout(()=>{if(!dragging)setExpanded(true);},180);});
panel.addEventListener('mouseenter',()=>{hovered=true;clearTimeout(closeTimer);});
document.body.addEventListener('mouseleave',()=>{hovered=false;clearTimeout(hoverTimer);scheduleClose();});
panel.addEventListener('focusout',()=>scheduleClose());
$('collapse').addEventListener('click',()=>{voice.stop();hovered=false;setExpanded(false);});
$('work').addEventListener('click',toggleWork);
$('look').addEventListener('click',()=>ask('请检查当前作品的排版、配色、构图，指出最值得修改的一个问题。'));
$('open-main').addEventListener('click',()=>shell?.openMain());
$('quiet').addEventListener('click',()=>{stopSpeech();});
$('mute').addEventListener('click',()=>{speechEnabled=!speechEnabled;$('mute').textContent='语音提醒：'+(speechEnabled?'开':'关');if(!speechEnabled)stopSpeech();if(sessionId)shell.setWorkSpeech(sessionId,speechEnabled).catch(error=>status.textContent=error.message);});
$('send').addEventListener('click',()=>{const text=$('question').value.trim();if(text){$('question').value='';ask(text);}});
$('question').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('send').click();}});
$('voice').addEventListener('click',()=>{if(voice.active||voice.starting)voice.stop();else voice.start();});
stage.addEventListener('mousedown',event=>{if(event.button!==0)return;clearTimeout(hoverTimer);dragging=true;moved=false;startX=event.screenX;startY=event.screenY;offsetX=event.clientX;offsetY=event.clientY;event.preventDefault();});
window.addEventListener('mousemove',event=>{if(!dragging||!shell)return;if(!moved&&Math.hypot(event.screenX-startX,event.screenY-startY)<4)return;moved=true;document.body.classList.add('dragging');shell.movePet(event.screenX-offsetX,event.screenY-offsetY);});
window.addEventListener('mouseup',()=>{if(!dragging)return;dragging=false;document.body.classList.remove('dragging');if(moved)shell?.endDrag();else setExpanded(true);});
stage.addEventListener('dblclick',()=>shell?.openMain());
window.addEventListener('contextmenu',event=>{if(event.target.closest('input,textarea'))return;event.preventDefault();shell?.petContextMenu();});
window.addEventListener('pagehide',()=>{clearTimeout(closeTimer);clearTimeout(hoverTimer);stopSpeech();voice.stop();});
window.addEventListener('blur',()=>scheduleClose());
