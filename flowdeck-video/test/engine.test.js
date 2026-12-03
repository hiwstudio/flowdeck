const test=require('node:test'),assert=require('node:assert/strict');
require('../src/core.js');const Engine=require('../src/engine.js');
function fixture(count=2){
  const durable=new Map(),disk=new Map(),calls={generate:0,capture:0,write:0};let rejectWrites=false,failCommit=false,crashAfterWrite=false;
  const clone=structuredClone;
  const repo={get:async k=>clone(durable.get(k)),put:async entries=>{if(failCommit)throw new Error('Storage unavailable');for(const[k,v]of entries) v===undefined?durable.delete(k):durable.set(k,clone(v));}};
  const flow={project:()=> 'project-a',assertProject:()=>{},prepare:async()=>2,baseline:async()=>[],generate:async()=>{calls.generate++;},
    awaitBatch:async(p,t,save)=>{if(!p.results.length)p.results=Array.from({length:count},(_,i)=>({id:'v'+i,locator:{aliases:['clip'+i]},receipt:null}));await save();},
    capture:async()=>{calls.capture++;return {blob:new Blob(['complete-original']),bytes:17,hash:'hash'};}};
  const files={prepare:async()=>{},verify:async r=>{if(!disk.has(r.path))throw new Error('Missing file');},recover:async r=>disk.has(r.path),
    plan:async p=>({path:p.name+'-'+(disk.size+1)+'.mp4',hash:'hash',bytes:17}),
    write:async intent=>{calls.write++;if(rejectWrites)throw new Error('Folder disconnected');disk.set(intent.path,true);if(crashAfterWrite){failCommit=true;throw new Error('Tab lost after close');}}};
  const job={id:'job',name:'Scenes',delayMs:0,generationTimeoutMs:30000,prompts:[{id:'p',name:'scene',state:'queued',submission:null,results:[]}]};
  const make=()=>new Engine({repo,flow,files});
  return {job,repo,flow,files,calls,disk,make,reject:v=>rejectWrites=v,crash:v=>crashAfterWrite=v,storage:v=>failCommit=v};
}
for(const n of [1,2,3])test(`saves ${n} observed results although Flow hint is two`,async()=>{
  const f=fixture(n);await f.make().run(f.job);assert.equal(f.job.status,'done');assert.equal(f.calls.generate,1);assert.equal(f.disk.size,n);
});
test('submission is durable before Generate; uncertain click never triggers a second Generate',async()=>{
  const f=fixture();f.flow.generate=async()=>{f.calls.generate++;assert((await f.repo.get('job')).prompts[0].submission);throw new Error('Connection lost during click');};
  await f.make().run(f.job);assert.equal(f.job.status,'paused');
  const restored=await f.repo.get('job');await f.make().run(restored);assert.equal(f.calls.generate,1);assert.equal(restored.status,'done');
});
test('folder failure resumes cached MP4 bytes and never regenerates',async()=>{
  const f=fixture(1);f.reject(true);await f.make().run(f.job);assert.equal(f.job.status,'paused');assert.equal(f.calls.capture,1);
  f.reject(false);const restored=await f.repo.get('job');await f.make().run(restored);
  assert.equal(restored.status,'done');assert.equal(f.calls.generate,1);assert.equal(f.calls.capture,1);assert.equal(f.disk.size,1);
});
test('closed file is recovered from write intent after tab dies before receipt commit',async()=>{
  const f=fixture(1);f.crash(true);await assert.rejects(f.make().run(f.job),/Storage unavailable/);assert.equal(f.disk.size,1);
  f.storage(false);f.crash(false);const restored=await f.repo.get('job');assert(restored.prompts[0].results[0].writeIntent);
  await f.make().run(restored);assert.equal(f.calls.write,1);assert.equal(f.calls.generate,1);assert.equal(restored.status,'done');
});
test('Pause after retrieval retains bytes for Resume',async()=>{
  const f=fixture(1),engine=f.make(),capture=f.flow.capture;f.flow.capture=async()=>{const shot=await capture();engine.stop();return shot;};
  await engine.run(f.job);assert.equal(f.job.status,'paused');assert.equal(f.calls.write,0);
  f.flow.capture=capture;const restored=await f.repo.get('job');await f.make().run(restored);assert.equal(f.calls.capture,1);assert.equal(f.calls.generate,1);assert.equal(restored.status,'done');
});
test('missing saved receipt pauses without regenerating or overwriting',async()=>{
  const f=fixture(2);await f.make().run(f.job);f.job.prompts[0].state='collecting';f.disk.clear();await f.make().run(f.job);
  assert.equal(f.job.status,'paused');assert.equal(f.calls.generate,1);assert.equal(f.calls.write,2);
});
test('Resume recovers gallery bindings before capture and preserves the original submission',async()=>{
  const f=fixture(2);f.job.prompts[0].submission={projectId:'project-a',baseline:[],token:'paid-once'};f.job.prompts[0].batchComplete=true;
  f.job.prompts[0].results=[{id:'a',locator:{aliases:['stale-a']}},{id:'b',locator:{aliases:['stale-b']}}];
  let refreshed=false;f.flow.resumeBatch=async(p,repo,save)=>{p.results.forEach((r,i)=>r.locator.aliases=['current-'+i]);await save();refreshed=true;};
  const capture=f.flow.capture;f.flow.capture=async()=>{assert(refreshed);assert((await f.repo.get('job')).prompts[0].results[0].locator.aliases.includes('current-0'));return capture();};
  await f.make().run(f.job);assert.equal(f.job.status,'done');assert.equal(f.calls.generate,0);assert.equal(f.calls.write,2);
});
test('missing-result errors are persisted so the panel can show recovery immediately',async()=>{
  const f=fixture(1);f.flow.capture=async()=>{const e=new Error('Select the existing clip');e.code='RESULT_UNAVAILABLE';throw e;};
  await f.make().run(f.job);const state=await f.repo.get('job');assert.equal(state.status,'paused');assert.equal(state.errorCode,'RESULT_UNAVAILABLE');assert.equal(state.prompts[0].errorCode,'RESULT_UNAVAILABLE');assert.equal(f.calls.generate,1);
});
