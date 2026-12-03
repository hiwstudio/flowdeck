FDV.bus={async send(type,payload={}) {
  // These operations can be repeated with the SAME durable ticket/offset.
  // Never retry clicks, uploads or Generate after an uncertain response.
  const retryable=['DOWNLOAD_BEGIN','DOWNLOAD_STATUS','DOWNLOAD_BYTES','DOWNLOAD_RECOVER','DOWNLOAD_FORGET'].includes(type);
  for(let attempt=0;;attempt++){
    let response;
    try { response=await chrome.runtime.sendMessage({fdv:true,type,...payload}); }
    catch(error){
      if(!retryable)throw error;
      if(attempt<3){FDV.logger?.log('download_transport_retry',{action:type,attempt:attempt+1,error:String(error.message||error)});await FDV.core.sleep([500,1500,3000][attempt]);continue;}
      const failure=new Error('Connection to the download worker was interrupted. The download checkpoint is kept; Resume retries the same file.');
      failure.code='DOWNLOAD_TRANSPORT';throw failure;
    }
    if(!response){
      if(retryable&&attempt<3){await FDV.core.sleep([500,1500,3000][attempt]);continue;}
      const error=new Error('The extension worker did not respond. Resume keeps the existing download checkpoint.');error.code=retryable?'DOWNLOAD_TRANSPORT':'WORKER_UNAVAILABLE';throw error;
    }
    if(!response.ok){const error=new Error(response.error||'The extension worker could not complete this action.');error.code=response.code;error.diagnostic=response.diagnostic;throw error;}
    return response;
  }
}};
FDV.db=(()=>{
  let opening;
  const open=()=>opening||=(new Promise((resolve,reject)=>{
    const request=indexedDB.open('flowdeck-video-1',1);
    request.onupgradeneeded=()=>{request.result.createObjectStore('kv');request.result.createObjectStore('logs',{autoIncrement:true});};
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  }));
  async function get(key){const db=await open();return new Promise((resolve,reject)=>{const r=db.transaction('kv').objectStore('kv').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
  async function put(entries){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('kv','readwrite');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||new Error('Checkpoint could not be stored.'));for(const [key,value] of entries){if(value===undefined)tx.objectStore('kv').delete(key);else tx.objectStore('kv').put(value,key);}});}
  async function log(event,detail){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('logs','readwrite'),s=tx.objectStore('logs');s.add({ts:Date.now(),event,detail:FDV.core.publicCopy(detail)});const r=s.count();r.onsuccess=()=>{let excess=r.result-1500;if(excess>0){const c=s.openCursor();c.onsuccess=()=>{const cursor=c.result;if(cursor&&excess-->0){cursor.delete();cursor.continue();}};}};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}
  async function logs(){const db=await open();return new Promise((resolve,reject)=>{const r=db.transaction('logs').objectStore('logs').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
  return {get,put,log,logs};
})();
FDV.logger={log:(event,detail)=>FDV.db.log(event,detail).catch(()=>{})};
