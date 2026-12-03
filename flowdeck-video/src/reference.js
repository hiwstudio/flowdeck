globalThis.FDV = globalThis.FDV || {};

// Reference upload and trusted prompt entry adapted from the working FlowDeck actuator.
FDV.reference = (() => {
  // resultsContainer is NOT required: the detector snapshot-diffs against
  // document.body when no container matches (confirmed on live Flow 2026-07:
  // the media-grid page has no <main>/[data-results]). Only the two elements
  // we must actively touch are hard requirements.
  const REQUIRED = ['promptInput', 'generateButton'];
  const UPLOAD_TIMEOUT_MS = 180000;
  const RIGHTS_WAIT_MS = 30 * 60000; // unattended: how long a person has to answer Flow's rights dialog
  const CHARACTER_LOOKUP_MS = 15000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let snap = null; // pre-submit tile snapshot, internal to the actuator
  let imageCountHint = null; // optional timing hint from Flow, never from the JSON

  function selfCheck() {
    const missing = REQUIRED.filter(k => !FDV.selectors.find(k));
    return { ok: missing.length === 0, missing };
  }

  const inputText = el => (el.isContentEditable ? el.textContent : el.value) || '';

  // ⚠ Verified live 2026-07-07: Flow's editor (contenteditable div[role=textbox])
  // updates its internal state ONLY from isTrusted input. Synthetic events, the
  // React native-setter trick, execCommand('insertText'), and .click() are all
  // ignored — the DOM text changes but the app's state doesn't, so the submit
  // arrow stays aria-disabled (or submits stale state). All typing and clicking
  // therefore goes through the worker's chrome.debugger (CDP) channel, which
  // produces real trusted input. The worker must respond {ok:true}.
  async function trusted(type, payload = {}) {
    const r = await FDV.bus.send(type, payload);
    if (!r || !r.ok) throw new Error(type + ' failed: ' + ((r && r.error) || 'no response from worker'));
    return r;
  }

  async function prepareInput() {
    const ready = await trusted('TRUSTED_PREPARE');
    if (!ready.attachedFresh) return;
    // Cold attach shows Edge/Chrome's debugging infobar. Let the viewport stay
    // unchanged for 400ms before measuring any target, rather than clicking with
    // coordinates from the pre-attach layout. Re-attach follows the same path.
    const end = Date.now() + 3000;
    let previous = null, stable = 0;
    while (stable < 4) {
      await sleep(100);
      const size = `${globalThis.innerWidth}x${globalThis.innerHeight}`;
      stable = size === previous ? stable + 1 : 0;
      previous = size;
      if (Date.now() > end) throw new Error('browser viewport did not settle after debugger startup; generation paused');
    }
    FDV.logger.log('trusted_input_ready', { detail: { freshAttachment: true, viewport: previous } });
  }

  // Live Flow disables the submit via aria-disabled, NOT the disabled property.
  const isEnabled = b => b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && b.offsetParent !== null;

  const scopeOf = input => {
    for (let parent = input.parentElement; parent; parent = parent.parentElement) {
      if (parent.querySelector('button[aria-label="Start generation"]')) return parent;
    }
    return input.closest('form') || document;
  };

  // Match explicit generation controls only. The editor's nearest ancestors can
  // contain only Clear prompt; icon-position/last-button heuristics erased prompts.
  function findSubmit(input) {
    const btns = [...scopeOf(input).querySelectorAll('button')].filter(b => b.getClientRects().length > 0);
    if (!btns.length) return null;
    const explicit = btns.find(b => b.getAttribute('aria-label') === 'Start generation');
    if (explicit) return explicit;
    const arrow = btns.find(b => (b.textContent || '').trim().includes('arrow_forward'));
    if (arrow) return arrow;
    return FDV.selectors.find('generateButton', scopeOf(input));
  }

  const describeBtn = b => ({
    txt: (b.textContent || '').trim().slice(0, 16),
    aria: b.getAttribute('aria-label'),
    ariaDisabled: b.getAttribute('aria-disabled'),
    disabled: b.disabled,
    visible: b.offsetParent !== null
  });

  // ── reference images (verified live on flow.google.com 2026-09-11)
  // "+" opens the asset picker; its rows are button[role=option] labelled with the uploaded
  // file's name, and rows already attached disappear from it. Compact layout: clicking a row
  // attaches it and closes the picker. Wide layout: the click only previews, "Add to prompt"
  // attaches. Submitting clears the attached references, so this runs before every prompt.
  const R = () => FDV.selectors.refs;
  const visible = el => !!el && el.getClientRects().length > 0;
  const label = el => ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '')).toLowerCase();
  const buttonWith = text => [...document.querySelectorAll('button')].find(b => visible(b) && label(b).includes(text));
  const buttonLabelled = aria => [...document.querySelectorAll('button')].find(b => visible(b) && b.getAttribute('aria-label') === aria);
  const baseName = p => p.split(/[\\/]/).pop();
  const options = () => [...document.querySelectorAll(R().assetOption)].filter(visible);
  // Exact name, not substring: "mo.jpg" must not match the "style-vivid-mo.jpg" row (live 2026-11-24).
  // A row is <span>file name</span><span>Image</span>; long names may end in an ellipsis.
  const optionName = o => { const s = [...(o.querySelectorAll ? o.querySelectorAll('span') : [])].find(e => !e.children.length && (e.textContent || '').trim()); return ((s ? s.textContent : o.textContent) || '').trim(); };
  const nameMatches = (shown, name) => shown === name || (/…$/.test(shown) && shown.length > 4 && name.startsWith(shown.slice(0, -1)));
  const optionNamed = name => options().find(o => nameMatches(optionName(o), name));
  const pickerOpen = () => options().length > 0 || !!buttonWith(R().uploadMediaText);
  const ingredientCount = () => document.querySelectorAll(R().ingredient).length;
  const rightsDialogUp = () => (document.body.innerText || '').toLowerCase().includes(R().rightsTitle);

  const covered=el=>{if(typeof document.elementFromPoint!=='function')return false;const q=el.getBoundingClientRect(),top=document.elementFromPoint(q.x+q.width/2,q.y+q.height/2);return !!top&&top!==el&&!(el.contains&&el.contains(top))&&!(top.contains&&top.contains(el));};
  async function clickEl(el) {
    await prepareInput();
    el.scrollIntoView({ block: 'center' });
    await sleep(150);
    if (covered(el)) throw new Error('A Flow popup is covering a button FLOWDECK VIDEO needs. Close it in the Flow tab, then click Resume.');
    const r = el.getBoundingClientRect(); // measured at click time: Flow's layout changes with the window size
    await trusted('TRUSTED_CLICK', { x: r.x + r.width / 2, y: r.y + r.height / 2 });
  }

  async function waitFor(fn, ms, what) {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) throw new Error('timed out waiting for ' + what);
      await sleep(250);
    }
  }

  async function openPicker(opener = null) {
    if (pickerOpen()) return;
    const add = opener || document.querySelector(R().addIngredients);
    if (!add) throw new Error('missing the "Add ingredients" button next to the prompt box');
    await clickEl(add);
    await waitFor(pickerOpen, 8000, 'the asset picker to open');
  }

  // Flow asks on every upload batch; Cancel discards the upload.
  async function answerRightsDialog(agree) {
    try { await waitFor(rightsDialogUp, 5000, ''); } catch { return; } // not asked this time
    if (agree) {
      await clickEl(await waitFor(() => buttonWith(R().rightsAgreeText), 5000, 'the "I agree" button'));
    } else {
      FDV.logger.log('rights_dialog_wait');
      throw new Error('Flow asks "Rights to use this image". Answer the dialog in Flow, then Resume. No generation was submitted.');
    }
    await waitFor(() => !rightsDialogUp(), agree ? 10000 : RIGHTS_WAIT_MS, 'the "Rights to use this image" dialog');
  }

  async function attachReferences(paths, agreeUploadRights, characters = []) {
    // leftovers from an interrupted attempt would ride along with this prompt
    for (let i = 0; ingredientCount() && i < 20; i++) {
      const x = buttonLabelled(R().ingredientRemoveLabel);
      if (!x) break;
      await clickEl(x);
      await sleep(400);
    }
    if (ingredientCount()) throw new Error('could not remove reference images left from the previous attempt');

    await openPicker();
    // ponytail: only rows rendered right now count as "already uploaded"; a long library may
    // re-upload a file, which is harmless because names are unique per product (same bytes).
    const missing = paths.filter(p => !optionNamed(baseName(p)));
    if (missing.length) {
      const up = buttonWith(R().uploadMediaText);
      if (!up) throw new Error('missing the "Upload media" button in the asset picker');
      await prepareInput();
      up.scrollIntoView({ block: 'center' });
      await sleep(150);
      const r = up.getBoundingClientRect();
      await trusted('TRUSTED_UPLOAD', { x: r.x + r.width / 2, y: r.y + r.height / 2, files: missing });
      FDV.logger.log('references_uploaded', { detail: missing.map(baseName) });
      await answerRightsDialog(agreeUploadRights);
      await openPicker();
      await waitFor(() => missing.every(p => optionNamed(baseName(p))) &&
        !options().some(o => (o.textContent || '').toLowerCase().includes(R().uploadingText)),
      UPLOAD_TIMEOUT_MS, 'reference uploads to finish');
    }

    for (const p of paths) {
      const name = baseName(p);
      const before = ingredientCount();
      await openPicker();
      await clickEl(await waitFor(() => optionNamed(name), 8000, name + ' in the asset picker'));
      await sleep(600);
      if (ingredientCount() === before) {
        const add = buttonWith(R().addToPromptText); // wide layout
        if (add) await clickEl(add);
      }
      await waitFor(() => ingredientCount() === before + 1, 8000, name + ' to attach');
    }
    for (const name of characters) {
      const before = document.querySelectorAll(R().characterIngredient).length;
      await openPicker();
      // Flow renders Image rows before its saved Character rows. An open picker
      // is not evidence that the Character library has finished loading.
      const matchingCharacters = () => options().filter(o => (o.textContent || '').replace(/\s+/g, '') === (name + 'Character').replace(/\s+/g, ''));
      let matches;
      try {
        matches = await waitFor(() => {
          const rows = matchingCharacters();
          return rows.length && rows;
        }, CHARACTER_LOOKUP_MS, `saved Character "${name}" in the asset picker`);
      } catch (error) {
        FDV.logger.log('native_character_lookup_failed', { detail: { name, waitedMs: CHARACTER_LOOKUP_MS, visibleAssets: options().map(o => (o.textContent || '').trim().slice(0, 120)) } });
        throw new Error(`Expected one saved Character named "${name}" in this Flow project; found 0 after waiting ${CHARACTER_LOOKUP_MS / 1000}s for the asset picker. Check the selected project and picker category/search; create/save it only if it is actually missing.`);
      }
      if (matches.length !== 1) throw new Error(`Expected one saved Character named "${name}" in this Flow project; found ${matches.length}. Create/save it first or select the correct project.`);
      await clickEl(matches[0]);
      await sleep(600);
      if (document.querySelectorAll(R().characterIngredient).length === before) {
        const add = buttonWith(R().addToPromptText);
        if (add) await clickEl(add);
      }
      await waitFor(() => document.querySelectorAll(R().characterIngredient).length === before + 1, 8000, name + ' to attach as a native Character');
      FDV.logger.log('native_character_attached', { detail: name });
    }
    if (pickerOpen()) {
      const close = buttonLabelled(R().pickerCloseLabel);
      if (close) { await clickEl(close); await sleep(400); }
    }
    if (ingredientCount() !== paths.length + characters.length) {
      throw new Error(`attached ${ingredientCount()} of ${paths.length + characters.length} image/Character ingredients`);
    }
  }

  function inspectVideoSetup(project) {
    const input=FDV.selectors.find('promptInput');
    const root=input ? scopeOf(input) : document;
    const V=FDV.selectors.video;
    const controls=V.visibleControls(root);
    const labels=controls.map(el=>V.label(el));
    const mode=project.videoMode==='frames' ? V.framesMode : V.textMode;
    const start=V.slot(root), end=V.slot(root,true);
    const compactFrames=!!start&&!!end&&V.compactFrames(root);
    const thumbs=el=>el ? [...el.querySelectorAll(V.thumbnail)].filter(img=>visible(img)&&img.naturalWidth>0) : [];
    const selected=el=>el.getAttribute('aria-selected')==='true' || el.getAttribute('aria-pressed')==='true' || el.getAttribute('data-state')==='active';
    // A closed mode selector displays its selected mode. An open menu does not
    // prove selection: reject unselected tabs/menu options and conflicting modes.
    const activeMode=controls.some(el=>mode.test(V.label(el)) && (!['tab','option','menuitem'].includes(el.getAttribute('role')) || selected(el)));
    const media=controls.some(el=>V.mediaMode.test(V.label(el)) && (!['tab','option','menuitem'].includes(el.getAttribute('role')) || selected(el))) || labels.some(l=>/^(?:frames|text) to video$/i.test(l));
    const missing=[];
    const settings=V.readSettings(controls);
    // Flow's selected length, shape and variations belong to the user. A closed
    // settings summary is optional telemetry, never a JSON matching requirement.
    if(!input) missing.push('prompt input');
    if(!FDV.selectors.find('generateButton',root)) missing.push('Start generation');
    if((!activeMode||!media)&&!(project.videoMode==='frames'&&compactFrames)) missing.push('selected Video / '+project.videoMode+' mode (unknown controls: export log)');
    if(project.videoMode==='frames'&&!start) missing.push('one labelled start-frame button');
    if(project.videoMode==='text'&&thumbs(start).length) missing.push('no start-frame image for Text mode');
    if(end && (end.querySelectorAll(V.thumbnail).length || /^image ingredient$/i.test(end.getAttribute('aria-label')||''))) missing.push('empty end-frame slot');
    // A loading start preview belongs to the semantically verified slot even
    // before decoding; exact content verification is still required to submit.
    const startImages=project.videoMode==='frames'&&start ? [...start.querySelectorAll(V.thumbnail)] : [];
    const otherIngredients=[...document.querySelectorAll(R().ingredient)].filter(img=>!startImages.includes(img));
    if(otherIngredients.length) missing.push('no image/Character ingredients outside the start-frame slot in this Frames/Text test');
    const actualProjectId=currentProjectId();
    const detail={version:FDV.version||null,ok:!missing.length,missing,mode:project.videoMode,settings,settingsPolicy:'use-current-flow-settings',modeEvidence:compactFrames?'start/end/swap controls':activeMode&&media?'explicit mode controls':'unrecognized',projectPath:location.pathname,currentProjectId:actualProjectId,expectedProjectId:project.flowProjectId||null,labels:labels.slice(0,40).map(l=>l.slice(0,120)),controls:controls.slice(0,40).map(el=>({aria:el.getAttribute('aria-label'),text:(el.textContent||'').trim().slice(0,140),role:el.getAttribute('role'),selected:el.getAttribute('aria-selected'),pressed:el.getAttribute('aria-pressed')})),startThumbnails:thumbs(start).length,endThumbnails:thumbs(end).length,videoCount:FDV.video.snapshot().count};
    FDV.logger.log('video_setup_probe',{detail});
    return detail;
  }

  const frameSource=el=>el?.currentSrc||el?.src||'';
  const hex = bytes => [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
  async function imageIdentity(source) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    let blob;
    try {
      const response=await fetch(source,{signal:controller.signal,credentials:'same-origin'});
      if(!response.ok) throw new Error('image fetch failed: '+response.status);
      blob=await response.blob();
      if(!blob.size||blob.size>32*1024*1024) throw new Error('image payload is empty or too large');
    } finally {clearTimeout(timer);}
    const bytes=hex(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
    const bitmap=await createImageBitmap(blob);
    try {
      if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>16000000) throw new Error('unsupported image dimensions');
      const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(bitmap,0,0);
      const pixels=hex(await crypto.subtle.digest('SHA-256',context.getImageData(0,0,bitmap.width,bitmap.height).data));
      return {bytes,pixels,width:bitmap.width,height:bitmap.height};
    } finally {bitmap.close();}
  }
  async function verifyFrameSource(expected,actual) {
    const image=typeof actual==='string' ? null : actual;
    actual=image ? frameSource(image) : actual;
    if(!actual) throw new Error('No decoded image in the start-frame slot; no generation.');
    if(expected.mediaId) {
      const attachedId=image ? FDV.selectors.video.mediaId(image) : FDV.selectors.video.mediaIdFromSource(actual);
      const ok=attachedId===expected.mediaId;
      FDV.logger.log('video_frame_identity',{detail:{ok,method:ok?'flow-media-id':null,selectedMediaId:expected.mediaId,attachedMediaId:attachedId}});
      if(!ok) throw new Error('Attached start frame does not match the selected Flow media ID. Export JSON; no generation.');
      return 'flow-media-id';
    }
    if(actual===expected.source) return 'exact-url';
    const selected=expected.identity||(expected.identity=await imageIdentity(expected.source));
    const attached=await imageIdentity(actual);
    const method=selected.bytes===attached.bytes ? 'exact-bytes' :
      selected.width===attached.width&&selected.height===attached.height&&selected.pixels===attached.pixels ? 'exact-pixels' : null;
    FDV.logger.log('video_frame_identity',{detail:{ok:!!method,method,selectedSize:[selected.width,selected.height],attachedSize:[attached.width,attached.height]}});
    if(!method) throw new Error('Selected asset and attached start frame have different image content. Export JSON; no generation.');
    return method;
  }
  function attachedStart() {
    const input=FDV.selectors.find('promptInput');
    const slot=input&&FDV.selectors.video.slot(scopeOf(input));
    const decoded=slot?[...slot.querySelectorAll(FDV.selectors.video.thumbnail)].filter(img=>visible(img)&&img.complete&&img.naturalWidth>0&&frameSource(img)):[];
    if(decoded.length>1)throw new Error('Ambiguous decoded images in the start-frame slot; no generation.');
    return decoded[0]||null;
  }
  function frameReadiness() {
    const input=FDV.selectors.find('promptInput'),root=input?scopeOf(input):document;
    const slot=FDV.selectors.video.slot(root);
    const images=slot?[...slot.querySelectorAll(FDV.selectors.video.thumbnail)]:[];
    return {slotFound:!!slot,slotLabel:slot?(slot.getAttribute('aria-label')||slot.textContent||'').trim().slice(0,80):null,
      images:images.map(img=>({alt:(img.getAttribute('alt')||'').slice(0,80),visible:visible(img),complete:!!img.complete,naturalWidth:img.naturalWidth||0,naturalHeight:img.naturalHeight||0,hasSource:!!frameSource(img)})),noGeneration:true};
  }

  async function attachStartFrame(path,agreeUploadRights) {
    const input=FDV.selectors.find('promptInput');
    const opener=()=>FDV.selectors.video.slot(scopeOf(input));
    if(!opener()) throw new Error('Missing labelled start-frame slot. Inspect video setup and export log; no generation.');
    // Do not silently reuse a pre-existing frame whose identity is unverified.
    // The occupied "Image ingredient" button removes its image; it does NOT
    // open the picker. Clear only the verified start slot, then reacquire the
    // newly rendered empty Start control before opening the picker.
    if(attachedStart()||/^image ingredient$/i.test((opener().getAttribute('aria-label')||'').trim())) {
      const occupied=opener();
      if(!/^image ingredient$/i.test((occupied.getAttribute('aria-label')||'').trim())) throw new Error('Unknown occupied start-frame removal control; no generation.');
      await clickEl(occupied);
      await waitFor(()=>opener()&&!/^image ingredient$/i.test((opener().getAttribute('aria-label')||'').trim())&&!attachedStart(),8000,'empty start-frame slot after removing its image');
      FDV.logger.log('video_start_frame_cleared',{detail:{verifiedSlot:true}});
    }
    await openPicker(opener());
    const name=baseName(path);
    const exact=()=>{
      const rows=options().filter(o=>{
        const aria=o.getAttribute('aria-label')||'';
        const txt=(o.textContent||'').replace(/\s+/g,' ').trim();
        return aria===name || txt===name || txt.replace(/\s+/g,'')===(name+'Image').replace(/\s+/g,'');
      });
      if(rows.length>1) throw new Error('More than one start-frame asset named '+name+'. Rename the file uniquely; no generation.');
      return rows[0];
    };
    if(!exact()) {
      const up=buttonWith(R().uploadMediaText);
      if(!up) throw new Error('Missing Upload media in start-frame picker');
      await prepareInput(); up.scrollIntoView({block:'center'}); await sleep(150);
      const box=up.getBoundingClientRect();
      await trusted('TRUSTED_UPLOAD',{x:box.x+box.width/2,y:box.y+box.height/2,files:[path]});
      await answerRightsDialog(agreeUploadRights);
      await openPicker(opener());
    }
    const row=await waitFor(exact,UPLOAD_TIMEOUT_MS,name+' as one exact Image row');
    const rowImage=row.querySelector('img');
    const expected={source:frameSource(rowImage),mediaId:FDV.selectors.video.selectedMediaId(rowImage,name)};
    if(!expected.source) throw new Error('Start-frame asset row has no image source; cannot verify its identity. Export log.');
    // Preserve the picker image while its row still exists. Flow can revoke a
    // blob URL when selection closes the picker. Decode before clicking it.
    if(!expected.mediaId) expected.identity=await imageIdentity(expected.source);
    await clickEl(row); await sleep(600);
    if(pickerOpen()) {
      const add=buttonWith(R().addToPromptText);
      if(add) {await clickEl(add);await sleep(400);}
    }
    if(pickerOpen()) {
      const close=buttonLabelled(R().pickerCloseLabel);
      if(close) {await clickEl(close);await sleep(400);}
    }
    let actual;
    try { actual=await waitFor(()=>attachedStart(),45000,'decoded image in the labelled start-frame slot'); }
    catch(error) { FDV.logger.log('video_start_frame_readiness_failed',{detail:frameReadiness()});throw error; }
    const method=await verifyFrameSource(expected,actual);
    FDV.logger.log('video_start_frame_attached',{detail:{filename:name,verified:true,method}});
    return expected;
  }

  const currentProjectId = () => location.pathname.match(/\/project\/([a-f0-9-]{36})(?:\/|$)/i)?.[1]?.toLowerCase() || null;

  async function prepare(prompt, agreeUploadRights=false) {
    if (/\/(?:edit|character)\//.test(location.pathname)) throw new Error('Open All media in your Flow project first.');
    await prepareInput();
    const probe=inspectVideoSetup({videoMode:'frames'});
    if(!probe.ok)throw new Error('Set Flow to Video / Frames: '+probe.missing.join(', '));
    const frame=await attachStartFrame(prompt.reference,agreeUploadRights);
    const input=FDV.selectors.find('promptInput');
    input.scrollIntoView({block:'center'});input.focus();
    await trusted('TRUSTED_TYPE',{text:prompt.text});
    await sleep(500);
    const normalized=value=>value.replace(/\s+/g,' ').trim();
    if(normalized(inputText(input))!==normalized(prompt.text))throw new Error('Flow did not retain the complete prompt. Nothing was generated.');
    await verifyFrameSource(frame,attachedStart());
    return inspectVideoSetup({videoMode:'frames'}).settings.outputsPerPrompt||null;
  }
  async function generate() {
    const input=FDV.selectors.find('promptInput');
    const btn=await waitFor(()=>{const b=findSubmit(input);return isEnabled(b)&&b;},10000,'Start generation');
    await clickEl(btn);
  }
  return {prepare,generate,prepareInput,currentProjectId,inspectVideoSetup};
})();
