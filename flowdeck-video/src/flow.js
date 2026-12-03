FDV.flow=(()=>{
  const C=FDV.core,V=FDV.selectors.video,sleep=C.sleep;
  const downloadContext=(p,result)=>({projectId:p.submission.projectId,submissionToken:p.submission.token,resultId:result.id});
  const downloadLabel=el=>/^(?:file_download\s*|download\s*(?=download))?download(?:\s+(?:media|video|clip|original))?$/i.test(label(el));
  const pageId=crypto.randomUUID(),nodes=new WeakMap();let nodeSeq=0,watch=null;
  const project=()=>location.pathname.match(/\/project\/([a-f0-9-]{36})(?:\/|$)/i)?.[1]||null;
  function assertProject(id){if(!id||project()!==id)throw new Error('Return to the Flow project where this prompt was submitted.');}
  function roots(root=document){const list=root.shadowRoot?[root,root.shadowRoot]:[root];for(let i=0;i<list.length;i++)for(const el of list[i].querySelectorAll('*'))if(el.shadowRoot&&el.id!=='fdv-panel')list.push(el.shadowRoot);return list;}
  const query=(selector,root=document)=>[...new Set(roots(root).flatMap(r=>[...r.querySelectorAll(selector)]))];
  const visible=el=>!!el&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
  const enabled=el=>visible(el)&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';
  const label=el=>(el?.getAttribute('aria-label')||el?.innerText||el?.textContent||'').replace(/\s+/g,' ').trim();
  const parent=el=>el.parentElement||el.getRootNode()?.host;
  function container(el){for(let node=parent(el);node;node=parent(node))if(node.matches?.(V.mediaTile))return node;return null;}
  const rendered=el=>visible(el)||query('img,video,span,[role="progressbar"],[role="status"]',el).some(visible);
  function inPicker(el){for(let node=el;node;node=parent(node))if(node.matches?.('[role="dialog"],[role="listbox"],[role="option"]'))return true;return false;}
  const inTile=(selector,tile)=>query(selector,tile).filter(el=>container(el)===tile&&!inPicker(el));
  function playerSource(video){
    const declared=video.src||query('source',video)[0]?.src,source=video.currentSrc||declared;
    // During a player update currentSrc can still name the previous clip even
    // though src already requests the next one. Wait for the new metadata.
    if(declared&&video.currentSrc&&C.normalizeURL(declared)!==C.normalizeURL(video.currentSrc))return null;
    return video.readyState>=1&&video.videoWidth>0&&video.videoHeight>0&&C.videoURL(source)?source:null;
  }
  function gallery(){return query(V.mediaTile).flatMap(tile=>{
    // Picker items, hidden video templates inside image cards and nested grids
    // are not generated video results in the visible gallery.
    if(!tile.isConnected||inPicker(tile))return [];
    const videos=inTile(V.videoTile,tile);
    if(videos.length!==1)return [];
    const videoNode=videos[0];
    // Flow can mount the preview beside its custom video component. Keep the
    // scope inside this one video card, excluding nested cards and pickers.
    if(!rendered(videoNode)&&!inTile('video,'+V.videoPoster,tile).some(visible))return [];
    if(!nodes.has(tile))nodes.set(tile,`${pageId}:${++nodeSeq}`);
    const poster=inTile(V.videoPoster,tile)[0],src=poster?.currentSrc||poster?.src||'';
    const aliases=[];
    if(src)aliases.push('poster:'+C.normalizeURL(src));
    // Read IDs from the result's own components. IDs on nested reference assets
    // or action controls must not become aliases for the generated video.
    for(const name of ['data-asset-id','data-generation-id'])for(const el of [tile,videoNode]){const id=el.getAttribute(name);if(id)aliases.push(name+':'+id);}
    for(const a of inTile('a[href]',tile)){const id=a.href.match(/\/edit\/([a-f0-9-]{36})/i)?.[1];if(id)aliases.push('editor:'+id);}
    const thumbnailId=V.mediaId(poster);if(thumbnailId)aliases.push('thumbnail:'+thumbnailId);
    const sources=[...new Set(inTile('video',tile).map(playerSource).filter(Boolean))];
    for(const src of sources)aliases.push('source:'+C.normalizeURL(src));
    const text=(videoNode.textContent||'').replace(/\s+/g,' ').trim();
    const failed=/\b(generation failed|couldn.t generate|unable to generate|something went wrong|violates|not enough credits)\b/i.test(text);
    const progress=/^(?:(?:generating|queued|processing)(?:\.{1,3})?(?:\s+\d{1,3}%)?|\d{1,3}%)$/i;
    const rendering=progress.test(text)||query('span,p,[role="status"],[role="progressbar"]',videoNode).some(el=>visible(el)&&
      (progress.test(label(el))||progress.test(el.getAttribute('aria-valuetext')||'')));
    // A generic player/poster loading spinner is busy, but does not establish
    // that this prompt is generating a new video. Require generation status.
    const busy=rendering||videoNode.getAttribute('aria-busy')==='true'||query('[role="progressbar"],[aria-busy="true"]',videoNode).some(visible);
    return [{tile,videoNode,aliases:[...new Set(aliases)],node:nodes.get(tile),title:tile.getAttribute('aria-label')||'',poster:src,
      busy,rendering,failed,ready:((!!poster?.complete&&poster.naturalWidth>0&&C.mediaURL(src))||sources.length===1)&&!busy&&!failed}];
  });}
  function generationProgress(tile){
    // Log (8) exposes this explicit pending component under one video card,
    // with no percentage/status labels. Image cards and generic spinners do
    // not qualify. Existing cards must settle before the submission baseline.
    if(inTile(V.videoTile,tile).length===1&&rendered(tile)&&inTile(V.videoPending,tile).some(el=>visible(el)||query('*',el).some(visible)))
      return {rendering:true,kind:'video-pending-component'};
    const textPattern=/^(?:generating|queued|processing|in progress)(?:\s+(?:a\s+)?(?:video|videos|clip|clips))?(?:\s*[.\u2026]{1,3})?(?:\s*\d{1,3}(?:\.\d+)?\s*%)?$/i;
    const percentage=text=>{const match=text.match(/^(\d{1,3}(?:\.\d+)?)\s*%$/);return match&&Number(match[1])<=100?Number(match[1]):null;};
    const candidates=[tile,...inTile('span,p,div,progress,[role="status"],[role="progressbar"],[aria-label],[aria-valuetext]',tile)];
    for(const el of candidates){
      if(!visible(el))continue;
      for(const value of [el.getAttribute('aria-label'),el.getAttribute('aria-valuetext'),el.textContent]){
        const text=(value||'').replace(/\s+/g,' ').trim();
        if(textPattern.test(text))return {rendering:true,kind:'generation-label',text:text.slice(0,100)};
        const percent=percentage(text);if(percent!==null)return {rendering:true,kind:'percentage',percent};
      }
      if(el.getAttribute('role')==='progressbar'){
        const raw=el.getAttribute('aria-valuenow'),max=el.getAttribute('aria-valuemax');
        if(raw!==null&&raw.trim()!==''&&Number.isFinite(Number(raw))&&Number(raw)>=0&&Number(raw)<=(max===null?100:Number(max))&&Number(max===null?100:max)>0)
          return {rendering:true,kind:'determinate-progress',value:Number(raw),max:Number(max===null?100:max)};
      }
      if(el.localName==='progress'&&el.hasAttribute('value'))return {rendering:true,kind:'html-progress',value:el.value,max:el.max};
    }
    // Indeterminate loading spinners alone still cannot establish generation.
    return {rendering:false};
  }
  function generationGallery(){
    const videoCards=new Map(gallery().map(c=>[c.tile,c]));
    return query(V.mediaTile).flatMap(tile=>{
      if(!tile.isConnected||inPicker(tile))return [];
      const video=videoCards.get(tile),progress=generationProgress(tile),tracked=watch?.tracks.has(tile);
      if(!video&&!progress.rendering&&!tracked)return [];
      const components=inTile(V.videoTile,tile);if(components.length>1)return [];
      if(!nodes.has(tile))nodes.set(tile,`${pageId}:${++nodeSeq}`);
      const aliases=[];
      for(const name of ['data-asset-id','data-generation-id'])for(const el of [tile,...components]){const id=el.getAttribute(name);if(id)aliases.push(name+':'+id);}
      const text=(tile.textContent||'').replace(/\s+/g,' ').trim();
      const failed=/\b(generation failed|couldn.t generate|unable to generate|something went wrong|violates|not enough credits)\b/i.test(text);
      const card=video||{tile,videoNode:components[0]||null,aliases:[...new Set(aliases)],node:nodes.get(tile),title:tile.getAttribute('aria-label')||'',poster:'',ready:false,busy:false,failed:false};
      return [{...card,progress,rendering:progress.rendering||!!card.rendering,busy:progress.rendering||card.busy,
        failed:failed||card.failed,ready:!!video?.ready&&!progress.rendering&&!failed}];
    });
  }
  function generationDiagnostic(p,cards,reason){
    const recognized=new Map(cards.map(c=>[c.tile,c]));
    FDV.logger.log('generation_progress_snapshot',{promptId:p.id,reason,tileCount:query(V.mediaTile).length,
      cards:query(V.mediaTile).filter(tile=>tile.isConnected&&!inPicker(tile)).slice(0,24).map(tile=>{
        const c=recognized.get(tile);return {node:nodes.get(tile)||null,recognized:!!c,videoComponent:inTile(V.videoTile,tile).length,
          ready:c?.ready,busy:c?.busy,failed:c?.failed,progress:c?.progress,bindings:c?bindingSummary(c):[],
          components:[...new Set(query('*',tile).map(el=>el.localName).filter(tag=>tag?.startsWith('flow-')))].slice(0,20),
          labels:inTile('span,p,[role="status"],[role="progressbar"],[aria-valuetext]',tile).filter(visible).map(label).filter(text=>text&&text.length<=120).slice(0,16)};}),
      outsideTiles:query('[role="status"],[role="progressbar"],progress').filter(el=>visible(el)&&!container(el)&&!inPicker(el)).slice(0,12).map(el=>({tag:el.localName,role:el.getAttribute('role'),text:label(el).slice(0,120),value:el.getAttribute('aria-valuenow')}))});
  }
  const plain=c=>({aliases:c.aliases,node:c.node,title:c.title,poster:c.poster});
  // Rendering cards may show the shared start-frame image or a shared loading
  // poster. Those resources cannot identify a generation across remount.
  const pendingIdentity=c=>({...plain(c),poster:'',aliases:c.aliases.filter(a=>/^(?:data-asset-id:|data-generation-id:|editor:)/.test(a))});
  // DOM nodes and positions may be recycled. Completed media matches only by
  // exact aliases, with contradictory permanent IDs rejected by core.same.
  const matches=(a,b)=>C.same(a,b);
  function identity(record){const locator=record.locator||record;return {...locator,aliases:[...(locator.aliases||[]),...(record.sourceAliases||[]),...(record.sourceUrl&&C.mediaURL(record.sourceUrl)?['source:'+C.normalizeURL(record.sourceUrl)]:[]),...(record.editorId?['editor:'+record.editorId]:[])]};}
  function find(record){const cards=gallery().filter(c=>matches(identity(record),c));if(cards.length>1)throw new Error('Two tiles have the same result identity. Open All media and try Resume.');return cards[0];}
  function bindingSummary(record){
    return identity(record).aliases.map(alias=>{let hash=2166136261;for(let i=0;i<alias.length;i++)hash=Math.imul(hash^alias.charCodeAt(i),16777619);
      return {kind:alias.split(':')[0],fingerprint:(hash>>>0).toString(16).padStart(8,'0')};});
  }
  function lookupDiagnostic(result,reason){
    FDV.logger.log('video_binding_unavailable',{resultId:result.id,reason,expected:bindingSummary(result),
      cards:gallery().map(c=>({node:c.node,ready:c.ready,busy:c.busy,rendering:c.rendering,bindings:bindingSummary(c),
        players:inTile('video',c.tile).map(v=>({visible:visible(v),readyState:v.readyState,width:v.videoWidth,height:v.videoHeight,sourceReady:!!playerSource(v)}))}))});
  }
  function actionTarget(card){
    if(!card)return null;
    return [card.tile,card.videoNode,...inTile('video,'+V.videoPoster,card.tile)].find(el=>{
      if(!enabled(el))return false;const rect=el.getBoundingClientRect();return rect.width>0&&rect.height>0;
    });
  }
  const unavailable=message=>Object.assign(new Error(message),{code:'RESULT_UNAVAILABLE'});
  const owns=(p,result)=>['observed-render-transition','manual-selection','manual-import'].includes(result.owner?.kind)&&result.owner.submissionToken===p.submission?.token;
  function assertOwner(p,result){
    if(!owns(p,result))
      throw unavailable('This older checkpoint does not prove which prompt generated the clip. Use Recover clips to select this prompt’s actual videos, then Resume. No new generation is needed.');
  }
  function assertSource(job,p,result,source){
    assertOwner(p,result);
    if(!C.videoURL(source))throw Object.assign(new Error('The selected source is not a video. No download was started.'),{code:'RESULT_OWNERSHIP_CONFLICT'});
    const alias='source:'+C.normalizeURL(source);
    for(const q of job.prompts)for(const other of q.results){
      if(q===p&&other===result)continue;
      // Explicit recovery can correct mislabeled legacy receipts. Their old
      // assignments cannot veto the owner's new selection of the actual clip.
      if(result.owner.kind!=='observed-render-transition'&&!owns(q,other))continue;
      if(identity(other).aliases.includes(alias)){result.rejected='source-already-owned';throw unavailable(`This video source already belongs to ${q.id}. Use Recover clips to select ${p.id}’s actual output.`);}
    }
  }
  function validateShot(job,p,result,shot){
    assertOwner(p,result);
    for(const q of job.prompts)for(const other of q.results){
      if(q===p&&other===result)continue;
      if(result.owner.kind!=='observed-render-transition'&&!owns(q,other))continue;
      if((other.receipt?.hash||other.writeIntent?.hash)===shot.hash){result.rejected='duplicate-bytes';throw unavailable(`These exact video bytes were already saved for ${q.id}. Select ${p.id}’s actual output with Recover clips; this duplicate will not be saved.`);}
    }
  }
  function stopWatching(){watch?.observer.disconnect();watch=null;}
  function startWatching(p){
    stopWatching();
    const state={token:p.submission.token,tracks:new Map(),observer:null,roots:new WeakSet()};
    // Watch the card's outer container from progress placeholder to completed
    // video. The finished flow-video-tile need not exist during generation.
    // Removal/recycling of this container still invalidates continuity.
    state.scan=(cards=generationGallery())=>{
      if(state.observer)for(const root of roots())if(!state.roots.has(root)){state.observer.observe(root,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true});state.roots.add(root);}
      for(const card of cards){
        let track=state.tracks.get(card.tile);
        const historical=p.submission.baseline.some(old=>matches(old,card));
        if(!track&&!historical){
          const prior=[...state.tracks.values()].filter(t=>!t.discarded&&matches(t.locator,card));
          if(prior.length===1&&cards.filter(c=>matches(prior[0].locator,c)).length===1){
            track=prior[0];state.tracks.delete(track.element);track.element=card.tile;track.removed=false;state.tracks.set(card.tile,track);
          }
        }
        if(!track&&card.rendering&&!historical){track={element:card.tile,videoElement:card.videoNode,locator:pendingIdentity(card),at:Date.now(),state:'rendering',removed:false};state.tracks.set(card.tile,track);
          FDV.logger.log('generation_rendering_seen',{promptId:p.id,node:card.node,videoComponent:!!card.videoNode,progress:card.progress,aliasKinds:card.aliases.map(a=>a.split(':')[0])});}
        if(!track||track.removed)continue;
        if(historical){track.removed=true;track.discarded=true;continue;}
        // A placeholder may gain its first video component. Replacing an
        // already observed video component still needs an exact alias.
        if(track.videoElement&&card.videoNode!==track.videoElement&&!matches(track.locator,card))track.removed=true;
        if(card.videoNode&&!track.removed)track.videoElement=card.videoNode;
        for(const prefix of ['data-asset-id:','data-generation-id:','editor:','thumbnail:']){
          const old=track.locator.aliases.filter(a=>a.startsWith(prefix)),now=card.aliases.filter(a=>a.startsWith(prefix));
          if(old.length&&now.length&&!old.some(a=>now.includes(a)))track.removed=true;
        }
        if(track.removed)continue;
        const observed=card.ready||track.state==='ready'?plain(card):pendingIdentity(card);
        track.locator={...observed,aliases:[...new Set([...track.locator.aliases,...observed.aliases])]};
        track.state=card.failed?'failed':card.ready?'ready':'rendering';
      }
      for(const track of state.tracks.values())if(!track.element.isConnected)track.removed=true;
      return [...state.tracks.values()].filter(t=>!t.discarded);
    };
    state.observer=new MutationObserver(records=>{
      for(const record of records){
        for(const removed of record.removedNodes)for(const track of state.tracks.values()){
          if(removed===track.element||removed.contains?.(track.element)||removed===track.videoElement||track.videoElement&&removed.contains?.(track.videoElement))track.removed=true;
          for(let node=track.element;node;node=parent(node))if(node===removed){track.removed=true;break;}
        }
        if(record.type==='attributes'&&['data-asset-id','data-generation-id'].includes(record.attributeName))for(const track of state.tracks.values()){
          if(![track.element,track.videoElement].includes(record.target))continue;
          const prefix=record.attributeName+':',known=track.locator.aliases.filter(a=>a.startsWith(prefix));
          if(known.length&&record.oldValue&&(!known.includes(prefix+record.oldValue)||record.target.getAttribute(record.attributeName)!==record.oldValue))track.removed=true;
        }
      }
      state.scan();
    });
    // Include open shadow roots: custom Flow components can change their poster
    // without replacing a light-DOM child.
    watch=state;state.scan();
    FDV.logger.log('generation_observation_started',{promptId:p.id,historicalVideos:p.submission.baseline.length});
  }
  async function mounted(result,check){
    const end=Date.now()+8000;
    while(Date.now()<end){check();const card=find(result);if(card?.tile.isConnected&&card.ready)return card;await sleep(200);}
    lookupDiagnostic(result,'initial-card-not-ready');
    throw unavailable('Flow could not find this selected video in All media. Open All media → Recover clips, choose this prompt’s remaining clips, then Resume. Existing downloads and saved files are kept.');
  }
  async function bindCapture(result,check){
    let card=await mounted(result,check),invalid=false,reason='',preview=false,logged=false;
    let anchor=plain(card);const observed=new WeakSet(),projectId=project();
    const contains=(ancestor,child)=>{for(let node=child;node;node=parent(node))if(node===ancestor)return true;return false;};
    const invalidate=value=>{invalid=true;reason=value;};
    const process=records=>{
      for(const record of records){
        for(const removed of record.removedNodes||[])if(contains(removed,card.tile)||contains(removed,card.videoNode))invalidate('selected-component-removed');
        if(record.type!=='attributes'||!record.oldValue)continue;
        let prefix=null,value=record.oldValue;
        if([card.tile,card.videoNode].includes(record.target)&&['data-asset-id','data-generation-id'].includes(record.attributeName))prefix=record.attributeName+':';
        if(record.target.matches?.(V.videoPoster)&&container(record.target)===card.tile){
          if(record.attributeName==='data-media-id')prefix='thumbnail:';
          if(record.attributeName==='src'){prefix='poster:';try{value=C.normalizeURL(new URL(value,document.baseURI).href);}catch{prefix=null;}}
        }
        const known=prefix&&anchor.aliases.filter(a=>a.startsWith(prefix));
        if(known?.length&&!known.includes(prefix+value))invalidate('selected-identity-changed');
        // Removing a permanent ID is also a break in continuity. Removing the
        // poster element for playback is allowed; erasing/changing its ID is not.
        if(known?.length&&prefix!=='poster:'&&record.target.getAttribute(record.attributeName)!==value)invalidate('selected-provider-id-changed');
      }
    };
    const observer=new MutationObserver(process);
    const observe=()=>{for(const root of roots())if(!observed.has(root)){observer.observe(root,{subtree:true,childList:true,attributes:true,attributeOldValue:true,
      attributeFilter:['src','data-media-id','data-asset-id','data-generation-id']});observed.add(root);}};
    observe();
    const current=()=>{
      check();assertProject(projectId);
      process(observer.takeRecords());
      const cards=gallery(),exact=cards.filter(c=>matches(identity(result),c));
      if(exact.length>1)throw unavailable('Two video cards share this clip’s recorded identity. Open All media and Recover clips.');
      if(exact.length===1){
        card=exact[0];anchor={...plain(card),aliases:[...new Set([...anchor.aliases,...card.aliases])]};invalid=false;reason='';observe();return card;
      }
      const live=cards.find(c=>c.tile===card.tile&&c.videoNode===card.videoNode);
      // This narrow bridge is only for our hover's thumbnail -> player change.
      // It expires on removal/recycling and never reconnects by node or count.
      if(preview&&!invalid&&live&&card.tile.isConnected&&card.videoNode.isConnected){
        for(const prefix of ['data-asset-id:','data-generation-id:','editor:','thumbnail:','poster:','source:']){
          const old=anchor.aliases.filter(a=>a.startsWith(prefix)),now=live.aliases.filter(a=>a.startsWith(prefix));
          if(old.length&&now.length&&!old.some(a=>now.includes(a))){invalidate('preview-identity-conflict');break;}
        }
        if(!invalid&&!live.failed&&!live.rendering&&!live.aliases.some(a=>a.startsWith('poster:'))&&inTile('video',live.tile).length===1){
          if(!logged){logged=true;FDV.logger.log('selected_preview_handoff',{resultId:result.id,node:live.node});}observe();return live;
        }
      }
      return null;
    };
    return {current,preview:()=>{preview=true;},close:()=>observer.disconnect(),
      require:async()=>{const end=Date.now()+8000;while(Date.now()<end){check();const live=current();if(live)return live;await sleep(150);}
        lookupDiagnostic(result,reason||'preview-card-not-found');throw unavailable('The selected video changed while opening its preview. Return to All media and Resume; if needed, use Recover clips. Its generation is kept.');},
      diagnose:context=>lookupDiagnostic(result,reason||context||'no-decoded-source-in-selected-card')};
  }
  async function ownedSource(source,check){
    const response=await fetch(source,{credentials:'include',signal:AbortSignal.timeout(120000)});
    if(!response.ok)throw new Error('Video source returned '+response.status);
    const blob=await response.blob();check();const shot=await FDV.files.inspect(blob);check();return shot;
  }
  async function inspectTileSource(job,p,result,save,check,binding){
    await stable(()=>actionTarget(binding.current()),'HOVER');binding.preview();
    const end=Date.now()+8000;let previous='',at=Date.now();
    while(Date.now()<end){
      check();const card=binding.current();if(!card){previous='';at=Date.now();await sleep(150);continue;}
      // Scope sources to the recorded tile, never other gallery previews. Flow
      // can expose the full MP4 on hover without navigating/remounting the grid.
      const urls=[...new Set(inTile('video',card.tile).map(playerSource).filter(Boolean))];
      const source=urls.length===1?urls[0]:'';
      if(source!==previous){previous=source;at=Date.now();}
      if(source&&Date.now()-at>=500){
        assertSource(job,p,result,source);
        if(!source.startsWith('blob:')){result.sourceUrl=source;await save();}
        try{const shot=await ownedSource(source,check);FDV.logger.log('tile_source_verified',{promptId:p.id,bytes:shot.bytes});return {shot};}
        catch(error){if(error.code==='PAUSED')throw error;FDV.logger.log('tile_fetch_unavailable',{error:error.message});return source.startsWith('blob:')?null:source;}
      }
      await sleep(150);
    }binding.diagnose();return null;
  }
  // ponytail: same backdrop check as image FlowDeck 0.4.6.
  const covered=el=>{if(typeof document.elementFromPoint!=='function')return false;const q=el.getBoundingClientRect(),top=document.elementFromPoint(q.x+q.width/2,q.y+q.height/2);return !!top&&top!==el&&!(el.contains&&el.contains(top))&&!(top.contains&&top.contains(el));};
  async function stable(factory,action='TRUSTED_CLICK',timeout=10000,purpose=action){
    return FDV.panel.withHidden(async()=>{
      await FDV.reference.prepareInput();let signature='',since=Date.now(),scrolled=false;const end=Date.now()+timeout;
      while(Date.now()<end){
        const el=factory();
        if(enabled(el)){
          if(!scrolled){el.scrollIntoView({block:'center'});scrolled=true;await sleep(200);continue;}
          const r=el.getBoundingClientRect(),s=JSON.stringify([r.x,r.y,r.width,r.height,label(el)]);
          if(s!==signature){signature=s;since=Date.now();}
          else if(r.width>0&&r.height>0&&Date.now()-since>=350){
            if(covered(el)){const e=new Error('A Flow popup is covering the '+purpose+' control. Close it in the Flow tab, then click Resume.');e.code='CONTROL_UNAVAILABLE';throw e;}
            await FDV.bus.send(action,{x:r.x+r.width/2,y:r.y+r.height/2});return;
          }
        }else {signature='';since=Date.now();}
        await sleep(100);
      }
      const menu=query('[role="menuitem"],[role="menu"] button,[role="dialog"] button').filter(visible).map(label).slice(0,30);
      FDV.logger.log('control_unavailable',{action,purpose,menu});
      const error=new Error('Flow’s '+purpose+' control did not become ready. The generated videos are kept.');error.code='CONTROL_UNAVAILABLE';throw error;
    });
  }
  async function baseline(){
    const until=Date.now()+12000;let signature='',at=Date.now();
    while(Date.now()<until){const cards=generationGallery(),s=JSON.stringify(cards.map(c=>[c.aliases,c.busy]));
      if(s!==signature){signature=s;at=Date.now();}
      if(cards.every(c=>c.aliases.length&&!c.busy)&&Date.now()-at>1500)return cards.map(plain);
      await sleep(250);
    }throw new Error('Wait for existing Flow generations to settle before starting this batch.');
  }
  async function resumeBatch(p,repo,save,check){
    assertProject(p.submission.projectId);
    let changed=false;
    for(const r of p.results){
      check();if(r.receipt||r.writeIntent||r.ticket||r.cacheKey&&await repo.get(r.cacheKey))continue;
      assertOwner(p,r);const card=find(r);if(!card)continue;
      const aliases=[...new Set([...r.locator.aliases,...card.aliases])];
      if(aliases.length!==r.locator.aliases.length){r.locator={...plain(card),aliases};changed=true;}
    }
    // A matching count or the sole remaining gallery card cannot establish
    // ownership after remount. Missing exact bindings require explicit recovery.
    if(changed)await save();return changed;
  }
  async function resumeOne(p,result,repo,save,check){
    check();assertProject(p.submission.projectId);return !!find(result);
  }
  async function awaitBatch(p,timeout,save,check,emit){
    if(p.submission.ownershipVersion!==1)throw unavailable('This interrupted run used the older result tracker. Use Recover clips to select only this prompt’s generated videos, then Resume. The paid submission is kept.');
    const end=Date.now()+timeout;let signature='',at=Date.now(),lastPending='',diagnostic='',idleSince=Date.now(),progressSnapshot=false;
    while(Date.now()<end){
      check();assertProject(p.submission.projectId);
      const cards=generationGallery();
      const active=watch?.token===p.submission.token?watch:null;
      const tracks=active?active.scan(cards):[];
      const pending=active?tracks.map(t=>({...t.locator,at:t.at,state:t.removed?'unavailable':t.state})):(p.submission.pending||[]).map(t=>{
        if(t.state==='failed')return t;
        const found=cards.filter(c=>matches(t,c));
        return found.length===1?{...t,...plain(found[0]),aliases:[...new Set([...t.aliases,...found[0].aliases])],state:found[0].failed?'failed':found[0].ready?'ready':'rendering'}:{...t,state:'unavailable'};
      });
      const serialized=JSON.stringify(pending);let changed=serialized!==lastPending;
      if(changed){p.submission.pending=pending;lastPending=serialized;}
      const owned=pending.filter(t=>t.state==='ready'&&t.aliases.length).map(t=>({trace:t,card:cards.find(c=>c.ready&&matches(t,c))})).filter(x=>x.card);
      if(owned.some((x,i)=>owned.some((y,j)=>i!==j&&matches(x.card,y.card))))throw unavailable('Two rendering traces now point to the same clip. Use Recover clips to select this prompt’s actual outputs.');
      for(const {card,trace} of owned){
        const existing=p.results.find(r=>matches(identity(r),card));
        if(existing){const aliases=[...new Set([...existing.locator.aliases,...card.aliases])];if(aliases.length!==existing.locator.aliases.length){existing.locator={...plain(card),aliases};changed=true;}}
        else {p.results.push({id:crypto.randomUUID(),locator:{...plain(card),aliases:[...new Set([...trace.aliases,...card.aliases])]},receipt:null,
          owner:{kind:'observed-render-transition',submissionToken:p.submission.token,pendingAt:trace.at,completedAt:Date.now()}});changed=true;}
      }
      p.observed=pending.length;p.providerFailures=pending.filter(t=>t.state==='failed').length;
      if(changed){await save();FDV.logger.log('results_checkpointed',{promptId:p.id,count:p.results.length,rendering:pending.filter(t=>t.state==='rendering').length,ownership:'render-transition'});}
      const missingHistory=p.submission.baseline.filter(old=>!cards.some(c=>matches(old,c))).length;
      const unclaimed=cards.filter(c=>c.ready&&!p.results.some(r=>matches(identity(r),c))&&!p.submission.baseline.some(old=>matches(old,c))).length;
      const nextDiagnostic=JSON.stringify([missingHistory,unclaimed]);
      if(nextDiagnostic!==diagnostic&&(missingHistory||unclaimed)){FDV.logger.log('unclaimed_gallery_cards_ignored',{promptId:p.id,missingHistory,unclaimedReady:unclaimed});diagnostic=nextDiagnostic;}
      const rendering=pending.some(t=>!['ready','failed'].includes(t.state));
      if(active&&!pending.length&&!progressSnapshot&&Date.now()-p.submission.at>=10000){generationDiagnostic(p,cards,'no-observed-progress');progressSnapshot=true;}
      if(cards.some(c=>c.busy))idleSince=Date.now();
      if(pending.some(t=>t.state==='unavailable')&&Date.now()-idleSince>=15000)
        throw unavailable('A rendering card was replaced without a persistent identity. Use Recover clips to select only this prompt’s outputs. Older gallery videos have been ignored.');
      if(active&&!pending.length&&Date.now()-idleSince>=60000){
        generationDiagnostic(p,cards,'no-observed-progress-timeout');
        throw unavailable('Flow did not expose a traceable rendering card. Use Recover clips to select this prompt’s generated videos; no new generation is needed.');
      }
      const current=JSON.stringify(pending.map(t=>[t.aliases,t.state]));if(current!==signature){signature=current;at=Date.now();}
      const quiet=p.submission.hint&&pending.length>=p.submission.hint?5000:p.submission.hint?60000:15000;
      FDV.panel.progress(`${p.id}: ${p.results.length} generated videos ready${rendering?', rendering more…':''}${p.submission.hint?` · Flow setting ×${p.submission.hint}`:''}`);
      if(pending.length&&!rendering&&Date.now()-at>=quiet){
        if(p.results.length&&p.results.every(r=>cards.some(c=>c.ready&&matches(identity(r),c)))){stopWatching();return;}
        if(p.providerFailures&&!p.results.length){stopWatching();throw new Error('Flow reported generation failure. Resume will not generate again.');}
      }
      if(!active&&!pending.length&&!p.results.length)throw unavailable('This submission has no recorded generation-progress trace. Use Recover clips to select this prompt’s actual videos, then Resume. No new generation is needed.');
      await sleep(750);
    }
    stopWatching();
    throw unavailable('Flow’s completed videos could not be tied to the recorded rendering cards. Use Recover clips to select only this prompt’s outputs, then Resume. No new generation will be submitted.');
  }
  async function inspectSelected(job,p,result,save,check,binding){
    const path=location.pathname;assertProject(p.submission.projectId);
    await binding.require();
    await FDV.bus.send('SOURCE_BEGIN',{projectId:p.submission.projectId});
    await stable(()=>actionTarget(binding.current()),'DOUBLE_CLICK');
    try {
      const deadline=Date.now()+20000;let source='',since=Date.now();
      while(Date.now()<deadline){
        check();assertProject(p.submission.projectId);
        const editorId=location.pathname.match(/\/edit\/([a-f0-9-]{36})/i)?.[1];
        if(editorId){
          const expected=identity(result).aliases.filter(a=>a.startsWith('editor:'));
          if(expected.length&&!expected.includes('editor:'+editorId))throw unavailable('Flow opened a different video editor. Return to All media and use Recover clips to select this prompt’s actual output.');
          if(result.editorId!==editorId){result.editorId=editorId;result.locator.aliases=[...new Set([...result.locator.aliases,'editor:'+editorId])];await save();}
          // Query open shadow roots as well as light DOM. A fixed-position
          // player need not have offsetParent, and a loaded source can be hidden.
          const inGallery=el=>{for(let node=el;node;node=node.parentElement||node.getRootNode()?.host)if(node.matches?.(V.mediaTile))return true;return false;};
          const videos=query('video').filter(v=>!inGallery(v)&&visible(v));
          const values=[...new Set(videos.map(playerSource).filter(Boolean))];
          // Background preloads are not proof of the selected editor's source.
          const candidates=values.length===1?values:[];
          const next=candidates[0]||'';
          if(next!==source){source=next;since=Date.now();}
          if(source&&Date.now()-since>=750){
            assertSource(job,p,result,source);
            if(!source.startsWith('blob:')){result.sourceUrl=source;await save();}
            // Retrieve bytes while the selected player and its authorization are
            // still alive. Returning a URL first used to force every video
            // through a disk-backed page File, even when fetch would succeed.
            try{return {shot:await ownedSource(source,check)};}
            catch(error){if(error.code==='PAUSED')throw error;FDV.logger.log('player_fetch_unavailable',{error:error.message});return source.startsWith('blob:')?null:source;}
          }
        }
        await sleep(250);
      }
      FDV.logger.log('player_source_unavailable',{editorId:result.editorId,videoElements:query('video').length});return null;
    } finally {
      if(location.pathname!==path&&project()===p.submission.projectId){history.back();const end=Date.now()+10000;while(location.pathname!==path&&Date.now()<end)await sleep(150);if(location.pathname!==path)throw new Error('Return to All media and Resume.');}
    }
  }
  async function readTicket(p,result,save,check,waitMs=240000){
    const token=result.ticket,deadline=Date.now()+waitMs;let lastState;
    while(Date.now()<deadline){
      check();assertProject(p.submission.projectId);
      const state=await FDV.bus.send('DOWNLOAD_STATUS',{token,projectId:p.submission.projectId});
      lastState=state;
      if(state.done){
        FDV.logger.log('browser_download_ready',{promptId:p.id,resultId:result.id,downloadId:state.id,bytes:state.bytes,association:state.association,attribution:state.attribution});
        if(result.downloadComplete?.ticket===token&&(result.downloadComplete.id!==state.id||result.downloadComplete.bytes!==state.bytes))
          throw Object.assign(new Error('The completed download no longer matches its saved ID and size.'),{code:'DOWNLOAD_CONFLICT'});
        // Persist completion BEFORE reading bytes: no later transport/decode
        // failure may turn this download into a new native export.
        if(result.downloadComplete?.ticket!==token){result.downloadComplete={ticket:token,id:state.id,bytes:state.bytes};await save();}
        const aliases=[...new Set([...(result.sourceAliases||[]),...(state.sourceUrls||[]).filter(C.mediaURL).map(url=>'source:'+C.normalizeURL(url))])];
        if(aliases.length!==(result.sourceAliases||[]).length){result.sourceAliases=aliases;const card=find(result);if(card?.ready)result.locator={...plain(card),aliases:[...new Set([...result.locator.aliases,...card.aliases,...aliases])]};await save();}
        const chunks=[];let offset=0,bytes=null,id=null;
        try{
          do{
            check();const part=await FDV.bus.send('DOWNLOAD_BYTES',{token,projectId:p.submission.projectId,offset});
            if(!part.done||part.id!==state.id||part.bytes!==state.bytes||part.offset!==offset||!Number.isInteger(part.bytes)||part.bytes<32||part.bytes>C.MAX_BYTES||
              bytes!==null&&(part.bytes!==bytes||part.id!==id)||!Number.isInteger(part.next)||part.next<=offset||part.next>part.bytes)
              throw Object.assign(new Error('The browser download changed during byte transfer.'),{code:'DOWNLOAD_CONFLICT'});
            const chunk=Uint8Array.from(atob(part.data),ch=>ch.charCodeAt(0));
            if(chunk.length!==part.next-offset)throw Object.assign(new Error('Incomplete download byte transfer. Resume retries this same file.'),{code:'FILE_READ_FAILED'});
            chunks.push(chunk);offset=part.next;bytes=part.bytes;id=part.id;
            FDV.panel.progress(`Reading completed video · ${Math.round(offset/1024)} / ${Math.round(bytes/1024)} KB`);
          }while(offset<bytes);
          check();const shot=await FDV.files.inspect(new Blob(chunks,{type:'video/mp4'}));
          FDV.logger.log('download_bytes_verified',{promptId:p.id,resultId:result.id,downloadId:id,bytes:shot.bytes});return shot;
        }finally{await FDV.bus.send('DOWNLOAD_FORGET',{token,projectId:p.submission.projectId}).catch(()=>{});}
      }
      FDV.panel.progress(state.phase==='downloading'?`Downloading video · ${Math.round((state.bytes||0)/1024)} KB`:state.phase==='finalizing-file'?'Edge is finishing the video file…':'Waiting for Flow’s video export…');
      await sleep(1000);
    }
    const error=new Error('Flow did not complete its browser download. Check Edge’s Downloads or any Save As dialog, then Resume.');
    error.code=result.downloadKind==='native'&&!result.downloadComplete&&lastState?.phase==='waiting-for-browser'&&Date.now()-(result.ticketAt||0)>=240000?'EXPORT_NOT_STARTED':'DOWNLOAD_PENDING';
    throw error;
  }
  async function nativeExport(p,result,save,check,binding){
    assertProject(p.submission.projectId);
    const contexts=()=>query('[role="menu"],[role="dialog"]').filter(visible);
    if(contexts().length){
      await FDV.bus.send('DISMISS_MENUS',{projectId:p.submission.projectId});await sleep(300);
      if(contexts().length)throw new Error('Close the open Flow menu or dialog, then Resume.');
    }
    await binding.require();await stable(()=>actionTarget(binding.current()),'HOVER');binding.preview();
    const more=()=>{const card=binding.current();return card&&inTile('button,[role="button"]',card.tile).find(el=>visible(el)&&/^(more|more options|more_horiz|more_vert|options)$/i.test(label(el)));};
    if(more())await stable(more);else await stable(()=>actionTarget(binding.current()),'CONTEXT');
    const menuDeadline=Date.now()+5000;while(!contexts().length&&Date.now()<menuDeadline){check();await sleep(100);}
    const opened=contexts();if(opened.length!==1)throw new Error('The selected video did not open one identifiable download menu. No download was started.');
    const menu=opened[0];
    const actions=(root,predicate)=>{
      const items=query('[role="menuitem"]',root).filter(el=>enabled(el)&&predicate(el));
      return items.length?items:query('button,[role="button"]',root).filter(el=>enabled(el)&&predicate(el));
    };
    const download=()=>{
      if(!menu.isConnected||!visible(menu))return null;
      const found=actions(menu,downloadLabel);
      if(found.length>1)throw new Error('More than one Flow Download action is visible. Close extra menus and Resume.');return found[0];
    };
    result.ticket=crypto.randomUUID();result.ticketAt=Date.now();result.downloadKind='native';result.exportClicked=false;await save();
    await FDV.bus.send('SOURCE_BEGIN',{projectId:p.submission.projectId});
    await FDV.bus.send('DOWNLOAD_BEGIN',{token:result.ticket,...downloadContext(p,result)});
    try{await stable(download,'TRUSTED_CLICK',10000,'Download');}
    catch(error){if(error.code==='CONTROL_UNAVAILABLE'){result.ticket=null;result.ticketAt=null;result.downloadKind=null;await save();}throw error;}
    const deadline=Date.now()+240000;let clicked=false,loggedAt=0;
    while(Date.now()<deadline){
      check();assertProject(p.submission.projectId);
      const state=await FDV.bus.send('DOWNLOAD_STATUS',{token:result.ticket,projectId:p.submission.projectId});
      if(state.done||state.phase==='downloading')return readTicket(p,result,save,check,Math.max(1000,deadline-Date.now()));
      if(!clicked){
        const originals=()=>{
          const found=contexts().flatMap(root=>actions(root,el=>V.originalDownloadLabel.test(V.originalMenuLabel(el))));
          return [...new Set(found)];
        };
        if(originals().length>1)throw new Error('More than one Original size action is visible. Close extra menus and Resume.');
        if(originals().length===1){
          result.exportClicked=true;await save();
          await stable(()=>originals()[0],'TRUSTED_CLICK',10000,'Original size');clicked=true;FDV.logger.log('original_export_clicked',{promptId:p.id});
        }
      }
      if(Date.now()-loggedAt>15000){FDV.logger.log('export_wait',{originalClicked:clicked,remainingMs:deadline-Date.now()});loggedAt=Date.now();}
      FDV.panel.progress(clicked?'Flow is preparing the original video…':'Waiting for Flow’s download options…');
      await sleep(750);
    }
    throw Object.assign(new Error('Flow’s Original size action did not start a download. Check Flow and Edge for a message; the generated clip is kept.'),{code:'EXPORT_NOT_STARTED'});
  }
  const terminalDownload=error=>['DOWNLOAD_FAILED','EXPORT_NOT_STARTED'].includes(error.code);
  async function retireDownload(p,result,save,error){
    // Only a definite interruption/rejection or an expired native action with
    // no browser download allows a new attempt. Unknown errors retain state.
    if(result.downloadComplete?.ticket===result.ticket)throw Object.assign(new Error('This video download was already completed. Its checkpoint is kept; Resume retries reading it or use Import MP4s.'),{code:'FILE_READ_FAILED'});
    FDV.logger.log('download_attempt_retired',{promptId:p.id,resultId:result.id,code:error.code,error:error.message});
    result.downloadHistory=[...(result.downloadHistory||[]),{ticket:result.ticket,at:result.ticketAt,kind:result.downloadKind,code:error.code}];
    result.ticket=null;result.ticketAt=null;result.downloadKind=null;result.downloadComplete=null;result.exportClicked=false;await save();
  }
  async function downloadSource(p,result,save,check,source){
    // Reuse an uncertain ticket. A NEW ticket is allowed only after the worker
    // positively reports failure. Retry network interruptions twice, then pause.
    for(let attempt=0;;attempt++){
      check();
      result.ticket=crypto.randomUUID();result.ticketAt=Date.now();result.downloadKind='url';result.downloadComplete=null;await save();
      try{
        await FDV.bus.send('DOWNLOAD_BEGIN',{token:result.ticket,...downloadContext(p,result),url:source});
        return await readTicket(p,result,save,check);
      }catch(error){
        if(error.code!=='DOWNLOAD_FAILED'||attempt>=2)throw error;
        await retireDownload(p,result,save,error);
        FDV.logger.log('source_download_retry',{promptId:p.id,resultId:result.id,attempt:attempt+1});
        FDV.panel.progress('Retrying the selected video download…');await sleep((attempt+1)*1500);
      }
    }
  }
  async function capture(job,p,result,save,check){
    assertOwner(p,result);
    let binding;const selected=async()=>binding||(binding=await bindCapture(result,check));
    try {
    if(result.ticketAt&&result.downloadKind&&(!result.ticket||result.downloadKind==='native'&&!result.downloadComplete)){
      const restored=await FDV.bus.send('DOWNLOAD_RECOVER',{...downloadContext(p,result),at:result.ticketAt,kind:result.downloadKind,includeSourceFallback:result.downloadKind==='native'});
      FDV.logger.log('download_recovery_checked',{promptId:p.id,restored:!!restored.ticket,diagnostic:restored.diagnostic});
      if(restored.ticket){result.ticket=restored.ticket.token;result.ticketAt=restored.ticket.at;result.downloadKind=restored.ticket.kind;await save();FDV.logger.log('completed_download_restored',{promptId:p.id});}
    }
    if(result.ticket){
      const remaining=Math.max(10000,240000-(Date.now()-(result.ticketAt||0)));
      try{return await readTicket(p,result,save,check,remaining);}catch(e){if(!terminalDownload(e))throw e;await retireDownload(p,result,save,e);}
    }
    let source=result.sourceUrl;
    if(!source&&!find(result))await resumeOne(p,result,FDV.db,save,check);
    if(!source){source=await inspectTileSource(job,p,result,save,check,await selected());if(source?.shot)return source.shot;}
    if(!source)try{source=await inspectSelected(job,p,result,save,check,await selected());if(source?.shot)return source.shot;}catch(e){if(['PAUSED','RESULT_UNAVAILABLE','RESULT_OWNERSHIP_CONFLICT'].includes(e.code))throw e;FDV.logger.log('source_route_unavailable',{error:e.message});}
    if(source){
      assertSource(job,p,result,source);
      // URL acquisition errors always return to Resume with their checkpoint;
      // the blob-only fallback below cannot swallow a URL checkpoint failure.
      if(!source.startsWith('blob:'))return await downloadSource(p,result,save,check,source);
      try {
        // Blob URLs may expire after leaving the editor. Failed/streaming blobs
        // fall back to the original native export, never to a recorded preview.
        const response=await fetch(source);return await FDV.files.inspect(await response.blob());
      }catch(e){
        if(result.ticket||['PAUSED','USER_ACTION','DOWNLOAD_PENDING','DOWNLOAD_TRANSPORT','FILE_READ_FAILED','DOWNLOAD_CONFLICT'].includes(e.code))throw e;
        FDV.logger.log('source_download_failed',{error:e.message,diagnostic:e.diagnostic});result.sourceUrl=null;await save();
      }
    }
    return await nativeExport(p,result,save,check,await selected());
    } catch(error){if(error.code==='CONTROL_UNAVAILABLE')binding?.diagnose('selected-control-not-ready');throw error;}
    finally {binding?.close();}
  }
  return {epoch:pageId,project,assertProject,gallery,plain,find,query,baseline,resumeBatch,resumeOne,awaitBatch,capture,validateShot,owns,
    prepare:(p,rights)=>FDV.panel.withHidden(()=>FDV.reference.prepare(p,rights)),
    generate:p=>{startWatching(p);return FDV.panel.withHidden(()=>FDV.reference.generate());},
    release:()=>{stopWatching();return FDV.bus.send('RELEASE').catch(()=>{});}};
})();
// Compatibility shim for the isolated, copied reference setup probe only.
FDV.video={snapshot:()=>({count:FDV.flow.gallery().length})};
