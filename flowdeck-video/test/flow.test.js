const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const C=require('../src/core.js');
function mp4(){const box=(type,n)=>{const b=Buffer.alloc(n+8);b.writeUInt32BE(b.length);b.write(type,4);return b;};return Buffer.concat([box('ftyp',8),box('moov',8),box('mdat',24)]);}
function fixture(options={}){
  const calls=[],fetches=[],payload=mp4(),projectId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',galleryPath='/project/'+projectId;
  const location={pathname:galleryPath},events=[];let clock=Date.now(),menuOpen=false;
  const poster={src:'https://flow.google.com/poster/opaque-A',currentSrc:'',complete:true,naturalWidth:360};
  const preview={currentSrc:options.tileSource||'',src:''},player={currentSrc:'https://flow.google.com/video/selected.mp4',getRootNode:()=>({host:null})};
  const tile={isConnected:true,textContent:'A completed video',getAttribute:name=>name==='aria-label'?'Generated clip':null,
    getClientRects:()=>[{}],getBoundingClientRect:()=>({x:10,y:10,width:100,height:100}),scrollIntoView(){},
    querySelectorAll:selector=>selector==='video-tile'?[{}]:selector==='poster'?[poster]:selector==='video'?(options.tileSource?[preview]:[]):[]};
  let tiles=options.missing?[]:[tile];
  const menuButton={textContent:options.nativeLabel||'Download video',getAttribute:()=>null,getClientRects:()=>[{}],getBoundingClientRect:()=>({x:10,y:10,width:100,height:30}),scrollIntoView(){}};
  const document={querySelectorAll:selector=>selector==='tile'?tiles:selector==='video'&&location.pathname.includes('/edit/')?[player]:selector.includes('[role="menuitem"]')&&menuOpen&&!options.noMenu?[menuButton]:[]};
  const error=(message,code)=>Object.assign(new Error(message),{code});
  const bus={send:async(type,msg)=>{
    calls.push(type);
    if(type==='CONTEXT')menuOpen=true;
    if(type==='DOWNLOAD_BEGIN'&&msg.url&&options.sourceStartFails)throw new Error('Source download unavailable');
    if(type==='DOUBLE_CLICK'){location.pathname=galleryPath+'/edit/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';events.push('editor-open');}
    if(type==='SOURCE_GET')return {urls:[]};
    if(type==='DOWNLOAD_RECOVER')return {ticket:options.restore?{token:'old-ticket',at:clock,kind:'url'}:null};
    if(type==='DOWNLOAD_STATUS'){if(options.conflict)throw error('Download source changed','DOWNLOAD_CONFLICT');return {done:true,sourceUrls:options.sourceUrls||[]};}
    if(type==='DOWNLOAD_BYTES'){
      if(options.readError)throw error('Local file could not be read','FILE_READ_FAILED');
      return {done:true,id:1,bytes:payload.length,offset:msg.offset,next:payload.length,data:payload.subarray(msg.offset).toString('base64')};
    }
    return {ok:true};
  }};
  const FDV={core:{...C,sleep:async ms=>{clock+=ms;}},selectors:{video:{mediaTile:'tile',videoTile:'video-tile',videoPoster:'poster',mediaId:()=>null}},
    reference:{prepareInput:async()=>{}},panel:{withHidden:fn=>fn(),progress(){}},bus,logger:{log:(event,data)=>events.push(event)},
    files:{inspect:async blob=>{await C.mp4(blob);events.push('inspect:'+location.pathname);return {blob,bytes:blob.size,hash:await C.hash(blob)};}}};
  class Clock extends Date {static now(){return clock;}}
  const fetch=async source=>{fetches.push({source,route:location.pathname});if(options.fetchError)throw new Error('CORS denied');return {ok:true,blob:async()=>new Blob([payload])};};
  const ctx=vm.createContext({FDV,document,location,history:{back:()=>{events.push('back');location.pathname=galleryPath;}},
    getComputedStyle:()=>({visibility:'visible'}),crypto:globalThis.crypto,Blob,AbortSignal,atob,Uint8Array,Date:Clock,fetch,console});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/flow.js'),'utf8'),ctx);
  const result={id:'result-1',locator:options.missing?{aliases:['poster:old']} : FDV.flow.plain(FDV.flow.gallery()[0]),receipt:null};
  const prompt={id:'prompt-1',submission:{projectId,baseline:[]},results:[result],batchComplete:true};
  let checkpoints=0;
  const capture=()=>FDV.flow.capture({id:'job-1'},prompt,result,async()=>{checkpoints++;},()=>{});
  const setCards=(...names)=>{tiles=names.map(name=>({...tile,querySelectorAll:selector=>selector==='poster'?[{...poster,src:'https://flow.google.com/poster/'+name}]:selector==='video'&&options.tileSources?.[name]?[{currentSrc:options.tileSources[name]}]:tile.querySelectorAll(selector)}));};
  return {capture,result,prompt,calls,fetches,events,location,payload,checkpoints:()=>checkpoints,galleryPath,setCards,flow:FDV.flow};
}
test('selected editor MP4 is read before returning to the gallery',async()=>{
  const f=fixture(),shot=await f.capture();
  assert.deepEqual(Buffer.from(await shot.blob.arrayBuffer()),f.payload);
  assert(f.fetches[0].route.includes('/edit/'));assert(f.events.findIndex(e=>e.startsWith('inspect:'))<f.events.indexOf('back'));
  assert(!f.calls.includes('DOWNLOAD_BEGIN'));assert.equal(f.location.pathname,f.galleryPath);assert(f.result.locator.aliases.some(x=>x.startsWith('editor:')));
});
test('a source on the exact hovered tile saves without remounting the gallery',async()=>{
  const source='https://flow.google.com/video/tile.mp4',f=fixture({tileSource:source}),shot=await f.capture();
  assert.equal(shot.bytes,f.payload.length);assert.equal(f.fetches[0].source,source);assert(!f.calls.includes('DOUBLE_CLICK'));assert(!f.calls.includes('DOWNLOAD_BEGIN'));
});
test('an unreadable network response falls back to owned worker bytes',async()=>{
  const f=fixture({fetchError:true}),shot=await f.capture();assert.equal(shot.bytes,f.payload.length);
  assert(f.calls.includes('DOWNLOAD_BEGIN'));assert(f.calls.includes('DOWNLOAD_BYTES'));assert(!f.calls.includes('DOWNLOAD_READ'));
});
test('local-file failure keeps its completed ticket and never starts another export',async()=>{
  const f=fixture({readError:true});f.result.ticket='kept-ticket';f.result.ticketAt=Date.now();
  await assert.rejects(f.capture(),e=>e.code==='FILE_READ_FAILED');assert.equal(f.result.ticket,'kept-ticket');
  assert(!f.calls.includes('DOWNLOAD_BEGIN'));assert(!f.calls.includes('HOVER'));assert.equal(f.fetches.length,0);
});
test('the old discarded download is recovered even when gallery links are gone',async()=>{
  const f=fixture({restore:true,missing:true});f.result.ticketAt=Date.now();f.result.downloadKind='url';
  const shot=await f.capture();assert.equal(shot.bytes,f.payload.length);assert.equal(f.result.ticket,'old-ticket');
  assert(f.calls.includes('DOWNLOAD_RECOVER'));assert(!f.calls.includes('DOUBLE_CLICK'));assert(!f.calls.includes('DOWNLOAD_BEGIN'));
});
test('a missing gallery identity gives recovery instructions before any hover',async()=>{
  const f=fixture({missing:true});await assert.rejects(f.capture(),e=>e.code==='RESULT_UNAVAILABLE'&&/Recover clips/.test(e.message));
  assert(!f.calls.includes('HOVER'));assert(!f.calls.includes('DOUBLE_CLICK'));assert(!f.calls.includes('DOWNLOAD_BEGIN'));
});
function oldBatch(){const f=fixture();f.prompt.results.push({id:'result-2',locator:{aliases:['poster:https://flow.google.com/poster/opaque-B']},receipt:null});f.result.sourceUrl='https://flow.google.com/video/old.mp4';f.result.ticketAt=Date.now()-60000;f.result.editorId='old-editor';f.setCards('fresh-A','fresh-B');return f;}
test('Resume checkpoints an entirely unsaved remounted batch before retrieval',async()=>{
  const f=oldBatch();let committed;
  const rebound=await f.flow.resumeBatch(f.prompt,{get:async()=>undefined},async()=>{committed=structuredClone(f.prompt);},()=>{});
  assert(rebound);assert.equal(committed.results.length,2);assert.deepEqual(committed.results.map(r=>r.id),['result-1','result-2']);
  assert.equal(new Set(committed.results.flatMap(r=>r.locator.aliases)).size,2);assert.equal(committed.results[0].ticketAt,null);assert.equal(committed.results[0].editorId,null);
  assert(f.events.includes('batch_links_recovered'));assert.equal(f.calls.length,0);
});
test('batch recovery accounts for historical videos and excludes them',async()=>{
  const f=oldBatch();f.prompt.submission.baseline=[{aliases:['poster:https://flow.google.com/poster/history']}];f.setCards('history','fresh-A','fresh-B');
  assert(await f.flow.resumeBatch(f.prompt,{get:async()=>undefined},async()=>{},()=>{}));
  assert(f.prompt.results.every(r=>!r.locator.aliases.some(a=>a.endsWith('/history'))));
});
test('missing historical inventory never reassigns old videos as new results',async()=>{
  const f=oldBatch();f.prompt.submission.baseline=[{aliases:['poster:https://flow.google.com/poster/history']}];const original=structuredClone(f.prompt);
  assert.equal(await f.flow.resumeBatch(f.prompt,{get:async()=>undefined},async()=>assert.fail('must not commit'),()=>{}),false);
  assert.deepEqual(structuredClone(f.prompt),original);
});
test('additional or missing current videos require explicit selection',async()=>{
  for(const names of [['fresh-A'],['fresh-A','fresh-B','extra']]){const f=oldBatch();f.setCards(...names);const original=structuredClone(f.prompt);
    assert.equal(await f.flow.resumeBatch(f.prompt,{get:async()=>undefined},async()=>assert.fail('must not commit'),()=>{}),false);assert.deepEqual(structuredClone(f.prompt),original);}
});
test('saved, writing, downloading or cached clips retain their exact binding',async()=>{
  for(const field of ['receipt','writeIntent','ticket','cacheKey']){const f=oldBatch();f.result[field]=field==='cacheKey'?'cached-clip':{};const original=structuredClone(f.prompt);
    const get=async key=>key==='cached-clip'?{blob:new Blob(['owned'])}:undefined;
    assert.equal(await f.flow.resumeBatch(f.prompt,{get},async()=>assert.fail('must not commit'),()=>{}),false);assert.deepEqual(structuredClone(f.prompt),original);}
});
test('a surviving exact tile keeps its source while the missing sibling gets a fresh binding',async()=>{
  const f=oldBatch();f.setCards('fresh-B','opaque-A');const source=f.result.sourceUrl;
  assert(await f.flow.resumeBatch(f.prompt,{get:async()=>undefined},async()=>{},()=>{}));assert.equal(f.result.sourceUrl,source);
  assert(f.prompt.results[1].locator.aliases.some(a=>a.endsWith('/fresh-B')));assert(f.prompt.results[0].locator.aliases.some(a=>a.endsWith('/opaque-A')));
});
test('Resume replaces an unused native ticket with its recovered source download',async()=>{
  const f=fixture({restore:true,missing:true});f.result.ticket='unused-native';f.result.ticketAt=Date.now();f.result.downloadKind='native';f.result.exportClicked=false;
  const shot=await f.capture();assert.equal(shot.bytes,f.payload.length);assert.equal(f.result.ticket,'old-ticket');assert.equal(f.result.downloadKind,'url');
  assert(!f.calls.includes('HOVER'));assert(!f.calls.includes('DOWNLOAD_BEGIN'));
});
test('a real download conflict preserves its ticket instead of starting another export',async()=>{
  const f=fixture({conflict:true});f.result.ticket='kept-ticket';f.result.ticketAt=Date.now();f.result.downloadKind='url';
  await assert.rejects(f.capture(),e=>e.code==='DOWNLOAD_CONFLICT');assert.equal(f.result.ticket,'kept-ticket');assert(!f.calls.includes('HOVER'));assert(!f.calls.includes('DOWNLOAD_BEGIN'));
});
test('native export recognizes video and icon-combined Download labels',async()=>{
  for(const nativeLabel of ['Download video','file_download Download','downloadDownload','download Download media']){
    const f=fixture({fetchError:true,sourceStartFails:true,nativeLabel}),shot=await f.capture();assert.equal(shot.bytes,f.payload.length);assert.equal(f.result.downloadKind,'native');assert(f.calls.includes('TRUSTED_CLICK'));
  }
});
test('a missing native menu logs its control and clears the unused watch ticket',async()=>{
  const f=fixture({fetchError:true,sourceStartFails:true,noMenu:true});
  await assert.rejects(f.capture(),e=>e.code==='CONTROL_UNAVAILABLE'&&/Download/.test(e.message));assert.equal(f.result.ticket,null);assert.equal(f.result.ticketAt,null);assert(f.events.includes('control_unavailable'));
});
test('a completed download binds its exact source to a remounted tile before caching',async()=>{
  const source='https://flow.google.com/video/source-A',f=fixture({sourceUrls:[source],tileSources:{'fresh-A':source}});
  f.setCards('fresh-A');f.result.ticket='completed-ticket';f.result.ticketAt=Date.now();f.result.downloadKind='url';
  const shot=await f.capture();assert.equal(shot.bytes,f.payload.length);assert(f.result.sourceAliases.includes('source:'+source));assert(f.result.locator.aliases.some(a=>a.endsWith('/fresh-A')));assert(f.checkpoints()>0);
});
test('only a uniquely unacquired sibling is recovered after its saved clip is accounted for',async()=>{
  const source='https://flow.google.com/video/source-A',f=fixture({tileSources:{'fresh-A':source}});
  f.setCards('fresh-A','fresh-B');f.result.receipt={path:'saved-01.mp4',hash:'verified'};f.result.sourceAliases=['source:'+source];const saved=structuredClone(f.result);
  const remaining={id:'result-2',locator:{aliases:['old-B']},receipt:null};f.prompt.results.push(remaining);
  assert(await f.flow.resumeOne(f.prompt,remaining,{get:async()=>undefined},async()=>{},()=>{}));
  assert(remaining.locator.aliases.some(a=>a.endsWith('/fresh-B')));assert.deepEqual(structuredClone(f.result),saved);assert.equal(f.calls.length,0);
});
test('partial recovery cannot reassign a cached clip or an ambiguous remainder',async()=>{
  const source='https://flow.google.com/video/source-A';
  for(const cached of [true,false]){const f=fixture({tileSources:{'fresh-A':source}});f.setCards('fresh-A','fresh-B',...(cached?[]:['extra']));
    f.result.receipt={path:'saved-01.mp4'};f.result.sourceAliases=['source:'+source];const remaining={id:'result-2',locator:{aliases:['old-B']},receipt:null,cacheKey:'cached'};f.prompt.results.push(remaining);const original=structuredClone(remaining);
    assert.equal(await f.flow.resumeOne(f.prompt,remaining,{get:async()=>cached?{blob:new Blob(['owned'])}:undefined},async()=>assert.fail('must not commit'),()=>{}),false);assert.deepEqual(remaining,original);
  }
});
