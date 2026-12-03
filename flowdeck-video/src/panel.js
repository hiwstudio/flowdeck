FDV.panel=(()=>{
  let host,shadow,job,engine,busy=false,note='',detail='',recovery=null;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $=id=>shadow.getElementById(id);
  const running=()=>!!engine?.running;
  async function exclusive(fn){
    if(!navigator.locks)throw new Error('This browser does not support the queue lock. Use current Edge or Chrome.');
    return navigator.locks.request('flowdeck-video-run',{ifAvailable:true},async lock=>{
      if(!lock)throw new Error('FlowDeck Video is active in another Flow tab. Pause that run first.');
      return fn();
    });
  }
  async function action(fn){if(busy)return;busy=true;note='';render();try{await fn();}catch(e){note=e.message||String(e);FDV.logger.log('panel_error',{error:note});}finally{busy=false;render();}}
  const progress=text=>{detail=text;if(shadow)$('detail').textContent=text;};
  async function withHidden(fn){const display=host?.style.display;if(host)host.style.display='none';try{return await fn();}finally{if(host)host.style.display=display;}}
  async function init(){
    if(host){host.hidden=!host.hidden;return;}
    host=document.createElement('div');host.id='fdv-panel';host.style.cssText='position:fixed;right:16px;top:16px;z-index:2147483647';
    shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML=`<style>
      :host{all:initial}*{box-sizing:border-box} [hidden]{display:none!important}
      .panel{width:410px;max-height:88vh;overflow:auto;background:#141723;color:#e5e9f5;border:1px solid #39415c;border-radius:14px;box-shadow:0 15px 50px #0008;font:13px/1.5 system-ui;padding:16px}
      header{display:flex;justify-content:space-between;align-items:center}header strong{letter-spacing:.06em}small,.muted{color:#9da9c7}h2{font-size:17px;margin:12px 0 4px;overflow-wrap:anywhere}
      button,.button{font:inherit;color:inherit;background:#293049;border:1px solid #414c70;border-radius:7px;padding:7px 10px;cursor:pointer;display:inline-block}button:hover:not(:disabled),.button:hover{background:#384364}button:disabled{opacity:.4;cursor:default}
      .primary{background:#6c55d7;border-color:#927bf1}.actions{display:flex;gap:7px;flex-wrap:wrap;margin:12px 0}.stats{display:flex;justify-content:space-between;background:#1d2335;padding:10px;border-radius:8px}
      #note{color:#ffe1b2;white-space:pre-wrap}#detail{color:#c5b7ff;min-height:20px;margin:8px 0}#rows{max-height:230px;overflow:auto}.row{padding:9px 0;border-bottom:1px solid #2e354c;display:grid;grid-template-columns:1fr auto;gap:5px}.row b{overflow-wrap:anywhere}.error{grid-column:1/-1;font-size:12px;color:#ffbfba}
      #recover{border:1px solid #655797;padding:10px;border-radius:8px}.clips{display:grid;grid-template-columns:1fr 1fr;gap:7px;max-height:280px;overflow:auto}.clip{background:#242b42;padding:5px;border-radius:5px;cursor:pointer}.clip img{width:100%;height:95px;object-fit:contain}.clip span{display:block;font-size:11px}
      details{border-top:1px solid #30374e;padding-top:10px;margin-top:12px}summary{cursor:pointer}footer{font-size:11px;color:#8390af;margin-top:12px}input[type=file]{display:none}
    </style><section class="panel"><header><strong>▶ FLOWDECK VIDEO</strong><button id="hide" title="Hide">×</button></header>
      <small>VIDEO QUEUE · <span id="version"></span></small><h2 id="title">Load a video job</h2>
      <div class="stats"><span id="state">Ready</span><span id="counts">0 videos saved</span></div>
      <p id="detail"></p><p id="note"></p><div id="rows"></div>
      <div class="actions"><button id="load">Load JSON</button><input id="json" type="file" accept=".json,application/json"><button id="folder">Choose folder</button><button id="run" class="primary">Run queue</button><button id="pause">Pause</button></div>
      <small id="destination">Select your output folder before running.</small>
      <section id="recover" hidden><b>Select this prompt’s existing clips</b><p id="recover-help"></p><div id="clips" class="clips"></div><div class="actions"><button id="use-clips">Use selected clips</button><button id="cancel-recover">Cancel</button></div></section>
      <details><summary>Recovery &amp; logs</summary><div class="actions"><button id="recover-open">Recover clips</button><button id="import">Import MP4s</button><input id="mp4" type="file" accept=".mp4,video/mp4" multiple><button id="export">Export log</button><button id="reset">Reset queue</button></div><small>Recover or import existing videos after an interrupted run. Reset starts new generations.</small></details>
      <footer>Keep Flow visible in Video / Frames mode. Flow’s settings determine the actual outputs. Run one automation extension at a time.</footer></section>`;
    document.documentElement.appendChild(host);
    engine=new FDV.Engine({repo:FDV.db,flow:FDV.flow,files:FDV.files,emit:state=>{job=state;render();}});
    job=await FDV.db.get('job');wire();render();
    const folder=await FDV.db.get('folder');if(folder)$('destination').textContent='Output folder: '+folder.name;
  }
  function pending(){return job?.prompts.find(p=>p.state!=='done'&&p.submission);}
  function remaining(p){return p?.results.filter(r=>!r.receipt)||[];}
  function render(){if(!shadow)return;
    $('version').textContent=FDV.version;$('title').textContent=job?.name||'Load a video job';
    $('state').textContent=running()?'Running':job?.status==='done'?'Complete':job?'Ready to resume':'Ready';
    const total=job?.prompts.reduce((n,p)=>n+p.results.filter(r=>r.receipt).length,0)||0;
    $('counts').textContent=`${total} video${total===1?'':'s'} saved`;
    $('note').textContent=note||job?.error||'';$('detail').textContent=detail;
    $('rows').innerHTML=(job?.prompts||[]).map(p=>`<div class="row"><b>${esc(p.id)}</b><span>${esc(p.state)}</span><small>${p.results.filter(r=>r.receipt).length}/${p.results.length||'—'} saved${p.submission?.hint?` · Flow ×${p.submission.hint}`:''}</small>${p.submission&&p.results.some(r=>r.receipt)?`<button data-review-prompt="${esc(p.id)}" title="Select the correct existing videos. Saved files are kept; generation is not repeated." ${busy||running()?'disabled':''}>Replace clips</button>`:''}${p.error?`<div class="error">${esc(p.error)}</div>`:''}</div>`).join('');
    for(const id of ['load','folder','reset','recover-open','import'])$(id).disabled=busy||running();
    $('reset').disabled=busy||running()||!job;
    $('run').disabled=busy||running()||!job||job.status==='done';$('run').textContent=job?.prompts.some(p=>p.submission)?'Resume':'Run queue';
    $('pause').disabled=!running();$('recover-open').disabled=busy||running()||!pending();$('import').disabled=busy||running()||!pending();
  }
  async function loadFile(file){const config=FDV.core.validate(JSON.parse(await file.text()));const definitionHash=await FDV.core.hash(new Blob([JSON.stringify(config)]));
    await exclusive(async()=>{
      const previous=await FDV.db.get('job');
      if(previous?.definitionHash===definitionHash){job=previous;note='Existing progress loaded. Resume continues it; Reset queue starts a new run.';return;}
      if(previous&&!confirm(`Replace the loaded queue “${previous.name}”? Its generated files are kept.`))return;
      if(previous){await FDV.db.put([['archive:'+previous.id,previous]]);}
      job={...config,id:crypto.randomUUID(),definitionHash,status:'ready',createdAt:Date.now(),error:null};
      await FDV.db.put([['job',job]]);FDV.logger.log('job_loaded',{name:job.name,prompts:job.prompts.length});detail='';
    });
  }
  async function run(){await exclusive(async()=>{job=await FDV.db.get('job');if(!job)throw new Error('Load a video job first.');await engine.run(job);});
    if(['RESULT_UNAVAILABLE','RESULT_OWNERSHIP_CONFLICT'].includes(job?.errorCode))await openRecovery();
  }
  async function openRecovery(promptId=null,replaceSaved=false){
    job=await FDV.db.get('job');const p=promptId?job?.prompts.find(p=>p.id===promptId):pending();if(!p?.submission)throw new Error('There is no recorded submission.');FDV.flow.assertProject(p.submission.projectId);
    if(!replaceSaved&&p.results.length&&!remaining(p).length)throw new Error('All recorded clips are already saved. Use Replace clips on the prompt to correct its selected videos.');
    if(/\/edit\//.test(location.pathname))throw new Error('Open All media, then click Recover clips to select your generated videos.');
    const known=job.prompts.flatMap(q=>q.results.filter(r=>q===p?!replaceSaved&&r.receipt:FDV.flow.owns(q,r)));
    const cards=FDV.flow.gallery().filter(c=>c.ready&&c.aliases.length&&!known.some(r=>FDV.core.same({...r.locator,aliases:[...(r.locator.aliases||[]),...(r.sourceAliases||[])]},c)));
    recovery={jobId:job.id,promptId:p.id,replaceSaved,cards:cards.map(FDV.flow.plain)};
    $('recover-help').textContent=`Choose only the videos generated for ${p.id}. Earlier results are excluded when their recorded identity is available.`;
    $('clips').replaceChildren();
    cards.forEach((c,i)=>{const el=document.createElement('label');el.className='clip';const input=document.createElement('input');input.type='checkbox';input.value=i;const img=document.createElement('img');if(FDV.core.mediaURL(c.poster))img.src=c.poster;img.alt=c.title;const span=document.createElement('span');span.textContent=c.title;el.append(input,img,span);$('clips').append(el);});$('recover').hidden=false;
    note=cards.length?'Select the existing videos below and click Use selected clips. Resume will save them.':'No completed video tiles are visible. Open All media, then click Recover clips.';
    FDV.logger.log('recovery_picker_opened',{promptId:p.id,available:cards.length,remaining:remaining(p).length});
  }
  function wire(){
    $('rows').onclick=event=>{const button=event.target.closest?.('[data-review-prompt]');if(button&&!button.disabled)action(()=>openRecovery(button.dataset.reviewPrompt,true));};
    $('hide').onclick=()=>host.hidden=true;
    $('load').onclick=()=>$('json').click();$('json').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)action(()=>loadFile(file));};
    $('folder').onclick=()=>action(async()=>{const h=await FDV.files.choose(job?.rootName);$('destination').textContent='Output folder: '+h.name;});
    $('run').onclick=()=>action(async()=>{await FDV.files.choose(job?.rootName);await run();});
    $('pause').onclick=()=>{engine.stop();progress('Pausing after the current browser action…');};
    $('reset').onclick=()=>action(()=>exclusive(async()=>{
      const old=await FDV.db.get('job');if(!old)return;
      if(!confirm('Reset this queue and generate new videos on the next Run? Saved files will be kept.'))return;
      await FDV.db.put([['archive:'+old.id,old]]);
      job={...old,id:crypto.randomUUID(),status:'ready',error:null,errorCode:null,createdAt:Date.now(),prompts:old.prompts.map(p=>({id:p.id,text:p.text,reference:p.reference,name:p.name,directory:p.directory,state:'queued',submission:null,results:[],error:null,errorCode:null}))};
      await FDV.db.put([['job',job]]);$('recover').hidden=true;detail='';
    }));
    $('export').onclick=()=>action(async()=>{
      const data={extension:'FLOWDECK VIDEO',version:FDV.version,exportedAt:new Date().toISOString(),job:FDV.core.publicCopy(await FDV.db.get('job')),logs:await FDV.db.logs()};
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.download='flowdeck-video-log.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
    $('recover-open').onclick=()=>action(openRecovery);
    $('cancel-recover').onclick=()=>{$('recover').hidden=true;recovery=null;};
    $('use-clips').onclick=()=>action(()=>exclusive(async()=>{
      job=await FDV.db.get('job');const p=job?.prompts.find(p=>p.id===recovery?.promptId);if(!recovery||job?.id!==recovery.jobId||!p)throw new Error('The queue changed. Reopen Recover clips.');
      FDV.flow.assertProject(p.submission.projectId);
      const selected=[...$('clips').querySelectorAll('input:checked')].map(el=>recovery.cards[Number(el.value)]);
      if(!selected.length)throw new Error('Select this prompt’s generated videos.');
      const live=selected.map(c=>FDV.flow.find(c));if(live.some(c=>!c?.ready))throw new Error('The gallery changed. Reopen Recover clips.');
      const outstanding=recovery.replaceSaved?p.results:remaining(p);
      for(const r of outstanding)if(r.writeIntent||r.owner&&!r.rejected&&r.cacheKey&&await FDV.db.get(r.cacheKey))throw new Error('A video has already been retrieved. Use Resume to finish saving its cached bytes before changing the clip selection.');
      const archive=structuredClone(p);
      // New IDs prevent an archived/rejected cached clip from being read through
      // the replacement's deterministic cache key. Saved receipt IDs stay intact.
      const chosen=live.map(c=>({id:crypto.randomUUID(),locator:FDV.flow.plain(c),receipt:null,
        owner:{kind:'manual-selection',submissionToken:p.submission.token,selectedAt:Date.now()}}));
      const replaceSaved=recovery.replaceSaved;
      p.results=[...(replaceSaved?[]:p.results.filter(r=>r.receipt)),...chosen];p.submission.ownershipVersion=1;p.submission.pending=[];
      p.observed=p.results.length;p.state='collecting';job.status='paused';
      p.batchComplete=true;p.providerFailures=0;p.error=null;p.errorCode=null;job.error=null;job.errorCode=null;
      await FDV.db.put([['selection-archive:'+job.id+':'+p.id+':'+crypto.randomUUID(),archive],['job',job]]);
      FDV.logger.log('clips_selected',{promptId:p.id,previous:archive.results.length,selected:chosen.length,replaceSaved});
      $('recover').hidden=true;recovery=null;note='Selection saved. Click Resume to download and save these clips. The existing generation is kept.';
    }));
    $('import').onclick=()=>$('mp4').click();$('mp4').onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length)action(()=>exclusive(async()=>{
      job=await FDV.db.get('job');const p=pending();if(!p)throw new Error('There is no interrupted video submission.');
      let target=remaining(p);if(target.length&&files.length!==target.length)throw new Error(`Choose the ${target.length} remaining MP4 files.`);
      if(!target.length){if(p.results.length)throw new Error('These results are already saved.');target=files.map(()=>({id:crypto.randomUUID(),locator:{aliases:[]},receipt:null}));}
      const entries=[];for(let i=0;i<files.length;i++){const shot=await FDV.files.inspect(files[i]);
        target[i].owner={kind:'manual-import',submissionToken:p.submission.token,selectedAt:Date.now()};target[i].rejected=null;target[i].locator={aliases:[]};
        target[i].sourceUrl=null;target[i].sourceAliases=[];target[i].ticket=null;target[i].ticketAt=null;target[i].downloadKind=null;target[i].editorId=null;
        target[i].cacheKey=`clip:${job.id}:${p.id}:${target[i].id}`;entries.push([target[i].cacheKey,shot]);}
      if(!p.results.length)p.results=target;p.batchComplete=true;p.providerFailures=0;p.error=null;p.errorCode=null;job.error=null;job.errorCode=null;
      await FDV.db.put([...entries,['job',job]]);note='MP4 files cached. Click Resume to save them to your output folder.';
    }));};
  }
  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{if(msg.type==='FDV_TOGGLE'){init().then(()=>respond({ok:true}),e=>{console.error(e);respond({ok:false,error:e.message});});return true;}});
  return {progress,withHidden};
})();
