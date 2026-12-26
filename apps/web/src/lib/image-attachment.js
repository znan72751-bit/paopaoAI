// Images remain in renderer memory and go only to the local desktop model.
export function createImageAttachment({onChange, onNotice,available=()=>Boolean(window.paopaoShell?.askImage),description='本地识图，仅本次页面 · 可追问，移除后恢复普通聊天',removeTitle='移除后恢复普通聊天',unavailableText='识图需要新版泡泡桌面版，请彻底退出后重新打开。'}) {
  let image=null, version=0, loading=false;
  const element=document.createElement('div');element.hidden=true;element.className='composer__image';
  element.style.cssText='padding:10px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap';
  const preview=document.createElement('img');preview.style.cssText='width:86px;height:70px;object-fit:contain;border-radius:8px';
  const label=document.createElement('span');label.style.cssText='font-size:12px;flex:1;min-width:140px';
  const remove=document.createElement('button');remove.type='button';remove.textContent='移除图片';remove.className='btn btn--sm';
  remove.title=removeTitle;element.append(preview,label,remove);
  function clear(){version++;image=null;loading=false;element.hidden=true;element.style.display='none';preview.removeAttribute('src');onChange?.();}
  remove.addEventListener('click',clear);element.style.display='none';
  async function add(file){
    if(!available()){onNotice?.(unavailableText);return;}
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)){onNotice?.('请选择 PNG、JPEG 或 WebP 图片。');return;}
    if(file.size>20*1024*1024){onNotice?.('图片超过 20MB，请缩小后重试。');return;}
    const request=++version;loading=true;image=null;element.hidden=false;element.style.display='flex';preview.removeAttribute('src');label.textContent='正在准备图片…';onChange?.();
    let bitmap;
    try{
      bitmap=await createImageBitmap(file);
      if(request!==version)return;
      const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const dataUrl=canvas.toDataURL('image/jpeg',0.85);
      if(dataUrl.length>3*1024*1024)throw new Error('图片压缩后仍然太大，请先缩小图片。');
      image={id:request,name:file.name||'粘贴图片',dataUrl,base64:dataUrl.split(',')[1]};preview.src=dataUrl;preview.alt=image.name;
      label.textContent=image.name+' · '+description;
    }catch(error){if(request===version){clear();onNotice?.(error.message||'图片读取失败。');}}
    finally{bitmap?.close();if(request===version){loading=false;onChange?.();}}
  }
  return {element,add,clear,get:()=>image,get loading(){return loading;}};
}
