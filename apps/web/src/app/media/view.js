import {toast,toastError} from '../../lib/toast.js';
import {createImageAttachment} from '../../lib/image-attachment.js';

export function createMediaView(){
  const shell=window.paopaoShell,root=document.createElement('div');root.className='panel media-page';
  root.innerHTML=`<style>
    .media-page .panel__inner{max-width:1100px;width:100%;margin:auto}
    .media-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}
    .media-head h1{margin:0;font-size:26px;color:var(--blue)}
    .media-badge{font-size:12px;padding:5px 10px;border-radius:20px;background:#e4f4ee;color:#3d7865}
    .media-intro{font-size:13px;color:var(--text-faint);margin:8px 0 24px;line-height:1.7}
    .media-grid{display:grid;grid-template-columns:minmax(270px,.9fr) minmax(280px,1.1fr);gap:20px;align-items:start}
    .media-card{padding:22px;border:1px solid var(--line);border-radius:20px;background:rgba(255,255,255,.7)}
    .media-label{display:block;font-size:13px;font-weight:600;margin-bottom:10px;color:var(--text)}
    .media-prompt{box-sizing:border-box;width:100%;min-height:160px;resize:vertical;border:1px solid var(--line);border-radius:12px;padding:12px;background:rgba(255,255,255,.8);font:inherit;font-size:14px;line-height:1.7;color:var(--text)}
    .media-examples{display:flex;flex-wrap:wrap;gap:7px;margin:10px 0 20px}
    .media-paste-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0}
    .media-paste-hint{font-size:12px;color:var(--text-faint)}
    .media-example{border:1px solid var(--line);border-radius:16px;background:transparent;padding:5px 9px;font:inherit;font-size:12px;color:var(--text-faint);cursor:pointer}
    .media-options{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:18px}
    .media-options select,.media-options input{box-sizing:border-box;width:100%;padding:9px;border:1px solid var(--line);border-radius:9px;background:#fff;color:var(--text);font:inherit;font-size:13px}
    .media-options label{font-size:12px;color:var(--text-faint);display:grid;gap:7px}
    .media-buttons{display:flex;gap:9px;flex-wrap:wrap;align-items:center}
    .media-generate{background:var(--blue,#7e9fc8);color:white;border:0;border-radius:11px;padding:11px 20px;font-weight:600;cursor:pointer}
    .media-generate:disabled{opacity:.55;cursor:default}
    .media-status{font-size:13px;line-height:1.7;margin-top:16px;color:var(--text-faint)}
    .media-status[data-error=true]{color:#b75f55}
    .media-progress{width:100%;height:7px;accent-color:#7e9fc8;margin-top:8px}
    .media-preview{min-height:320px;display:flex;align-items:center;justify-content:center;border-radius:15px;background:linear-gradient(135deg,#edf3fa,#f1f8f3);overflow:hidden}
    .media-preview img{display:block;max-width:100%;max-height:560px;object-fit:contain}
    .media-empty{color:var(--text-faint);font-size:13px;padding:35px;text-align:center}
    .media-meta{font-size:12px;color:var(--text-faint);line-height:1.8;margin:12px 0}
    .media-description{margin-top:15px;font-size:12px;color:var(--text-faint)}
    .media-description p{white-space:pre-wrap;line-height:1.8;overflow-wrap:anywhere}
    .media-foot{font-size:12px;line-height:1.8;color:var(--text-faint);margin-top:18px}
    @media(max-width:980px){.media-grid{grid-template-columns:1fr}}
  </style>
  <div class="panel__inner"><div class="media-head"><h1>生成图片</h1><span class="media-badge">本地 · Anima 插画</span></div>
  <p class="media-intro">描述你想画的内容，中文也可以。适合卡通、插画和概念草图，生成的图片保存在你的电脑里。</p>
  <div class="media-grid"><section class="media-card">
    <label class="media-label" for="media-prompt">想画些什么？</label>
    <textarea id="media-prompt" class="media-prompt" maxlength="1500" placeholder="例如：一只薄荷绿色的圆滚滚泡泡精灵，微笑着挥手，白色背景，清新的卡通插画。"></textarea>
    <div class="media-paste-actions"><button type="button" class="btn btn--sm media-paste">粘贴</button><button type="button" class="btn btn--sm media-pick">选择参考图</button><span class="media-paste-hint">Ctrl+V 支持文字和图片</span></div>
    <input class="media-reference-input" type="file" accept="image/png,image/jpeg,image/webp" hidden><div class="media-reference-slot"></div>
    <div class="media-examples"><button type="button" class="media-example" data-example="mascot">泡泡吉祥物</button><button type="button" class="media-example" data-example="scene">温暖的小场景</button><button type="button" class="media-example" data-example="poster">插画背景</button></div>
    <div class="media-options"><label>画面比例<select class="media-size"><option value="512x512">方形 · 512×512</option><option value="512x768">竖版 · 512×768</option><option value="768x512">横版 · 768×512</option></select></label>
    <label>绘制精度<select class="media-steps"><option value="16">快速 · 16 步</option><option value="24" selected>标准 · 24 步</option><option value="32">细致 · 32 步</option></select></label>
    <label class="media-strength-row" style="grid-column:1/-1" hidden>参考图变化程度<select class="media-strength"><option value="0.35">较小变化 · 保留更多参考细节</option><option value="0.55" selected>均衡重绘</option><option value="0.8">较大变化 · 更自由地创作</option></select><span>参考图按所选比例居中裁切后重绘。</span></label>
    <label style="grid-column:1/-1">随机种子（可留空）<input class="media-seed" type="number" min="0" max="2147483647" step="1" placeholder="留空随机；填入相同数字可复现相同配置"></label></div>
    <div class="media-buttons"><button type="button" class="media-generate">生成图片</button><button type="button" class="btn btn--sm media-cancel" hidden>取消生成</button></div>
    <div class="media-status" role="status" aria-live="polite">描述你想生成的图片</div><progress class="media-progress" hidden></progress>
    <p class="media-foot">生成时会暂时暂停看屏幕，完成后自动恢复。首次使用需要加载模型；复杂画面会更慢。</p>
  </section><section class="media-card"><div class="media-preview"><span class="media-empty">生成的图片会显示在这里</span><img class="media-result" alt="泡泡生成的图片" hidden></div>
    <div class="media-meta"></div><div class="media-buttons"><button type="button" class="btn btn--sm media-save" disabled>另存为…</button><button type="button" class="btn btn--sm media-folder">打开图片文件夹</button></div>
    <details class="media-description" hidden><summary>本次使用的描述</summary><p></p></details>
  </section></div></div>`;
  const $=selector=>root.querySelector(selector),prompt=$('.media-prompt'),generate=$('.media-generate'),cancel=$('.media-cancel'),status=$('.media-status'),progress=$('.media-progress');
  let busy=false,jobId=null,result=null,pendingCancel=false,referenceSupported=false,pasting=false;
  const reference=createImageAttachment({available:()=>Boolean(shell?.generateImage)&&referenceSupported,description:'本地参考图 · 生成时用于重绘',removeTitle:'移除后恢复文字生图',unavailableText:'参考图功能需要从托盘彻底退出并重新打开新版泡泡。',onNotice:message=>toast(message,{duration:6000}),onChange:syncReference});
  $('.media-reference-slot').append(reference.element);
  function syncReference(){
    generate.disabled=busy||pasting||reference.loading||!shell?.generateImage;
    if(!busy)generate.textContent=reference.get()?'按参考图生成':'生成图片';
    $('.media-strength-row').hidden=!reference.get();
  }
  function insertText(text){
    const room=1500-(prompt.value.length-(prompt.selectionEnd-prompt.selectionStart));
    if(room<=0){toast('描述最多1500字，请先删减内容');return;}
    prompt.setRangeText(text.slice(0,room),prompt.selectionStart,prompt.selectionEnd,'end');prompt.dispatchEvent(new Event('input',{bubbles:true}));prompt.focus();
  }
  document.addEventListener('paste',event=>{
    if(!root.isConnected||(event.target?.closest?.('input,textarea,[contenteditable]')&&!root.contains(event.target)))return;
    const file=[...(event.clipboardData?.files||[])].find(file=>file.type.startsWith('image/'));
    if(file){event.preventDefault();if(busy){toast('正在生成，请完成后再更换参考图');return;}void reference.add(file);}
    else if(!event.target?.closest?.('input,textarea,[contenteditable]')){const text=event.clipboardData?.getData('text/plain');if(text&&!busy){event.preventDefault();insertText(text);}}
  });
  root.addEventListener('dragover',event=>{if([...event.dataTransfer.types].includes('Files'))event.preventDefault();});
  root.addEventListener('drop',event=>{const file=[...(event.dataTransfer?.files||[])].find(file=>file.type.startsWith('image/'));if(file){event.preventDefault();if(!busy)void reference.add(file);}});
  $('.media-pick').addEventListener('click',()=>$('.media-reference-input').click());
  $('.media-reference-input').addEventListener('change',()=>{const file=$('.media-reference-input').files?.[0];if(file&&!busy)void reference.add(file);$('.media-reference-input').value='';});
  $('.media-paste').addEventListener('click',async()=>{
    if(busy||pasting)return;pasting=true;syncReference();$('.media-paste').disabled=true;
    try{
      const data=await shell.readGenerationClipboard();if(!data.ok)throw new Error(data.reason);
      if(data.kind==='text')insertText(data.text);
      else if(data.kind==='image'){
        const match=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/.exec(data.dataUrl);if(!match)throw new Error('剪贴板图片无法读取');
        const bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));await reference.add(new File([bytes],'粘贴的参考图.'+(match[1]==='png'?'png':'jpg'),{type:'image/'+match[1]}));
      }else toast('剪贴板里没有文字或图片，请先复制。');
    }catch(error){toastError(error.message||'粘贴失败，请重新复制后再试');}
    finally{pasting=false;syncReference();$('.media-paste').disabled=busy||!shell?.readGenerationClipboard;}
  });
  const examples={mascot:'一只薄荷绿色的圆滚滚泡泡精灵，微笑着挥手，小小的手脚，白色背景，清新的卡通插画，主体居中。',scene:'温暖的森林小屋，窗户透出柔和的灯光，门前有小花和石头小路，黄昏，温柔的童话插画。',poster:'梦幻的云朵和漂浮的绿色小岛，浅蓝和薄荷绿配色，简洁的插画背景，中间留出大片空白，不要文字。'};
  function update(data){
    if(typeof data.referenceSupported==='boolean')referenceSupported=data.referenceSupported;
    busy=Boolean(data.busy);jobId=data.id||jobId;
    if(pendingCancel&&busy&&jobId){pendingCancel=false;void shell.cancelImageGeneration(jobId).catch(toastError);}
    if(!busy)pendingCancel=false;
    generate.disabled=busy||pasting||reference.loading||!shell?.generateImage;generate.textContent=busy?'正在生成…':reference.get()?'按参考图生成':'生成图片';cancel.hidden=!busy;cancel.disabled=['cancelling','releasing'].includes(data.phase);
    for(const control of root.querySelectorAll('textarea,select,input,.media-example,.composer__image button'))control.disabled=busy;
    $('.media-paste').disabled=busy||pasting||!shell?.readGenerationClipboard;$('.media-pick').disabled=busy||!referenceSupported;
    status.textContent=data.text||'描述你想生成的图片';status.dataset.error=String(data.phase==='error');progress.hidden=!busy;
    if(busy&&Number.isFinite(data.step)&&data.total>0){progress.max=data.total;progress.value=data.step;}else progress.removeAttribute('value');
    if(data.result&&result?.id!==data.result.id){
      result=data.result;$('.media-result').src=result.dataUrl;$('.media-result').hidden=false;$('.media-empty').hidden=true;
      $('.media-meta').textContent=`${result.width}×${result.height} · ${result.steps} 步 · 种子 ${result.seed} · 用时 ${result.seconds} 秒`+(result.referenceUsed?' · 参考图重绘':'');
      $('.media-save').disabled=false;$('.media-description').hidden=false;$('.media-description p').textContent=result.usedPrompt;
    }
  }
  generate.addEventListener('click',async()=>{
    if(busy||pasting||reference.loading)return;const image=reference.get();if(!prompt.value.trim()&&!image){prompt.focus();toast('先写下你想画的内容，或粘贴参考图');return;}
    jobId=null;pendingCancel=false;
    const [width,height]=$('.media-size').value.split('x').map(Number);
    update({busy:true,phase:'preparing',text:'正在准备本地生图…'});
    try{
      const response=await shell.generateImage({prompt:prompt.value,width,height,steps:Number($('.media-steps').value),seed:$('.media-seed').value,referenceImage:image?.base64,strength:Number($('.media-strength').value)});
      if(response.ok)update({busy:false,phase:'done',text:'图片已生成并保存在本机',result:response.result});
      else update({busy:false,phase:response.cancelled?'cancelled':'error',text:response.reason||'生成失败，请重试'});
    }catch(error){update({busy:false,phase:'error',text:error.message||'本地生图没有完成，请重试'});}
  });
  cancel.addEventListener('click',()=>{cancel.disabled=true;if(jobId)shell.cancelImageGeneration(jobId).catch(toastError);else pendingCancel=true;});
  for(const button of root.querySelectorAll('[data-example]'))button.addEventListener('click',()=>{prompt.value=examples[button.dataset.example];prompt.focus();});
  $('.media-save').addEventListener('click',async()=>{if(!result)return;try{const response=await shell.saveGeneratedImage(result.id);if(!response.ok)toastError(response.reason);else if(!response.cancelled)toast('图片已保存');}catch(error){toastError(error.message);}});
  $('.media-folder').addEventListener('click',async()=>{try{const response=await shell.openGeneratedFolder();if(!response.ok)toastError(response.reason);}catch(error){toastError(error.message);}});
  function refresh(){if(shell?.getImageGeneration)shell.getImageGeneration().then(data=>{if(data.ok)update(data);}).catch(error=>update({phase:'error',text:error.message}));}
  if(shell?.generateImage){shell.onImageGeneration(update);refresh();}
  else{update({phase:'error',text:'请从托盘彻底退出并重新打开泡泡桌面版，以启用本地生图。'});$('.media-folder').disabled=true;}
  return{element:root,render:refresh,focus:()=>{if(!busy)prompt.focus();}};
}
