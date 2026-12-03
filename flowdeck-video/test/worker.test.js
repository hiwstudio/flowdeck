const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(options={}){
  const storage={},session={},items=[],reads=[];let starts=0;
  const payload=options.payload||Buffer.alloc(100,9);
  const area=data=>({get:async key=>key===null?structuredClone(data):({[key]:data[key]}),set:async values=>Object.assign(data,structuredClone(values)),remove:async key=>delete data[key]});
  function worker(){
    let listener;const chrome={runtime:{id:'video-extension',onMessage:{addListener:fn=>listener=fn}},storage:{local:area(storage),session:area(session)},
      action:{onClicked:{addListener(){}}},tabs:{get:async()=>({id:options.tabId||1,url:'https://flow.google.com/u/2/project/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}),sendMessage:async()=>{}},
      debugger:{onDetach:{addListener(){}},onEvent:{addListener(){}},attach:async()=>{},detach:async()=>{},sendCommand:async()=>({})},
      extension:{isAllowedFileSchemeAccess:async()=>options.allowed!==false},
      downloads:{download:async o=>{starts++;const id=starts;items.push({id,url:o.url,filename:'C:/Downloads/'+o.filename,byExtensionId:'video-extension',state:'complete',fileSize:payload.length,exists:true,danger:'safe',startTime:new Date().toISOString()});return id;},search:async q=>q.id!==undefined?items.filter(x=>x.id===q.id):items}};
    const fetch=async url=>{reads.push(url);if(options.readError)throw new Error('File locked');return {ok:true,arrayBuffer:async()=>payload.buffer.slice(payload.byteOffset,payload.byteOffset+payload.byteLength)};};
    const ctx=vm.createContext({chrome,fetch,btoa,Uint8Array,URL,console,Map,Set,Promise,Date,Number,JSON,Error,RegExp,crypto:globalThis.crypto,setTimeout,clearTimeout});
    ctx.importScripts=(...names)=>names.forEach(name=>vm.runInContext(fs.readFileSync(path.join(__dirname,'../src',name),'utf8'),ctx));
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/worker.js'),'utf8'),ctx);
    return msg=>new Promise(resolve=>listener({fdv:true,...msg},{id:'video-extension',tab:{id:options.tabId||1,url:'https://flow.google.com/u/2/project/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}},resolve));
  }
  return {worker,items,storage,reads,starts:()=>starts};
}
const token='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',projectId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('download ticket persists through worker restart; same request never downloads twice',async()=>{
  const f=fixture();let send=f.worker();assert((await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'})).ok);
  send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  const status=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(status.done);assert.equal(f.starts(),1);
});
test('lost download-ID commit recovers the extension’s unique ticket filename',async()=>{
  const f=fixture();let send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  delete f.storage['ticket:'+token].downloadId;send=f.worker();const state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(state.done);assert.equal(f.starts(),1);
});
test('native downloads cannot be assigned when two candidates appear',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId});
  for(let id=1;id<3;id++)f.items.push({id,url:'https://flow-content.google/video/'+id,filename:'video.mp4',startTime:new Date().toISOString(),state:'complete',fileSize:100,exists:true});
  const state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(!state.ok);assert.match(state.error,/Multiple/);
});
test('browser safety review and other projects block file capture',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].danger='uncommon';let state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert.equal(state.code,'USER_ACTION');
  state=await send({type:'DOWNLOAD_STATUS',token,projectId:'cccccccc-cccc-cccc-cccc-cccccccccccc'});assert(!state.ok);assert.match(state.error,/original Flow project/);
});
test('completed bytes come from the ticket file, never a caller-supplied path',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].filename='C:\\Downloads\\FlowDeck Video\\staging\\'+token+' #%.mp4';
  const part=await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0,filename:'C:/unrelated/private.txt'});
  assert(part.ok);assert.equal(Buffer.from(part.data,'base64').length,100);assert.equal(part.next,100);
  assert.equal(f.reads[0],'file:///C:/Downloads/FlowDeck%20Video/staging/'+token+'%20%23%25.mp4');assert.equal(f.starts(),1);
});
test('owned download chunks survive worker suspension without a duplicate download',async()=>{
  const payload=Buffer.alloc(700000);for(let i=0;i<payload.length;i++)payload[i]=i%251;
  const f=fixture({payload});let send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  let offset=0,chunks=[];
  while(offset<payload.length){const part=await send({type:'DOWNLOAD_BYTES',token,projectId,offset});assert(part.ok);chunks.push(Buffer.from(part.data,'base64'));offset=part.next;send=f.worker();}
  assert.deepEqual(Buffer.concat(chunks),payload);assert.equal(f.starts(),1);
});
test('missing file permission pauses on the completed ticket',async()=>{
  const f=fixture({allowed:false}),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  const part=await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0});assert.equal(part.code,'USER_ACTION');assert.equal(f.reads.length,0);assert.equal(f.starts(),1);
});
test('a local read failure preserves the completed download for another Resume',async()=>{
  const f=fixture({readError:true}),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  const part=await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0});assert.equal(part.code,'FILE_READ_FAILED');assert((await send({type:'DOWNLOAD_STATUS',token,projectId})).done);assert.equal(f.starts(),1);
});
test('version 1.0.0 discarded tickets can recover their existing completed download',async()=>{
  const f=fixture(),send=f.worker(),at=Date.now();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  const restored=await send({type:'DOWNLOAD_RECOVER',projectId,at,kind:'url'});assert(restored.ok);assert.equal(restored.ticket.token,token);assert.equal(f.starts(),1);
});
test('a completed ticket can resume in a new tab for its original project',async()=>{
  const options={},f=fixture(options);let send=f.worker();const at=Date.now();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  options.tabId=7;send=f.worker();assert(!(await send({type:'DOWNLOAD_STATUS',token,projectId})).ok);
  const restored=await send({type:'DOWNLOAD_RECOVER',projectId,at,kind:'url'});assert(restored.ok);assert(restored.diagnostic.retargeted);assert.equal(restored.ticket.token,token);
  assert((await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0})).done);assert.equal(f.starts(),1);
});
test('incomplete or other-project tickets cannot be adopted by a new tab',async()=>{
  const options={},f=fixture(options);let send=f.worker();const at=Date.now();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].state='in_progress';options.tabId=7;send=f.worker();let restored=await send({type:'DOWNLOAD_RECOVER',projectId,at,kind:'url'});assert.equal(restored.ticket,null);assert.equal(f.storage['ticket:'+token].tabId,1);
  f.items[0].state='complete';f.storage['ticket:'+token].projectId='different-project';restored=await send({type:'DOWNLOAD_RECOVER',projectId,at,kind:'url'});assert.equal(restored.ticket,null);
});
test('API download ID stays valid while Edge has no target filename or attribution',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].state='in_progress';f.items[0].filename='';delete f.items[0].byExtensionId;
  const state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(state.ok);assert.equal(state.phase,'downloading');assert.equal(f.starts(),1);
});
test('a browser-renamed completed file is read through its recorded download ID',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].filename='C:/Downloads/Browser-chosen name.mp4';delete f.items[0].byExtensionId;
  const state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(state.done);assert.equal(state.association,'download-id');assert.equal(state.attribution,'absent');
  const part=await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0});assert(part.done);assert.equal(f.reads[0],'file:///C:/Downloads/Browser-chosen%20name.mp4');
});
test('lost API-ID persistence can recover its staging token without optional attribution',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  delete f.storage['ticket:'+token].downloadId;delete f.items[0].byExtensionId;
  assert((await send({type:'DOWNLOAD_STATUS',token,projectId})).done);assert.equal(f.starts(),1);
});
test('ID-less recovery cannot read a similarly named file outside staging',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  delete f.storage['ticket:'+token].downloadId;delete f.items[0].byExtensionId;f.items[0].filename='C:/Other/'+token+'.mp4';
  const state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert.equal(state.done,false);
});
test('explicit attribution or source conflicts still block capture with diagnostics',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].byExtensionId='another-extension';let state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert.equal(state.code,'DOWNLOAD_CONFLICT');assert.equal(state.diagnostic.attribution,'different');
  delete f.items[0].byExtensionId;f.items[0].url='https://flow-content.google/video/different';state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert.equal(state.code,'DOWNLOAD_CONFLICT');assert.match(state.error,/source changed/);
});
test('a completed download with pending file metadata is allowed to finish',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original'});
  f.items[0].fileSize=-1;let state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert.equal(state.phase,'finalizing-file');
  f.items[0].fileSize=100;state=await send({type:'DOWNLOAD_STATUS',token,projectId});assert(state.done);
});
test('an unused native fallback recovers the preceding completed API download',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original',submissionToken:'submission-a',resultId:'result-a'});delete f.items[0].byExtensionId;
  const nativeToken='cccccccc-cccc-cccc-cccc-cccccccccccc',at=Date.now();await send({type:'DOWNLOAD_BEGIN',token:nativeToken,projectId});
  const restored=await send({type:'DOWNLOAD_RECOVER',projectId,at,kind:'native',includeSourceFallback:true,submissionToken:'submission-a',resultId:'result-a'});assert(restored.ok);assert.equal(restored.ticket.token,token);assert.equal(restored.ticket.kind,'url');assert(restored.diagnostic.sourceFallback);
  assert.equal(f.starts(),1);assert((await send({type:'DOWNLOAD_BYTES',token,projectId,offset:0})).done);
});
test('source fallback cannot adopt a completed file bound to a different result',async()=>{
  const f=fixture(),send=f.worker();await send({type:'DOWNLOAD_BEGIN',token,projectId,url:'https://flow-content.google/video/original',submissionToken:'submission-a',resultId:'result-a'});
  const restored=await send({type:'DOWNLOAD_RECOVER',projectId,at:Date.now(),kind:'native',includeSourceFallback:true,submissionToken:'submission-a',resultId:'result-b'});assert.equal(restored.ticket,null);
});
