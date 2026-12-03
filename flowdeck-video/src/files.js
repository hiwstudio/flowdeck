FDV.files=(()=>{
  const C=FDV.core;
  async function root(){const handle=await FDV.db.get('folder');if(!handle||await handle.queryPermission({mode:'readwrite'})!=='granted')throw new Error('Choose the output folder before Resume.');return handle;}
  async function choose(name){
    let handle=await FDV.db.get('folder');
    if(handle&&(!name||handle.name===name)&&await handle.requestPermission({mode:'readwrite'})==='granted')return handle;
    handle=await showDirectoryPicker({id:'flowdeck-video-output',mode:'readwrite'});
    if(name&&handle.name!==name)throw new Error(`Choose the folder named ${name}.`);
    await FDV.db.put([['folder',handle]]);return handle;
  }
  async function directory(path,create){if(!C.safePath(path))throw new Error('Unsafe output path.');let handle=await root();for(const part of path.split('/'))handle=await handle.getDirectoryHandle(part,{create});return handle;}
  async function prepare(job){const h=await root();if(job.rootName&&h.name!==job.rootName)throw new Error(`Choose the folder named ${job.rootName}.`);for(const path of new Set(job.prompts.map(p=>p.directory)))await directory(path,true);}
  async function inspect(blob){
    // A cached browser File remains tied to its disk snapshot. Own the bytes
    // before parsing, decoding or journalling manually imported files.
    if(typeof File!=='undefined'&&blob instanceof File){if(blob.size>C.MAX_BYTES)throw new Error('The original MP4 exceeds 512 MiB.');blob=new Blob([await blob.arrayBuffer()],{type:'video/mp4'});}
    await C.mp4(blob);const video=document.createElement('video'),url=URL.createObjectURL(blob);
    let metadata;
    try {metadata=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish(new Error('The downloaded MP4 could not be decoded.')),30000);
      const finish=error=>{clearTimeout(timer);video.onloadeddata=null;video.onerror=null;error?reject(error):resolve({width:video.videoWidth,height:video.videoHeight,duration:video.duration});};
      video.onloadeddata=()=>finish();video.onerror=()=>finish(new Error('The downloaded file is not a decodable video.'));
      video.muted=true;video.preload='auto';video.src=url;
    });}finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
    if(!metadata.width||!metadata.height||!Number.isFinite(metadata.duration)||metadata.duration<=0)throw new Error('Invalid video metadata.');
    return {blob,bytes:blob.size,hash:await C.hash(blob),...metadata};
  }
  async function plan(p,shot){const dir=await directory(p.directory,true),names=[];for await(const key of dir.keys())names.push(key);let n=1;
    while(names.some(name=>name.toLowerCase()===`${p.name}-${String(n).padStart(2,'0')}.mp4`.toLowerCase()))n++;
    return {path:`${p.directory}/${p.name}-${String(n).padStart(2,'0')}.mp4`,bytes:shot.bytes,hash:shot.hash,width:shot.width,height:shot.height,duration:shot.duration};
  }
  async function read(path){const parts=path.split('/'),name=parts.pop();if(!C.safeSegment(name))throw new Error('Unsafe video filename.');try{return await (await (await directory(parts.join('/'),false)).getFileHandle(name)).getFile();}catch(e){if(e.name==='NotFoundError')return null;throw e;}}
  async function recover(receipt){const file=await read(receipt.path);return !!file&&file.size===receipt.bytes&&await C.hash(file)===receipt.hash;}
  async function verify(receipt){if(!await recover(receipt))throw new Error('A saved file is missing or changed: '+receipt.path);}
  async function write(intent,shot){
    // Never overwrite a file that appeared after filename allocation.
    if(await read(intent.path))throw new Error('The output filename became occupied. Resume will choose another free number.');
    const parts=intent.path.split('/'),name=parts.pop(),dir=await directory(parts.join('/'),true);
    const writable=await (await dir.getFileHandle(name,{create:true})).createWritable();
    try{await writable.write(shot.blob);await writable.close();}catch(e){await writable.abort().catch(()=>{});throw e;}
    await verify(intent);
  }
  return {choose,prepare,inspect,plan,write,recover,verify};
})();
