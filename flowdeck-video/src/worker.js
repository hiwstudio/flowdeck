importScripts('core.js','trusted-input.js');
const C=FDV.core;
const get=async key=>(await chrome.storage.local.get(key))[key];
const put=(key,value)=>chrome.storage.local.set({[key]:value});
const work=new Map();
const localBytes=new Map(),CHUNK_BYTES=256*1024;
const fileURL=path=>{
  const p=path.replace(/\\/g,'/');
  if(!/^[a-z]:\//i.test(p))throw new Error('The browser download has no local Windows file path.');
  return 'file:///'+p.split('/').map((part,i)=>i===0?part:encodeURIComponent(part)).join('/');
};
async function serial(key,fn){const previous=work.get(key)||Promise.resolve();const next=previous.catch(()=>{}).then(fn);work.set(key,next);try{return await next;}finally{if(work.get(key)===next)work.delete(key);}}
const projectFrom=url=>{try{const u=new URL(url);return u.origin==='https://flow.google.com'?u.pathname.match(/\/project\/([a-f0-9-]{36})(?:\/|$)/i)?.[1]:null;}catch{return null;}};
async function context(sender,projectId){
  if(sender.id!==chrome.runtime.id||!sender.tab?.id||!projectFrom(sender.tab.url))throw new Error('Open a Google Flow project.');
  const tab=await chrome.tabs.get(sender.tab.id),actual=projectFrom(tab.url);
  if(!actual||(projectId&&actual!==projectId))throw new Error('Return to this generation’s original Flow project.');
  return {tabId:tab.id,projectId:actual};
}
chrome.action.onClicked.addListener(tab=>chrome.tabs.sendMessage(tab.id,{type:'FDV_TOGGLE'}).catch(()=>{}));

// Observe only video responses requested by the selected Flow tab during an
// explicit source window. No guessed Google endpoints or replayed generation APIs.
chrome.debugger.onEvent.addListener((source,method,params)=>{
  if(method!=='Network.responseReceived'||!/^video\//i.test(params.response?.mimeType||'')||!C.mediaURL(params.response.url))return;
  serial('network:'+source.tabId,async()=>{
    const key='source:'+source.tabId,window=(await chrome.storage.session.get(key))[key];
    if(!window||Date.now()-window.at>240000)return;
    if(!window.urls.includes(params.response.url))window.urls.push(params.response.url);
    window.urls=window.urls.slice(-12);await chrome.storage.session.set({[key]:window});
  }).catch(()=>{});
});

async function ticketFor(msg,ctx){
  if(!/^[a-f0-9-]{36}$/i.test(msg.token||''))throw new Error('Invalid download ticket.');
  const ticket=await get('ticket:'+msg.token);
  if(ticket&&(ticket.projectId!==ctx.projectId||ticket.tabId!==ctx.tabId))throw new Error('This download belongs to another Flow tab/project.');
  return ticket;
}
async function downloaded(ticket) {
  if(ticket.startFailure)throw Object.assign(new Error('Browser download could not start: '+ticket.startFailure),{code:'DOWNLOAD_FAILED'});
  const knownId=Number.isInteger(ticket.downloadId);
  const ownAttribution=item=>!item.byExtensionId||item.byExtensionId===chrome.runtime.id;
  const timeMatches=item=>Number.isFinite(Date.parse(item.startTime))&&Date.parse(item.startTime)>=ticket.at-1000&&Date.parse(item.startTime)<=ticket.expiresAt;
  const ownStaging=item=>/[\\/]FlowDeck Video[\\/]staging[\\/]/i.test(item.filename||'')&&(item.filename||'').includes(ticket.token);
  const sourceMatches=item=>C.mediaURL(item.url)&&(!ticket.sourceUrl||C.normalizeURL(item.url)===C.normalizeURL(ticket.sourceUrl));
  const conflict=(reason,item)=>{const e=new Error('The browser download conflicts with its recorded ticket: '+reason);e.code='DOWNLOAD_CONFLICT';e.diagnostic={downloadId:item?.id,recordedId:ticket.downloadId,phase:item?.state,filenameReady:!!item?.filename,attribution:item?.byExtensionId?(item.byExtensionId===chrome.runtime.id?'same':'different'):'absent'};throw e;};
  let items;
  if(knownId)items=await chrome.downloads.search({id:ticket.downloadId});
  else {
    items=await chrome.downloads.search({startedAfter:new Date(ticket.at-1000).toISOString(),limit:100,orderBy:['-startTime']});
    items=items.filter(item=>ticket.kind==='url'?
      ownAttribution(item)&&ownStaging(item)&&sourceMatches(item)&&timeMatches(item):
      !item.byExtensionId&&!/[\\/]FlowDeck Video[\\/]staging[\\/]/i.test(item.filename||'')&&C.videoURL(item.url)&&!/^image\//i.test(item.mime||'')&&timeMatches(item)&&
      (!item.referrer||projectFrom(item.referrer)===ticket.projectId)&&/\.mp4$/i.test(item.filename));
  }
  if(items.length>1)throw new Error('Multiple browser downloads appeared. Pause other downloads and resume this job.');
  const item=items[0];
  if(!item)return {done:false,phase:'waiting-for-browser'};
  if(knownId&&item.id!==ticket.downloadId)conflict('download ID changed',item);
  if(ticket.kind==='url'){
    // downloads.download() already returned this durable ID. Its target filename
    // can be empty while Edge determines the path, or be changed by browser
    // filename rules. byExtensionId is optional. Neither is a second identity
    // requirement for an API-issued ID.
    if(!ownAttribution(item))conflict('another extension is attributed to this ID',item);
    if(item.url&&!sourceMatches(item))conflict('observed source changed',item);
    if(!knownId&&!ownStaging(item))conflict('recovery filename has no ticket token',item);
  }
  if(ticket.kind==='native'&&(item.byExtensionId||!C.videoURL(item.url)||/^image\//i.test(item.mime||'')||Date.parse(item.startTime)<ticket.at-1000||Date.parse(item.startTime)>ticket.expiresAt||item.referrer&&projectFrom(item.referrer)!==ticket.projectId))throw new Error('The native download no longer belongs to this Flow video export.');
  if(/^image\//i.test(item.mime||''))conflict('the browser returned an image instead of video',item);
  if(!knownId){ticket.downloadId=item.id;ticket.idOrigin='history-recovery';await put('ticket:'+ticket.token,ticket);}
  if(item.state==='interrupted'){const e=new Error('Browser download interrupted: '+(item.error||'unknown error'));e.code=/^USER_/.test(item.error||'')?'USER_ACTION':'DOWNLOAD_FAILED';throw e;}
  if(item.danger&&!['safe','deepScannedSafe','allowlistedByPolicy','accepted'].includes(item.danger)){const e=new Error('Review this download in Edge’s Downloads panel: '+item.danger);e.code='USER_ACTION';throw e;}
  if(item.state!=='complete')return {done:false,phase:'downloading',bytes:item.bytesReceived,total:item.totalBytes};
  if(!item.filename||item.fileSize===-1)return {done:false,phase:'finalizing-file',bytes:item.bytesReceived,total:item.totalBytes};
  if(!item.exists||item.fileSize<32||item.fileSize>C.MAX_BYTES)throw Object.assign(new Error('The downloaded MP4 is missing, empty or too large. Its download checkpoint is kept; check Edge Downloads or Import MP4s.'),{code:'FILE_READ_FAILED'});
  return {done:true,item,association:ticket.kind==='url'?'download-id':'native-export',attribution:item.byExtensionId?'same':'absent'};
}

async function route(msg,sender){
  if(msg.type==='RELEASE'){
    if(sender.id!==chrome.runtime.id||!sender.tab?.id)throw new Error('Invalid extension sender.');
    const tabId=sender.tab.id;
    await chrome.storage.session.remove('source:'+tabId);
    if(attachedTabs.has(tabId)){await chrome.debugger.detach({tabId}).catch(()=>{});attachedTabs.delete(tabId);}return {};
  }
  const ctx=await context(sender,msg.projectId),tabId=ctx.tabId;
  if(msg.type==='DOWNLOAD_RECOVER'){
    if(!Number.isFinite(msg.at))throw new Error('Invalid download recovery checkpoint.');
    const all=Object.entries(await chrome.storage.local.get(null)).filter(([key,t])=>
      key.startsWith('ticket:')&&t.projectId===ctx.projectId&&
      (!t.submissionToken||t.submissionToken===msg.submissionToken)&&(!t.resultId||t.resultId===msg.resultId));
    let records=all.filter(([,t])=>t.kind===msg.kind&&t.at>=msg.at-1000&&t.at<=msg.at+10000),sourceFallback=false;
    const completed=[];
    const collect=async candidates=>{for(const [,t]of candidates){try{const status=await downloaded(t);if(status.done)completed.push(t);}catch(error){if(error.code!=='DOWNLOAD_FAILED')throw error;}}};
    await collect(records);
    // 1.0.2 discarded a source ticket when optional metadata/filename checks
    // failed, then armed a native fallback. Recover the one completed source
    // attempt for the exact submission/result; no new download is needed.
    // A byte-transfer/channel failure may arrive minutes after URL acquisition,
    // so the former ten-second time window lost genuine completed downloads.
    if(!completed.length&&msg.kind==='native'&&msg.includeSourceFallback){
      records=all.filter(([,t])=>t.kind==='url'&&t.resultId===msg.resultId&&t.submissionToken===msg.submissionToken&&t.at<=msg.at);
      await collect(records);
      sourceFallback=true;
    }
    if(completed.length>1)throw new Error('More than one old download matches this checkpoint. Import the correct MP4 instead.');
    const restored=completed[0],retargeted=!!restored&&restored.tabId!==tabId;
    if(retargeted){restored.originalTabId??=restored.tabId;restored.tabId=tabId;await put('ticket:'+restored.token,restored);}
    return {ticket:restored?{token:restored.token,at:restored.at,kind:restored.kind}:null,diagnostic:{candidates:records.length,completed:completed.length,retargeted,sourceFallback}};
  }
  if(msg.type==='TRUSTED_PREPARE'){
    const revision=attachmentRevision;await cdp(tabId,'Page.getLayoutMetrics',{});
    return {attachedFresh:revision!==attachmentRevision};
  }
  if(msg.type==='TRUSTED_TYPE'){await trustedType(tabId,msg.text);return {};}
  if(msg.type==='TRUSTED_UPLOAD'){await trustedUpload(tabId,msg.x,msg.y,msg.files);return {};}
  if(msg.type==='DISMISS_MENUS'){
    for(const type of ['keyDown','keyUp'])await cdp(tabId,'Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27});return {};
  }
  if(['TRUSTED_CLICK','HOVER','CONTEXT','DOUBLE_CLICK'].includes(msg.type)){
    if(!Number.isFinite(msg.x)||!Number.isFinite(msg.y))throw new Error('Invalid click position.');
    await cdp(tabId,'Input.dispatchMouseEvent',{type:'mouseMoved',x:msg.x,y:msg.y});
    if(msg.type==='HOVER')return {};
    if(msg.type==='TRUSTED_CLICK'){await trustedClick(tabId,msg.x,msg.y);return {};}
    for(const clickCount of msg.type==='DOUBLE_CLICK'?[1,2]:[1]){
      const mouse={x:msg.x,y:msg.y,button:msg.type==='CONTEXT'?'right':'left',clickCount,pointerType:'mouse'};
      await cdp(tabId,'Input.dispatchMouseEvent',{...mouse,type:'mousePressed'});
      await cdp(tabId,'Input.dispatchMouseEvent',{...mouse,type:'mouseReleased'});
    }return {};
  }
  if(msg.type==='SOURCE_BEGIN'){
    await cdp(tabId,'Network.enable',{});
    await serial('network:'+tabId,()=>chrome.storage.session.set({['source:'+tabId]:{at:Date.now(),urls:[],projectId:ctx.projectId}}));return {};
  }
  if(msg.type==='SOURCE_GET'){
    const window=(await chrome.storage.session.get('source:'+tabId))['source:'+tabId];
    return {urls:window?.projectId===ctx.projectId?window.urls:[]};
  }
  if(!['DOWNLOAD_BEGIN','DOWNLOAD_STATUS','DOWNLOAD_READ','DOWNLOAD_BYTES','DOWNLOAD_FORGET'].includes(msg.type))throw new Error('Unsupported extension action.');
  return serial('ticket:'+msg.token,async()=>{
    let ticket=await ticketFor(msg,ctx);
    if(msg.type==='DOWNLOAD_BEGIN'){
      if(!ticket){
        if(msg.url&&!C.videoURL(msg.url))throw new Error('Unsupported observed video source.');
        ticket={token:msg.token,tabId,projectId:ctx.projectId,kind:msg.url?'url':'native',at:Date.now(),expiresAt:Date.now()+240000,sourceUrl:msg.url||null,submissionToken:msg.submissionToken||null,resultId:msg.resultId||null};
        // Record intent BEFORE starting the browser download. A lost response can
        // recover its ticket filename from browser history instead of starting twice.
        await put('ticket:'+msg.token,ticket);
        if(msg.url){
          try{ticket.downloadId=await chrome.downloads.download({url:msg.url,filename:'FlowDeck Video/staging/'+msg.token+'.mp4',conflictAction:'uniquify',saveAs:false});}
          catch(error){ticket.startFailure=String(error.message||error);await put('ticket:'+msg.token,ticket);throw Object.assign(new Error('Browser download could not start: '+ticket.startFailure),{code:'DOWNLOAD_FAILED'});}
          ticket.idOrigin='download-api';
          await put('ticket:'+msg.token,ticket);
        }
      }
      return {ticket};
    }
    if(!ticket)throw new Error('Download checkpoint is missing.');
    if(msg.type==='DOWNLOAD_FORGET'){localBytes.delete(ticket.token);return {};}
    const result=await downloaded(ticket);
    if(!result.done)return result;
    if(msg.type==='DOWNLOAD_BYTES'){
      // Read only a completed download belonging to this durable ticket. The
      // caller cannot provide a file path. Page File inputs are unnecessary.
      if(!Number.isInteger(msg.offset)||msg.offset<0||msg.offset>=result.item.fileSize)throw new Error('Invalid download byte offset.');
      if(!await chrome.extension.isAllowedFileSchemeAccess()){
        const e=new Error('In edge://extensions → FLOWDECK VIDEO → Details, enable Allow access to file URLs, then Resume. The completed video download is kept.');e.code='USER_ACTION';throw e;
      }
      let bytes=localBytes.get(ticket.token);
      if(!bytes){
        try{
          const response=await fetch(fileURL(result.item.filename));
          if(!response.ok)throw new Error('Local download read returned '+response.status);
          bytes=new Uint8Array(await response.arrayBuffer());
          if(bytes.length!==result.item.fileSize)throw new Error('The completed download changed size during reading.');
          // Retain at most one owned buffer; tickets on disk survive suspension.
          localBytes.clear();localBytes.set(ticket.token,bytes);
        }catch(error){const e=new Error('The video is downloaded, but its local file could not be read. Check file access or Import MP4s, then Resume. '+error.message);e.code='FILE_READ_FAILED';throw e;}
      }
      const end=Math.min(bytes.length,msg.offset+CHUNK_BYTES);let binary='';
      for(let n=msg.offset;n<end;n+=8192)binary+=String.fromCharCode(...bytes.subarray(n,Math.min(end,n+8192)));
      return {done:true,id:result.item.id,bytes:bytes.length,offset:msg.offset,next:end,data:btoa(binary)};
    }
    if(msg.type==='DOWNLOAD_READ'){
      const {root}=await cdp(tabId,'DOM.getDocument',{depth:0});
      const {nodeId}=await cdp(tabId,'DOM.querySelector',{nodeId:root.nodeId,selector:'#fdv-file-'+ticket.token});
      if(!nodeId)throw new Error('Video file receiver is missing.');
      await cdp(tabId,'DOM.setFileInputFiles',{nodeId,files:[result.item.filename]});
    }
    return {done:true,id:result.item.id,bytes:result.item.fileSize,filename:result.item.filename.split(/[\\/]/).pop(),association:result.association,attribution:result.attribution,sourceUrls:[result.item.url,result.item.finalUrl].filter(C.mediaURL)};
  });
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if(!msg?.fdv)return;
  route(msg,sender).then(data=>respond({ok:true,...data}),error=>respond({ok:false,error:String(error.message||error),code:error.code,diagnostic:error.diagnostic}));
  return true;
});
