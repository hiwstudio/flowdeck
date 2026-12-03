globalThis.FD = globalThis.FD || {};

// The actuator — the ONLY contact with Flow's UI. (rev 2026-09-11: reference images, N captures)
// Contract: selfCheck · submitPrompt · awaitResult · captureImage
FD.actuator = (() => {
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
  let imageCountHint = null; // optional reading of Flow's current control, never JSON

  // Live 2026-11-24: Flow opened a "What's new" dialog with a full-page backdrop on project
  // load. Trusted clicks are coordinates, so every click hit the backdrop and the picker
  // never opened ("actuator broken"). Detect what sits on top of a target instead of guessing.
  function coverOf(el) {
    if (!el || typeof document.elementFromPoint !== 'function') return null;
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    // A disabled button has pointer-events:none, so the hit is its own wrapper (an ancestor).
    // A popup backdrop is a separate overlay layer and never contains the target.
    if (!top || top === el || (el.contains && el.contains(top)) || (top.contains && top.contains(el))) return null;
    const dlg = document.querySelector('[role="dialog"]');
    const name = dlg && (dlg.getAttribute('aria-label') || (dlg.innerText || '').trim().split('\n')[0]);
    return name ? `Flow's "${name}" popup` : 'a Flow popup or overlay';
  }
  const coveredError = (el, what) => {
    const c = coverOf(el);
    return c && new Error(`${c} is covering ${what}. Close it in the Flow tab, then click Resume.`);
  };
  // The prompt-box spark switch routes prompts to Flow Agent chat instead of generating.
  function agentOn() {
    const b = document.querySelector('button[aria-label="Flow Agent"]');
    if (!b) return false;
    return b.getAttribute('aria-pressed') === 'true' || !/spark_off/.test(b.textContent || '');
  }

  function selfCheck() {
    const missing = REQUIRED.filter(k => !FD.selectors.find(k));
    const problems = [];
    const gen = FD.selectors.find('generateButton');
    const covered = gen && coveredError(gen, 'the prompt box');
    if (covered) problems.push(covered.message);
    if (agentOn()) problems.push('Flow Agent (the spark switch in the prompt box) is on. Turn it off so prompts generate images, then click Resume.');
    return { ok: missing.length === 0 && problems.length === 0, missing, problems };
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
    const r = await FD.bus.send(type, payload);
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
    FD.logger.log('trusted_input_ready', { detail: { freshAttachment: true, viewport: previous } });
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
    return FD.selectors.find('generateButton', scopeOf(input));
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
  const R = () => FD.selectors.refs;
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

  async function clickEl(el) {
    await prepareInput();
    el.scrollIntoView({ block: 'center' });
    await sleep(150);
    const covered = coveredError(el, 'the button FLOWDECK needs to click');
    if (covered) throw covered;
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

  async function openPicker() {
    if (pickerOpen()) return;
    const add = document.querySelector(R().addIngredients);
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
      FD.bus.send(FD.types.Msg.NOTIFY, {
        title: 'FLOWDECK — waiting for you',
        body: 'Flow asks "Rights to use this image" for the reference upload. Answer it in the Flow tab.'
      });
      FD.logger.log('rights_dialog_wait');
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
      FD.logger.log('references_uploaded', { detail: missing.map(baseName) });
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
        FD.logger.log('native_character_lookup_failed', { detail: { name, waitedMs: CHARACTER_LOOKUP_MS, visibleAssets: options().map(o => (o.textContent || '').trim().slice(0, 120)) } });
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
      FD.logger.log('native_character_attached', { detail: name });
    }
    if (pickerOpen()) {
      const close = buttonLabelled(R().pickerCloseLabel);
      if (close) { await clickEl(close); await sleep(400); }
    }
    if (ingredientCount() !== paths.length + characters.length) {
      throw new Error(`attached ${ingredientCount()} of ${paths.length + characters.length} image/Character ingredients`);
    }
  }

  function currentCountHint(input) {
    const controls = [...scopeOf(input).querySelectorAll('button[aria-label="Settings trigger"]')]
      .filter(el => el.getClientRects().length > 0);
    if (controls.length !== 1) return null;
    const matches = (controls[0].textContent || '').matchAll(/(?:^|[\s·•])(?:x|×)\s*([1-4])(?=$|[\s·•])/gi);
    const counts = [...new Set(Array.from(matches, m => Number(m[1])))];
    return counts.length === 1 ? counts[0] : null;
  }

  async function submitPrompt({ text, references = [], characters = [], agreeUploadRights = false, flowProjectId = null }) {
    // Image jobs run in the currently open Flow project. A legacy
    // flowProjectId is metadata only, not a restriction on generation.
    if (location.pathname.includes('/character')) throw new Error('Finish saving the Character and return to All media before running scene prompts.');
    await prepareInput();
    if (references.length || characters.length || document.querySelector(FD.selectors.refs.ingredient)) {
      await attachReferences(references, agreeUploadRights, characters);
    }

    const input = FD.selectors.find('promptInput');
    if (!input) throw new Error('missing promptInput');

    // Wait for Flow to finish any prior generation (tile count stops changing) before
    // starting this one — otherwise the previous prompt's still-settling tiles look
    // "new" to this prompt and get mis-paired. Also lets uploaded references land in the grid.
    await FD.detector.awaitSettled();

    input.scrollIntoView({ block: 'center' });
    await prepareInput();
    input.focus();                   // CDP types into the focused element
    await trusted('TRUSTED_TYPE', { text });
    await sleep(500);                // let the app register text + enable the arrow

    // TRUSTED_TYPE starts with Ctrl+A, Delete — never let that strip the references silently.
    if ((references.length || characters.length) && ingredientCount() !== references.length + characters.length) {
      throw new Error(`typing the prompt left ${ingredientCount()} of ${references.length + characters.length} ingredients attached`);
    }
    if (characters.length && document.querySelectorAll(R().characterIngredient).length !== characters.length) {
      throw new Error('Native Character ingredients were lost while typing. Generation paused.');
    }

    // FIRE ONCE. A genuine non-submission times out in awaitResult and the
    // orchestrator retries — an in-call re-fire caused duplicate generations.
    const dbg = {
      input: input.tagName + '[ce=' + input.isContentEditable + '] txt="' + inputText(input).slice(0, 30) + '"',
      references: references.length,
      characters,
      buttons: [...scopeOf(input).querySelectorAll('button')].map(describeBtn)
    };
    const btn = await waitFor(() => {
      const candidate = findSubmit(input);
      return isEnabled(candidate) && candidate;
    }, 10000, 'the enabled Start generation button (Clear prompt is never a submit control)');
    if (isEnabled(btn)) {
      await prepareInput();
      imageCountHint = currentCountHint(input);
      FD.logger.log('image_settings_policy', { detail: { policy: 'use-current-flow-settings', uiCountHint: imageCountHint, jsonSettings: 'metadata-only' } });
      const covered = coveredError(btn, 'the Start generation button');
      if (covered) throw covered;
      // Snapshot after typing/attachment rerenders, immediately before Generate.
      snap = FD.detector.snapshot();
      const r = btn.getBoundingClientRect();
      dbg.action = 'click "' + (btn.textContent || '').trim().slice(0, 16) + '" @' +
        Math.round(r.x + r.width / 2) + ',' + Math.round(r.y + r.height / 2);
      await trusted('TRUSTED_CLICK', { x: r.x + r.width / 2, y: r.y + r.height / 2 });
    } else throw new Error('Start generation became unavailable before the click. Resume when Flow is ready.');

    // Confirm the submit registered: box cleared OR tile count grew.
    await sleep(900);
    dbg.clearedBox = !inputText(input).includes(text.slice(0, 24));
    dbg.tilesGrew = FD.detector.snapshot().count > snap.count;
    dbg.submitted = dbg.clearedBox || dbg.tilesGrew;
    FD.logger.log('actuator_debug', { detail: dbg });
  }

  function awaitResult({ timeoutMs }) {
    return FD.detector.awaitNewTiles(snap, timeoutMs, imageCountHint);
  }

  const originalUrl = u => /^https?:/.test(u) ? u.replace(/=s\d+(?:-[a-z0-9-]+)?$/i, '=s0') : u;
  const extOf = type => /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /jpe?g/.test(type) ? 'jpg' : 'png';

  // Strategy A: fetch the tile's URL from content context (page cookies apply,
  // blob: URLs are fetchable here). Verified 2026-09-11: the tile URL on
  // flow-content.google returns the same 896x1200 JPEG as Flow's own download.
  async function captureImage(handle) {
    const img = handle.tagName === 'IMG' ? handle : handle.querySelector('img');
    if (!img) throw new Error('capture: no <img> in handle');
    // Live 2026-11-24: grid tiles are resized previews (flow.google.com/asb/…=s512-rw for
    // portrait → 286x512 webp; =s1600-rw for landscape). "=s0" is the original JPEG
    // (768x1376 / 1376x768), the same URL Flow's own image viewer uses.
    const url = originalUrl(img.currentSrc || img.src);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('capture fetch failed: ' + resp.status);
    const blob = await resp.blob();
    // blob stays in this context: folder saves write it directly; it is never sent over the bus.
    const base = { blob, bytesLength: blob.size, ext: extOf(blob.type), naturalW: img.naturalWidth, naturalH: img.naturalHeight };
    // Direct path: an http(s) URL is downloaded by the worker itself (the browser's
    // cookie jar applies). Avoids piping a multi-MB base64 data: URL through the
    // message bus + downloads API — Edge rejects that with "Unable to download".
    // (The fetch above is only for the real file type.)
    if (/^https?:/.test(url)) return { directUrl: url, dataUrl: null, ...base };
    // blob: URL lives only in this content context → inline it.
    const dataUrl = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error);
      fr.readAsDataURL(blob);
    });
    return { directUrl: null, dataUrl, ...base };
  }

  return { selfCheck, submitPrompt, awaitResult, captureImage };
})();
