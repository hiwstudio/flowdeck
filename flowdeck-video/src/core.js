globalThis.FDV = globalThis.FDV || {};
FDV.version = '1.0.7';
FDV.core = (() => {
  const MAX_BYTES=512*1024*1024;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const safeSegment=s=>typeof s==='string'&&s.length>0&&s.length<=120&&/^[a-z0-9._ -]+$/i.test(s)&&
    !/^\.+$/.test(s)&&!/[. ]$/.test(s)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s);
  const safePath=s=>typeof s==='string'&&s.split('/').every(safeSegment);
  function mediaURL(value) {
    try {const u=new URL(value);return u.protocol==='blob:'?u.origin==='https://flow.google.com':
      u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      (['flow.google.com','flow-content.google','storage.googleapis.com'].includes(u.hostname)||u.hostname.endsWith('.googleusercontent.com')||u.hostname.endsWith('.googlevideo.com'));}
    catch{return false;}
  }
  function normalizeURL(value) {
    try {const u=new URL(value);for(const key of [...u.searchParams.keys()])if(/^(signature|expires|googleaccessid|x-goog-.+|authuser)$/i.test(key))u.searchParams.delete(key);u.hash='';u.searchParams.sort();return u.href;}catch{return value;}
  }
  const videoURL=value=>mediaURL(value)&&!/(?:\/(?:images?|thumbnails?|posters?)\/|\.(?:png|jpe?g|webp|gif|avif)$)/i.test(new URL(value).pathname);
  function same(a,b) {
    const left=a.aliases||[],right=b.aliases||[];
    // A recycled card or stale poster must not override contradictory provider
    // IDs. Thumbnail and player IDs belong to separate namespaces.
    for(const prefix of ['data-asset-id:','data-generation-id:','editor:','thumbnail:']){
      const x=left.filter(v=>v.startsWith(prefix)),y=right.filter(v=>v.startsWith(prefix));
      if(x.length&&y.length&&!x.some(v=>y.includes(v)))return false;
    }
    // A provider generation ID may name a whole x2/x4 batch. It cannot by
    // itself identify one sibling clip.
    return left.some(x=>!x.startsWith('data-generation-id:')&&right.includes(x));
  }
  function validate(input) {
    if(!input||![1,4].includes(input.schemaVersion))throw new Error('Use a FlowDeck Video schemaVersion 1 job or an existing schemaVersion 4 video job.');
    const p=input.project;
    if(!p||typeof p.name!=='string'||!p.name.trim())throw new Error('project.name is required.');
    if(p.mediaType&&p.mediaType!=='video')throw new Error('Load a video job in this extension.');
    if(p.saveRoot!==undefined&&!safeSegment(p.saveRoot))throw new Error('saveRoot must be a folder name.');
    if(!Array.isArray(input.prompts)||!input.prompts.length)throw new Error('Add at least one prompt.');
    const ids=new Set();
    const prompts=input.prompts.map((row,i)=>{
      if(!row||typeof row.id!=='string'||!row.id.trim()||ids.has(row.id))throw new Error(`Prompt ${i+1} needs a unique id.`);
      ids.add(row.id);
      const reference=row.reference||((row.references?.length===1)?row.references[0]:null);
      if(typeof reference!=='string'||!/^([a-z]:[\\/]|\/)/i.test(reference)||!/\.(png|jpe?g|webp)$/i.test(reference))throw new Error(`${row.id}: provide one absolute reference image path.`);
      if(typeof row.prompt!=='string'||!row.prompt.trim())throw new Error(`${row.id}: prompt text is required.`);
      if(row.characters?.length||row.referencesFrom?.length||row.startFrame||row.endFrame)throw new Error(`${row.id}: this version uses one local start-frame reference.`);
      const name=row.saveName||(row.filename||row.id).replace(/\.mp4$/i,'');
      const directory=row.saveDir||p.outputFolder||'videos';
      if(!safeSegment(name)||!safePath(directory))throw new Error(`${row.id}: use safe relative saveDir and saveName values.`);
      return {id:row.id,text:row.prompt.trim(),reference,name,directory,state:'queued',submission:null,results:[],error:null};
    });
    const bounded=(value,fallback,min,max)=>value===undefined?fallback:Number.isFinite(value)&&value>=min&&value<=max?value:(()=>{throw new Error(`Timeout/delay must be between ${min} and ${max} milliseconds.`);})();
    return {name:p.name.trim(),rootName:p.saveRoot||null,agreeUploadRights:p.agreeUploadRights===true,
      generationTimeoutMs:bounded(p.defaults?.timeoutMs,900000,30000,1800000),
      delayMs:bounded(p.defaults?.interPromptDelayMs,4000,0,60000),prompts};
  }
  async function mp4(blob) {
    if(!blob||blob.size<32||blob.size>MAX_BYTES)throw new Error('The original MP4 is empty or exceeds 512 MiB.');
    let offset=0,boxes=0,moov=false,mdat=false;
    while(offset<blob.size) {
      if(++boxes>10000||blob.size-offset<8)throw new Error('Incomplete MP4 header.');
      const a=new Uint8Array(await blob.slice(offset,offset+16).arrayBuffer()),v=new DataView(a.buffer);
      const type=String.fromCharCode(...a.slice(4,8));let n=v.getUint32(0),header=8;
      if(!offset&&type!=='ftyp')throw new Error('Retrieved data is not an original MP4.');
      if(n===1){if(a.length<16)throw new Error('Incomplete MP4 extended header.');n=Number(v.getBigUint64(8));header=16;}
      else if(!n)n=blob.size-offset;
      if(!Number.isSafeInteger(n)||n<header||offset+n>blob.size)throw new Error('The MP4 download is truncated.');
      if(type==='moov')moov=n>header;if(type==='mdat')mdat=n>header;offset+=n;
    }
    if(!moov||!mdat)throw new Error('The original MP4 has not finished downloading.');
  }
  const hash=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');
  function publicCopy(value,key='') {
    if(/^(aliases|sourceAliases|poster|sourceUrl|sourceUrls|url|key|baseline)$/i.test(key))return '[private media locator]';
    if(Array.isArray(value))return value.map(v=>publicCopy(v));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!['blob','rootHandle'].includes(k)).map(([k,v])=>[k,publicCopy(v,k)]));
    if(typeof value==='string')return value.replace(/https?:\/\/[^\s"<>]+/g,'[URL]');
    return value;
  }
  return {MAX_BYTES,sleep,safeSegment,safePath,mediaURL,videoURL,normalizeURL,same,validate,mp4,hash,publicCopy};
})();
if(typeof module!=='undefined')module.exports=FDV.core;
