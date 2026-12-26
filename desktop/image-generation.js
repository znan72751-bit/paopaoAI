const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID,randomInt}=require('node:crypto');
const MODELS={unet:'anima_baseV10.safetensors',clip:'anima_baseV10_txt.safetensors',vae:'qwenImage_qwenImageVAE.safetensors'};
function buildPrompt({prompt,width,height,steps,seed,prefix,referenceName,strength=0.55}){
  const graph={
    '2':{class_type:'UNETLoader',inputs:{unet_name:MODELS.unet,weight_dtype:'default'}},
    '7':{class_type:'CLIPLoader',inputs:{clip_name:MODELS.clip,type:'stable_diffusion',device:'cpu'}},
    '9':{class_type:'VAELoader',inputs:{vae_name:MODELS.vae}},
    '3':{class_type:'CLIPTextEncode',inputs:{text:'masterpiece, best quality, safe, '+prompt,clip:['7',0]}},
    '4':{class_type:'CLIPTextEncode',inputs:{text:'worst quality, low quality, blurry, watermark, extra limbs',clip:['7',0]}},
    '10':{class_type:'ModelSamplingAuraFlow',inputs:{model:['2',0],shift:3}},
    '6':{class_type:'EmptyLatentImage',inputs:{width,height,batch_size:1}},
    '1':{class_type:'KSampler',inputs:{model:['10',0],positive:['3',0],negative:['4',0],latent_image:['6',0],seed,steps,cfg:4,sampler_name:'euler',scheduler:'simple',denoise:1}},
    '8':{class_type:'VAEDecode',inputs:{samples:['1',0],vae:['9',0]}},
    '12':{class_type:'SaveImage',inputs:{images:['8',0],filename_prefix:prefix}},
  };
  if(referenceName){
    graph['20']={class_type:'LoadImage',inputs:{image:referenceName}};
    graph['21']={class_type:'ImageScale',inputs:{image:['20',0],upscale_method:'lanczos',width,height,crop:'center'}};
    graph['22']={class_type:'VAEEncode',inputs:{pixels:['21',0],vae:['9',0]}};
    graph['1'].inputs.latent_image=['22',0];graph['1'].inputs.denoise=strength;
    delete graph['6'];
  }
  return graph;
}
const delay=(ms,signal)=>new Promise((resolve,reject)=>{
  signal?.throwIfAborted();
  const abort=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'));};
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
  signal?.addEventListener('abort',abort,{once:true});
});
function registerImageGenerationIpc({app,ipcMain,dialog,shell,allowedOrigin,getPeerContents,workMode,runtimeDir,port=8191,outputDir=path.join(app.getPath('pictures'),'paopaoAI'),clipboard=require('electron').clipboard}){
  const base='http://127.0.0.1:'+port, python=path.join(runtimeDir,'venv','Scripts','python.exe'),main=path.join(runtimeDir,'comfyui','main.py');
  const userDir=path.join(app.getPath('userData'),'comfy'),logs=path.join(userDir,'logs');
  let current=null,owned=null,lastResult=null,lastState={busy:false,phase:'idle',text:'描述你想生成的图片'};
  const files=new Map();
  const normalize=p=>path.resolve(p).replace(/\\/g,'/').toLowerCase();
  function authorized(event){try{return new URL(event.sender.getURL()).origin===new URL(allowedOrigin).origin&&getPeerContents().includes(event.sender);}catch{return false;}}
  function publish(data){lastState={...lastState,...data};for(const peer of getPeerContents())if(peer&&!peer.isDestroyed())peer.send('imagegen:event',{...lastState,result:lastResult,referenceSupported:true});}
  async function request(endpoint,body,signal,timeout=10000){
    const response=await fetch(base+endpoint,{method:body?'POST':'GET',redirect:'error',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(timeout)]):AbortSignal.timeout(timeout)});
    const text=await response.text();
    if(!response.ok)throw new Error('本地生图请求失败：'+text.slice(0,250));
    return text?JSON.parse(text):{};
  }
  function checkFiles(){
    if(!fs.existsSync(python)||!fs.existsSync(main))throw new Error('本地生图运行器不完整，请恢复 local-ai/comfy 目录');
    const config=JSON.parse(fs.readFileSync(path.join(runtimeDir,'config.json'),'utf8').replace(/^\uFEFF/,''));
    for(const relative of ['diffusion_models/'+MODELS.unet,'clip/'+MODELS.clip,'vae/'+MODELS.vae])if(!fs.existsSync(path.join(config.modelRoot,relative)))throw new Error('缺少生图模型：'+relative.split('/').at(-1)+'，请保留原 ComfyUI 模型目录');
  }
  async function ready(){
    const stats=await request('/system_stats',null,null,1500),argv=stats.system?.argv||[];
    if(!argv.some(value=>typeof value==='string'&&normalize(value)===normalize(main))||!argv.some((value,i)=>value==='--output-directory'&&normalize(argv[i+1]||'')===normalize(outputDir)))throw new Error('生图端口已被其他程序使用，请退出冲突程序后重试');
    return true;
  }
  async function stopOwned(){
    const child=owned;if(!child)return;owned=null;
    if(child.exitCode!==null)return;
    if(process.platform==='win32')await new Promise(resolve=>{const killer=spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.once('error',resolve);killer.once('exit',resolve);});
    else child.kill();
  }
  async function ensureService(signal){
    checkFiles();
    try{await ready();if(!owned)throw new Error('生图端口已有后台服务，请退出该服务后重试');return;}catch(error){if(error.message.includes('端口'))throw error;}
    fs.mkdirSync(logs,{recursive:true});fs.mkdirSync(outputDir,{recursive:true});fs.mkdirSync(path.join(userDir,'user'),{recursive:true});fs.mkdirSync(path.join(userDir,'temp'),{recursive:true});fs.mkdirSync(path.join(userDir,'input'),{recursive:true});
    // No service is running here; clear only our own temporary uploads from a
    // previous abnormal exit. Never touch user-chosen source files.
    for(const name of fs.readdirSync(path.join(userDir,'input')))if(/^paopao-ref-[0-9a-f-]{36}\.jpg$/.test(name))try{fs.unlinkSync(path.join(userDir,'input',name));}catch{}
    const out=fs.openSync(path.join(logs,'stdout.log'),'w'),err=fs.openSync(path.join(logs,'stderr.log'),'w');
    const args=[main,'--listen','127.0.0.1','--port',String(port),'--disable-auto-launch','--disable-all-custom-nodes','--offline','--lowvram','--cpu-vae','--reserve-vram','2','--preview-method','none','--extra-model-paths-config',path.join(runtimeDir,'models.yaml'),'--output-directory',outputDir,'--user-directory',path.join(userDir,'user'),'--temp-directory',path.join(userDir,'temp'),'--input-directory',path.join(userDir,'input')];
    let startupError;
    const child=spawn(python,args,{cwd:path.dirname(main),windowsHide:true,stdio:['ignore',out,err],env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PYTHONPATH:''}});owned=child;fs.closeSync(out);fs.closeSync(err);
    child.once('error',error=>startupError=error);child.once('exit',()=>{if(owned===child)owned=null;});
    const deadline=Date.now()+90000;
    while(Date.now()<deadline){
      signal.throwIfAborted();if(startupError||child.exitCode!==null)throw new Error('本地生图服务启动失败，请检查运行器依赖');
      try{await ready();return;}catch(error){if(error.message.includes('端口'))throw error;}
      await delay(500,signal);
    }
    throw new Error('本地生图服务启动超时，请稍后重试');
  }
  function connectProgress(job,clientId){
    if(typeof WebSocket!=='function')return null;
    const socket=new WebSocket(base.replace('http:','ws:')+'/ws?clientId='+clientId);
    socket.addEventListener('error',()=>{});
    socket.addEventListener('message',event=>{
      if(current!==job||job.controller.signal.aborted||typeof event.data!=='string')return;
      try{
        const {type,data}=JSON.parse(event.data);if(data?.prompt_id!==job.promptId)return;
        if(type==='progress')publish({phase:'sampling',text:`正在绘制 · ${data.value}/${data.max} 步`,step:data.value,total:data.max});
        if(type==='executing'&&String(data.node)==='8')publish({phase:'decoding',text:'正在生成完整图片…',step:null,total:null});
      }catch{}
    });
    return socket;
  }
  ipcMain.handle('imagegen:status',event=>authorized(event)?{ok:true,...lastState,result:lastResult,referenceSupported:true}:{ok:false});
  ipcMain.handle('imagegen:paste',event=>{
    if(!authorized(event))return{ok:false,reason:'请在泡泡桌面版中粘贴'};
    try{
      let image=clipboard.readImage();
      if(!image.isEmpty()){
        const size=image.getSize(),ratio=Math.min(1,1600/Math.max(size.width,size.height));
        if(ratio<1)image=image.resize({width:Math.max(1,Math.round(size.width*ratio)),height:Math.max(1,Math.round(size.height*ratio))});
        const dataUrl=image.toDataURL();if(dataUrl.length>12*1024*1024)return{ok:false,reason:'剪贴板图片过大，请先缩小图片'};
        return{ok:true,kind:'image',dataUrl};
      }
      const text=clipboard.readText();return text?{ok:true,kind:'text',text:text.slice(0,1500)}:{ok:true,kind:'empty'};
    }catch{return{ok:false,reason:'无法读取剪贴板，请重新复制后再试'};}
  });
  ipcMain.handle('imagegen:cancel',(event,id)=>{if(authorized(event)&&current?.id===id){current.controller.abort();publish({phase:'cancelling',text:'正在停止生成并释放资源…',step:null,total:null});}return{ok:true};});
  ipcMain.handle('imagegen:start',async(event,options={})=>{
    if(!authorized(event))return{ok:false,reason:'请在泡泡桌面版中生成图片'};
    if(current)return{ok:false,reason:'上一张图片还在处理，请稍等'};
    const reference=options?.referenceImage;
    let referenceBytes=null;
    if(reference!=null){
      if(typeof reference!=='string'||reference.length>3*1024*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(reference))return{ok:false,reason:'参考图格式或大小不正确'};
      referenceBytes=Buffer.from(reference,'base64');
      const image=require('electron').nativeImage.createFromBuffer(referenceBytes),size=image.getSize();
      if(image.isEmpty()||size.width>1600||size.height>1600)return{ok:false,reason:'参考图无法读取，请重新粘贴或选择图片'};
    }
    const strength=Number(options?.strength??0.55);
    if(referenceBytes&&![0.35,0.55,0.8].includes(strength))return{ok:false,reason:'参考图变化程度不正确'};
    const prompt=(typeof options?.prompt==='string'?options.prompt.trim():'')||(referenceBytes?'Preserve the main subject and composition, clean cartoon illustration.':'');
    const width=Number(options?.width||512),height=Number(options?.height||512),steps=Number(options?.steps||24);
    const seed=options?.seed===''||options?.seed==null?randomInt(0,2147483647):Number(options.seed);
    if(!prompt||prompt.length>1500)return{ok:false,reason:'请输入1至1500字的图片描述'};
    if(!['512x512','512x768','768x512'].includes(width+'x'+height)||![16,24,32].includes(steps)||!Number.isSafeInteger(seed)||seed<0||seed>2147483647)return{ok:false,reason:'图片尺寸、步数或种子不正确'};
    const sender=event.sender,job={id:randomUUID(),controller:new AbortController(),promptId:null};current=job;
    const signal=job.controller.signal,cancel=()=>job.controller.abort(),navigate=(_e,_url,inPlace,isMain)=>{if(isMain&&!inPlace)cancel();};
    sender.once('destroyed',cancel);sender.on('did-start-navigation',navigate);
    let lease,socket,result,errorText,referenceName;
    const started=Date.now();
    publish({id:job.id,busy:true,phase:'preparing',text:/[\u3400-\u9fff]/.test(prompt)?'正在本地整理中文描述并准备显存…':'正在准备本地生图…',step:null,total:null});
    try{
      checkFiles();lease=await workMode.prepareGeneration(prompt,signal);signal.throwIfAborted();
      publish({phase:'starting',text:'正在启动本地生图模型…'});await ensureService(signal);signal.throwIfAborted();
      const clientId=randomUUID();socket=connectProgress(job,clientId);
      if(referenceBytes){
        referenceName='paopao-ref-'+job.id+'.jpg';
        publish({phase:'uploading',text:'正在本地准备参考图…'});
        const form=new FormData();form.append('image',new Blob([referenceBytes],{type:'image/jpeg'}),referenceName);form.append('type','input');form.append('overwrite','false');
        const upload=await fetch(base+'/upload/image',{method:'POST',redirect:'error',body:form,signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
        if(!upload.ok)throw new Error('参考图传入本地模型失败，请重试');
        const data=await upload.json();if(data.name!==referenceName||data.subfolder)throw new Error('本地参考图路径不正确');
      }
      const prefix='paopao_'+job.id;
      const response=await request('/prompt',{client_id:clientId,prompt:buildPrompt({prompt:lease.prompt,width,height,steps,seed,prefix,referenceName,strength})},signal,15000);
      job.promptId=response.prompt_id;
      if(!job.promptId)throw new Error('生图模型配置不完整，请检查模型文件');
      signal.throwIfAborted();publish({phase:'loading',text:'正在加载模型和理解描述…'});
      const deadline=Date.now()+15*60*1000;
      let entry;
      while(Date.now()<deadline){
        signal.throwIfAborted();const history=await request('/history/'+encodeURIComponent(job.promptId),null,signal);entry=history[job.promptId];
        if(entry?.status?.completed||entry?.status?.status_str==='error')break;
        await delay(700,signal);
      }
      if(!entry)throw new Error('生成超时，请降低尺寸后重试');
      if(entry.status?.status_str!=='success'){
        const detail=entry.status?.messages?.find(message=>message[0]==='execution_error')?.[1];
        throw new Error(/memory|allocation|1455/i.test(detail?.exception_type+' '+detail?.exception_message)?'显存或内存不足，请关闭大型设计软件后用512×512重试':(detail?.exception_message||'模型没有完成生成，请重试').slice(0,220));
      }
      const output=entry.outputs?.['12']?.images?.[0];
      if(!output||output.type!=='output'||output.subfolder||path.basename(output.filename)!==output.filename||!output.filename.startsWith(prefix)||!output.filename.endsWith('.png'))throw new Error('本地模型没有返回有效图片');
      const filename=path.join(outputDir,output.filename);if(fs.statSync(filename).size>16*1024*1024)throw new Error('生成图片过大');
      const dataUrl='data:image/png;base64,'+fs.readFileSync(filename).toString('base64');signal.throwIfAborted();
      result={id:job.id,dataUrl,width,height,steps,seed,prompt,usedPrompt:lease.prompt,referenceUsed:Boolean(referenceBytes),strength:referenceBytes?strength:undefined,seconds:Math.round((Date.now()-started)/1000),filename:output.filename};
      files.set(job.id,filename);if(files.size>16)files.delete(files.keys().next().value);
      fs.writeFileSync(filename.replace(/\.png$/,'.json'),JSON.stringify({...result,dataUrl:undefined,model:'Anima'},null,2));
      lastResult=result;
    }catch(error){errorText=signal.aborted?'已取消生成':error.message;}
    finally{
      socket?.close();
      publish({phase:'releasing',text:signal.aborted?'正在停止生成并释放资源…':'正在释放显存，恢复桌面观察…',step:null,total:null});
      if(job.promptId&&signal.aborted){
        await request('/queue',{delete:[job.promptId]},null,3000).catch(()=>{});
        await request('/interrupt',{prompt_id:job.promptId},null,3000).catch(()=>{});
      }
      if(owned)await stopOwned();
      else if(job.promptId)await request('/free',{unload_models:true,free_memory:true},null,5000).catch(()=>{});
      if(referenceName)try{fs.unlinkSync(path.join(userDir,'input',referenceName));}catch{}
      lease?.release();current=null;
      if(!sender.isDestroyed()){sender.removeListener('destroyed',cancel);sender.removeListener('did-start-navigation',navigate);}
      publish({busy:false,phase:errorText?(signal.aborted?'cancelled':'error'):'done',text:errorText||'图片已生成并保存在本机',step:null,total:null});
    }
    return errorText?{ok:false,reason:errorText,cancelled:signal.aborted}:{ok:true,result};
  });
  ipcMain.handle('imagegen:save',async(event,id)=>{
    if(!authorized(event)||!files.has(id))return{ok:false,reason:'图片已失效，请打开图片文件夹查找'};
    const source=files.get(id),choice=await dialog.showSaveDialog({title:'保存生成的图片',defaultPath:path.join(app.getPath('pictures'),path.basename(source)),filters:[{name:'PNG 图片',extensions:['png']}]});
    if(choice.canceled||!choice.filePath)return{ok:true,cancelled:true};
    try{if(normalize(source)!==normalize(choice.filePath))fs.copyFileSync(source,choice.filePath);return{ok:true};}catch(error){return{ok:false,reason:'保存失败：'+error.message};}
  });
  ipcMain.handle('imagegen:folder',async event=>{if(!authorized(event))return{ok:false};fs.mkdirSync(outputDir,{recursive:true});const error=await shell.openPath(outputDir);return error?{ok:false,reason:error}:{ok:true};});
  app.on('before-quit',()=>{current?.controller.abort();void stopOwned();});
  return{getState:()=>({...lastState,result:lastResult}),stop:async()=>{current?.controller.abort();await stopOwned();}};
}
module.exports={registerImageGenerationIpc,buildPrompt};



