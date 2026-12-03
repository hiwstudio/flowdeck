globalThis.FD = globalThis.FD || {};

// Completion detection — based ONLY on observable image facts, never on ARIA/CSS
// busy signals (those were unverifiable guesses about Flow's DOM and, when wrong,
// blocked EVERY prompt into permanent timeout → retry → duplicate generations).
//
// Save every NEW rendered image from the current submission. Flow's current
// variation setting is only a timing hint: a different shape or fewer variations
// still produce usable results. The pre-submit snapshot scopes detection; source,
// dimensions and the mounted batch must hold steady before capture begins.
FD.detector = (() => {
  const STABILITY_MS = 1200;   // sources + both dimensions must hold this long
  const MIN_GEN_MS = 1500;     // ignore anything "done" instantly after submit (stale tile)
  const SETTLE_MS = 1500;      // tile COUNT must hold this long to call Flow idle
  const UNKNOWN_BATCH_MS = 5000;  // allow staggered variations when no UI count is readable
  const PARTIAL_BATCH_MS = 12000; // bounded wait for fewer results than the UI hint
  const POLL_MS = 250;
  const MIN_DIM = 200;         // excludes icons/avatars/UI chrome
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const imgOf = t => (t.tagName === 'IMG' ? t : t.querySelector('img'));
  const srcOf = t => { const i = imgOf(t); return i ? (i.currentSrc || i.src || '') : ''; };
  const rootEl = () => FD.selectors.find('resultsContainer') || document.body;
  const tilesNow = () => FD.selectors.resultTiles(rootEl());

  // Fully rendered: image decoded (complete), real bytes present, big enough to be a
  // generation. A 30%-rendered / preview tile fails complete or is still growing.
  const ready = t => {
    const i = imgOf(t);
    return !!i && i.complete && i.naturalWidth >= MIN_DIM && i.naturalHeight >= MIN_DIM;
  };
  const isNew = (t, snap) => {
    const s = srcOf(t);
    return !!s && !snap.els.has(t) && !snap.srcs.has(s);
  };
  // A new mounted image can precede its source or decoded dimensions. Include it
  // in the observed batch so a ready first variation cannot outrun the second.
  // Decoded, nonzero undersized images are outside the capture size gate. Exclude
  // them from pending work and the quiet window so small UI icons cannot stall it.
  const isCandidate = (t, snap) => {
    if (snap.els.has(t) || snap.srcs.has(srcOf(t))) return false;
    const i = imgOf(t);
    if (i?.complete && i.naturalWidth > 0 && i.naturalHeight > 0
        && (i.naturalWidth < MIN_DIM || i.naturalHeight < MIN_DIM)) return false;
    return true;
  };
  const batchSignature = tiles => JSON.stringify(tiles.map(t => {
    const i = imgOf(t);
    return [srcOf(t), i?.naturalWidth || 0, i?.naturalHeight || 0, !!i?.complete];
  }));
  const uniqueSources = tiles => {
    const seen = new Set();
    return tiles.filter(t => { const source = srcOf(t); if (seen.has(source)) return false; seen.add(source); return true; });
  };

  function snapshot() {
    const tiles = tilesNow();
    // Reference/picker images are excluded from result candidates, but their
    // sources still belong in the baseline if Flow later mounts them in its grid.
    const existing = [...new Set([...tiles, ...document.querySelectorAll('img')])];
    return { els: new WeakSet(existing), srcs: new Set(existing.map(srcOf).filter(Boolean)), count: tiles.length };
  }

  // Idle = the tile COUNT has stopped changing for SETTLE_MS, i.e. the previous
  // generation has finished spawning its variations. DOM-agnostic; no busy signal.
  async function awaitSettled(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    let prev = -1, stableSince = Date.now();
    while (Date.now() < deadline) {
      const n = tilesNow().length;
      if (n === prev) { if (Date.now() - stableSince >= SETTLE_MS) return true; }
      else { prev = n; stableSince = Date.now(); }
      await sleep(POLL_MS);
    }
    return false; // proceed anyway; a genuinely stuck UI surfaces later as a timeout
  }

  // Terminal states from alert/live regions — ONLY keyword-matched text classifies.
  // A bare role="alert" is NOT an error (Flow keeps a benign page-description live
  // region; treating it as an error failed every prompt).
  function checkTerminal() {
    for (const el of document.querySelectorAll('[role="alert"], [aria-live="assertive"]')) {
      const t = (el.textContent || '').trim().toLowerCase();
      if (!t) continue;
      if (FD.selectors.terminalText.quota.some(s => t.includes(s))) return { status: 'quota', detail: t.slice(0, 200) };
      if (FD.selectors.terminalText.rejection.some(s => t.includes(s))) return { status: 'rejected', detail: t.slice(0, 200) };
      if (FD.selectors.terminalText.genError.some(s => t.includes(s))) return { status: 'error', detail: t.slice(0, 200) };
    }
    return null;
  }

  // `count` is an optional reading of Flow's current x1-x4 control, never a job
  // requirement or output cap. Return the whole observed new batch newest-first.
  async function awaitNewTiles(snap, timeoutMs, count = null) {
    const deadline = Date.now() + timeoutMs;   // this IS the watchdog (spec §8)
    const startedAt = Date.now();
    const hint = Number.isInteger(count) && count >= 1 && count <= 4 ? count : null;
    let sig = '', stableSince = 0;
    while (Date.now() < deadline) {
      const term = checkTerminal();
      if (term) return term;
      const now = Date.now();
      const batch = tilesNow().filter(t => isCandidate(t, snap));
      const fresh = uniqueSources(batch.filter(t => isNew(t, snap) && ready(t)));
      const pending = batch.some(t => !ready(t));
      const s = batchSignature(batch);
      if (s !== sig) {
        sig = s;
        stableSince = now; // every mounted source/size/load change restarts the quiet window
      }
      const quietMs = hint === null ? UNKNOWN_BATCH_MS
        : fresh.length >= hint ? SETTLE_MS : PARTIAL_BATCH_MS;
      if (fresh.length && !pending && now - stableSince >= Math.max(STABILITY_MS, quietMs)
          && now - startedAt >= MIN_GEN_MS) {
        return { status: 'done', handles: fresh };
      }
      await sleep(POLL_MS);
    }

    // Deadline hit. If complete new tiles DO exist, generation happened — the stability
    // window just never latched. Salvage the newest rather than forcing a regenerating
    // retry (that produced the 8-image duplicates). Only a genuinely empty result (submit
    // never triggered) returns timeout → legitimate retry.
    const all = tilesNow();
    const newComplete = uniqueSources(all.filter(t => isNew(t, snap) && ready(t)));
    // Conclusive census: every large <img> on the page + any big background-image
    // divs, so ONE export reveals exactly how Flow renders a generated image
    // (host, size, complete flag) — no more guessing at selectors.
    const census = all
      .filter(i => (i.naturalWidth || 0) >= 100 || (i.clientWidth || 0) >= 100)
      .slice(0, 12)
      .map(i => ({
        src: (i.currentSrc || i.src || '').slice(0, 90),
        nat: (i.naturalWidth || 0) + 'x' + (i.naturalHeight || 0),
        box: Math.round(i.clientWidth) + 'x' + Math.round(i.clientHeight),
        complete: i.complete,
        isNew: isNew(i, snap)
      }));
    const bgDivs = [...document.querySelectorAll('div,span,a')]
      .filter(e => { const b = getComputedStyle(e).backgroundImage; return b && b !== 'none' && b.includes('url(') && e.clientWidth >= 150; })
      .slice(0, 6)
      .map(e => ({ bg: getComputedStyle(e).backgroundImage.slice(0, 90), box: Math.round(e.clientWidth) + 'x' + Math.round(e.clientHeight) }));
    FD.logger.log('detector_debug', {
      detail: {
        tilesAtSnapshot: snap.count,
        imgsAtTimeout: all.length,
        newComplete: newComplete.length,
        newPending: all.filter(t => isCandidate(t, snap) && !ready(t)).length,
        uiCountHint: hint,
        salvaged: newComplete.length > 0,
        imgCensus: census,       // ← the generated image should be here; check src/host + isNew
        bgImageDivs: bgDivs      // ← if empty above but images ARE visible, they live here
      }
    });
    if (newComplete.length) return { status: 'done', handles: newComplete, salvaged: true };
    return { status: 'timeout' };
  }

  return { snapshot, awaitSettled, awaitNewTiles, checkTerminal };
})();
