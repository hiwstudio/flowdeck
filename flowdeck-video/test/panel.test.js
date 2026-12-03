const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(failure='RESULT_UNAVAILABLE'){
  const elements=new Map(),logs=[];let listener,runCount=0;
  const element=tag=>({tag,children:[],style:{},hidden:false,textContent:'',disabled:false,
    append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;},
    querySelectorAll(selector){const descendants=this.children.flatMap(c=>[c,...(c.children||[])]);return selector==='input:checked'?descendants.filter(c=>c.tag==='input'&&c.checked):[];},
    click(){return this.onclick?.();},attachShadow(){return shadow;}});
  const shadow={getElementById:id=>elements.get(id),set innerHTML(html){for(const [,id]of html.matchAll(/\bid="([^"]+)"/g))elements.set(id,element('div'));elements.get('recover').hidden=true;}};
  let job={id:'job-a',name:'Paused videos',status:'paused',rootName:null,error:null,prompts:[{id:'prompt-a',state:'collecting',submission:{projectId:'project-a',token:'paid-once'},results:[
    {id:'result-a',locator:{aliases:['old-a']},ticketAt:1,downloadKind:'url',editorId:'old-editor',receipt:null},
    {id:'result-b',locator:{aliases:['old-b']},receipt:null}]}]};
  const cards=['current-a','current-b'].map(id=>({ready:true,aliases:[id],title:id,poster:'https://flow.google.com/poster/'+id}));
  const FDV={version:'1.0.2',core:require('../src/core.js'),db:{get:async key=>key==='job'?structuredClone(job):undefined,put:async entries=>{for(const[key,value]of entries)if(key==='job')job=structuredClone(value);}},
    logger:{log:(event,data)=>logs.push({event,data})},files:{choose:async()=>({name:'output'})},
    flow:{assertProject(){},gallery:()=>cards,plain:c=>({aliases:c.aliases,title:c.title,poster:c.poster}),find:c=>cards.find(x=>x.aliases.includes(c.aliases[0]))},
    Engine:class{constructor({emit}){this.emit=emit;this.running=false;}async run(state){runCount++;state.status=failure?'paused':'done';state.errorCode=failure;state.error=failure?'Choose existing clips':null;job=structuredClone(state);this.emit(state);}stop(){}}};
  const chrome={runtime:{onMessage:{addListener:fn=>listener=fn}}};
  const document={createElement:element,documentElement:{appendChild(){}}};
  const ctx=vm.createContext({FDV,chrome,document,location:{pathname:'/project/project-a'},navigator:{locks:{request:async(name,options,fn)=>fn({})}},crypto:globalThis.crypto,console,Blob,URL,setTimeout});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/panel.js'),'utf8'),ctx);
  const init=()=>new Promise((resolve,reject)=>listener({type:'FDV_TOGGLE'},null,r=>r.ok?resolve():reject(new Error(r.error))));
  return {init,elements,logs,job:()=>job,runs:()=>runCount};
}
test('Resume immediately opens thumbnails when existing result links are unavailable',async()=>{
  const f=fixture();await f.init();await f.elements.get('run').onclick();
  assert.equal(f.elements.get('recover').hidden,false);assert.equal(f.elements.get('clips').children.length,2);
  assert.match(f.elements.get('note').textContent,/Select the existing videos/);assert(f.logs.some(x=>x.event==='recovery_picker_opened'));
});
test('explicit clip selection preserves the paid submission and clears stale bindings',async()=>{
  const f=fixture();await f.init();await f.elements.get('run').onclick();
  for(const label of f.elements.get('clips').children)label.children[0].checked=true;
  await f.elements.get('use-clips').onclick();
  const p=f.job().prompts[0];assert.equal(p.submission.token,'paid-once');assert.equal(p.results[0].id,'result-a');assert.equal(p.results[0].ticketAt,null);assert.equal(p.results[0].editorId,null);
  assert.deepEqual(p.results.map(r=>r.locator.aliases[0]),['current-a','current-b']);assert.equal(f.runs(),1);assert.equal(f.elements.get('recover').hidden,true);
});
test('a completed run does not show the recovery picker',async()=>{
  const f=fixture(null);await f.init();await f.elements.get('run').onclick();assert.equal(f.elements.get('recover').hidden,true);assert.equal(f.job().status,'done');
});
