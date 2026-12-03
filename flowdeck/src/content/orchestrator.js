globalThis.FD = globalThis.FD || {};

// Job loop + legal-transitions enforcement + watchdog + ETA. One file (spec §3).
// Every transition writes to disk BEFORE proceeding — disk is always ≥ reality.
FD.orchestrator = (() => {
  const { JobStatus: J, PromptStatus: P, ErrorType: E, Msg } = FD.types;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const DOWNLOAD_TIMEOUT_MS = 60000;

  let job = null;
  let records = [];            // ordered by seq; includes archived
  let loopRunning = false;
  let changingJob = false;
  let stopping = null;         // null | 'pause' | 'stop'
  let runStartTs = 0;
  let durations = [];          // last 10 committed prompt durations → ETA
  let completedThisSession = 0;
  const pendingDownloads = new Map(); // requestId → settle fn; isolates fresh runs
  let changed = () => {};

  async function changeJob(fn) {
    if (changingJob) return { ok: false, errors: ['Wait for the current job action to finish.'] };
    changingJob = true;
    try { changed(); return await fn(); }
    finally { changingJob = false; changed(); }
  }

  const active = () => records.filter(r => !r.archived);
  const retiredVideoJob = () => job?.project?.mediaType === 'video' || active().some(r => !!r.video);
  const nextPending = () => active().find(r => r.status === P.PENDING);

  function resolveReferencePaths(prompt) {
    const paths = [...(prompt.references || [])];
    for (const refId of prompt.referencesFrom || []) {
      const source = active().find(r => r.referenceOutputId === refId);
      if (!source || source.status !== P.COMPLETED || !source.referencePath) {
        throw new Error(`reference "${refId}" is not ready; its earlier seed prompt must complete first`);
      }
      paths.push(source.referencePath);
    }
    const names = paths.map(p => p.split(/[\\/]/).pop().toLowerCase());
    if (new Set(names).size !== names.length) throw new Error('attached references have duplicate file names');
    return paths;
  }

  function recount() {
    const a = active();
    job.counts = {
      total: a.length,
      completed: a.filter(r => r.status === P.COMPLETED).length,
      failed: a.filter(r => r.status === P.FAILED).length,
      remaining: a.filter(r => [P.PENDING, P.IN_PROGRESS, P.QUOTA_BLOCKED].includes(r.status)).length
    };
  }

  const saveJob = () => (job ? FD.store.set(job) : Promise.resolve());

  // Write-ahead: IndexedDB first, then memory, then job meta.
  async function setPrompt(rec, status, extra = {}) {
    const next = { ...rec, status, ...extra };
    await FD.db.putPrompt(next);
    Object.assign(rec, next);
    recount();
    await saveJob();
    changed();
  }

  function accumulate() {
    job.activeRunMs += Date.now() - runStartTs;
    runStartTs = Date.now();
  }

  async function sha256(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // ── reconcile on mount (spec §9): in_progress is ambiguous → pending; never auto-run
  async function init() {
    job = await FD.store.get();
    records = (await FD.db.allPrompts()).sort((a, b) => a.seq - b.seq);
    if (job) {
      for (const r of records.filter(r => r.status === P.IN_PROGRESS)) {
        await setPrompt(r, P.PENDING);
      }
      if (job.status === J.RUNNING) job.status = J.PAUSED; // engine died mid-run
      recount();
      await saveJob();
      FD.logger.log('session_start');
    }
    changed();
  }

  // ── load / reconciling reload (spec §4)
  async function loadJson(json, opts = {}) {
    const v = FD.schema.validate(json);
    if (!v.ok) return v;
    if (loopRunning) return { ok: false, errors: ['Pause or stop the run before loading a JSON'] };

    const cfg = { ...FD.schema.DEFAULTS, ...(json.project.defaults || {}) };
    const project = {
      name: json.project.name,
      flowProjectId: json.project.flowProjectId || null,
      outputFolder: json.project.outputFolder.replace(/\/+$/, ''),
      aspectRatio: json.project.aspectRatio || null, // metadata only, never applied (locked decision)
      outputsPerPrompt: json.project.outputsPerPrompt || 1, // metadata; save the actual observed batch
      agreeUploadRights: json.project.agreeUploadRights === true, // the job author's own yes to Flow's upload terms
      saveRoot: json.project.saveRoot || null // folder picked once on Resume; prompts with saveDir write inside it
    };

    if (job && !retiredVideoJob() && job.project.name === project.name) {
      const { updated, stats } = FD.schema.reconcile(json, records, { resetAll: (job.project.flowProjectId || null) !== project.flowProjectId });
      for (const r of updated) await FD.db.putPrompt(r);
      records = updated.sort((a, b) => a.seq - b.seq);
      if (job.reviewGate) {
        const gatePrompt = records.find(r => r.id === job.reviewGate.promptId);
        if (!gatePrompt || gatePrompt.status !== P.COMPLETED || !gatePrompt.referencePath) job.reviewGate = null;
      }
      job.project = project;
      job.config = cfg;
      recount();
      job.status = job.counts.remaining ? J.PAUSED : J.DONE;
      await saveJob();
      FD.logger.log('reload_reconciled', { detail: stats });
      changed();
      return { ok: true, reconciled: stats };
    }

    if (job && !opts.replace) {
      return { ok: false, needsConfirm: true, currentName: job.project.name };
    }

    // fresh job (or explicit replace)
    await FD.db.clearPrompts();
    records = json.prompts.map((pr, i) => FD.schema.freshRecord(pr, i));
    for (const r of records) await FD.db.putPrompt(r);
    job = {
      jobId: crypto.randomUUID(),
      project, config: cfg,
      status: J.IDLE, counts: {},
      startedAt: null, updatedAt: null,
      activeRunMs: 0, lastImageHashes: [], quotaInfo: null, reviewGate: null
    };
    durations = [];
    recount();
    await saveJob();
    FD.logger.log('job_loaded', { detail: { name: project.name, prompts: records.length } });
    changed();
    return { ok: true };
  }

  // ── controls
  async function resume() {
    if (loopRunning || !job || !job.counts.remaining) return { ok: false, errors: ['Nothing to run'] };
    if (retiredVideoJob()) return { ok: false, errors: ['FlowDeck is back to image-only. Load your image-job JSON to replace the previous video job.'] };
    const sc = FD.actuator.selfCheck();
    FD.logger.log('actuator_selfcheck', { detail: sc });
    if (!sc.ok) {
      const errors = [...(sc.problems || [])];
      if (sc.missing.length) errors.push('Actuator self-check failed — missing: ' + sc.missing.join(', ') + '. Fix selectors.js.');
      return { ok: false, errors };
    }
    // Checked before generating anything: a save that can't land would waste the credits.
    if (job.project.saveRoot && !(await FD.folder.granted(job.project.saveRoot))) {
      return { ok: false, errors: [`FLOWDECK needs write access to the "${job.project.saveRoot}" folder — click Resume and pick it.`] };
    }
    for (const r of active().filter(r => r.status === P.QUOTA_BLOCKED)) {
      await setPrompt(r, P.PENDING); // quota_blocked → pending (spec §5)
    }
    if (job.reviewGate) {
      const gate = job.reviewGate;
      job.reviewGate = null; // clicking Resume acknowledges the visible reference-review gate
      await saveJob();
      FD.logger.log('reference_review_approved', { promptId: gate.promptId, detail: gate.referenceOutputId });
    }
    job.status = J.RUNNING;
    if (!job.startedAt) job.startedAt = Date.now();
    job.quotaInfo = null;
    stopping = null;
    runStartTs = Date.now();
    completedThisSession = 0;
    await saveJob();
    FD.logger.log('resume');
    changed();
    runLoop();
    return { ok: true };
  }

  // ponytail: pause/stop take effect after the current prompt settles (up to timeoutMs);
  // hard mid-prompt abort would need an abort flag threaded into the detector poll.
  function pause() { if (loopRunning) stopping = 'pause'; changed(); }
  function stop() { if (loopRunning) stopping = 'stop'; changed(); }

  async function reset() {
    if (loopRunning || job?.status === J.RUNNING || pendingDownloads.size) {
      return { ok: false, errors: ['Pause or stop and wait for the current prompt to finish before Reset.'] };
    }
    const previousJob = job;
    // Remove hot metadata before clearing IDB; a page reload cannot resume stale
    // work during reset. Restore it if the prompts/folder transaction fails.
    await FD.store.clear();
    try { await FD.db.resetJob(); }
    catch (error) {
      if (previousJob) await FD.store.set(previousJob);
      throw error;
    }
    job = null;
    records = [];
    stopping = null;
    runStartTs = 0;
    durations = [];
    completedThisSession = 0;
    FD.logger.log('job_reset', { detail: { name: previousJob?.project.name || null } });
    return { ok: true };
  }

  async function retryFailed() {
    if (loopRunning) return { ok: false, errors: ['Pause or stop before retrying failed prompts.'] };
    // transient + duplicate_suspect re-queue; content_rejection stays parked until
    // the prompt text changes via reconciling reload (which resets it).
    const targets = active().filter(r =>
      r.status === P.FAILED && (r.errorType === E.TRANSIENT || r.errorType === E.DUPLICATE_SUSPECT));
    for (const r of targets) {
      await setPrompt(r, P.PENDING, { errorType: null, errorDetail: null, attempts: 0 });
      FD.logger.log('retry', { promptId: r.id, detail: 'manual retry-failed' });
    }
    if (job && job.status === J.DONE && targets.length) { job.status = J.PAUSED; await saveJob(); }
    changed();
    return targets.length;
  }

  // ── save round-trip: SAVE_IMAGE → worker → DOWNLOAD_DONE (the only commit signal)
  // A late browser acknowledgment from a timed-out old run must not commit the
  // same prompt ID after Reset. Each save therefore has a fresh request ID.
  function saveImage(promptId, source, path) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingDownloads.delete(requestId);
        resolve({ ok: false, detail: 'download confirmation timeout' });
      }, DOWNLOAD_TIMEOUT_MS);
      pendingDownloads.set(requestId, (result) => {
        clearTimeout(timer);
        pendingDownloads.delete(requestId);
        resolve(result);
      });
      FD.bus.send(Msg.SAVE_IMAGE, { promptId, requestId, dataUrl: source.dataUrl, directUrl: source.directUrl, path });
    });
  }
  FD.bus.on(Msg.DOWNLOAD_DONE, (msg) => {
    const f = pendingDownloads.get(msg.requestId);
    if (f) f({ ok: true, path: msg.path, absolutePath: msg.absolutePath || null });
  });
  FD.bus.on(Msg.DOWNLOAD_FAILED, (msg) => {
    const f = pendingDownloads.get(msg.requestId);
    if (f) f({ ok: false, detail: msg.detail });
  });

  // ── the run loop (spec §8): serial, one prompt at a time
  async function runLoop() {
    loopRunning = true;
    try {
      while (!stopping) {
        const p = nextPending();
        if (!p) {
          accumulate();
          job.status = J.DONE;
          await saveJob();
          FD.bus.send(Msg.NOTIFY, { title: 'FLOWDECK — job complete', body: `${job.counts.completed}/${job.counts.total} prompts saved, ${job.counts.failed} failed.` });
          FD.logger.log('session_end', { detail: { completedThisSession } });
          break;
        }

        let referencePaths;
        try {
          referencePaths = resolveReferencePaths(p);
        } catch (err) {
          await setPrompt(p, P.PENDING, { errorDetail: String(err.message || err) });
          accumulate();
          job.status = J.PAUSED;
          await saveJob();
          FD.bus.send(Msg.NOTIFY, { title: 'FLOWDECK — reference not ready', body: String(err.message || err) });
          FD.logger.log('reference_blocked', { promptId: p.id, detail: String(err.message || err) });
          changed();
          break;
        }

        await setPrompt(p, P.IN_PROGRESS, { startedAt: Date.now(), errorType: null, errorDetail: null }); // write-ahead
        FD.logger.log('prompt_start', { promptId: p.id, attempt: p.attempts });
        const t0 = Date.now();

        let r;
        try {
          await FD.actuator.submitPrompt({
            text: p.prompt,
            references: referencePaths,
            characters: p.characters || [],
            agreeUploadRights: job.project.agreeUploadRights,
            flowProjectId: job.project.flowProjectId || null
          });
          r = await FD.actuator.awaitResult({ timeoutMs: job.config.timeoutMs });
        } catch (err) {
          // selfCheck-class failure mid-run → hard stop (spec §8). Reference upload/attach
          // failures land here too: stopping beats spending credits on prompts without references.
          await setPrompt(p, P.PENDING, { errorType: E.ACTUATOR_BROKEN, errorDetail: String(err.message || err) });
          accumulate();
          job.status = J.PAUSED;
          await saveJob();
          FD.bus.send(Msg.NOTIFY, { title: 'FLOWDECK — actuator broken', body: String(err.message || err) });
          FD.logger.log('prompt_failed', { promptId: p.id, detail: 'actuator_broken: ' + String(err.message || err) });
          break;
        }

        if (r.status === 'done') {
          let transientDetail = null;
          try {
            transientDetail = await commit(p, r.handles, t0);
          } catch (err) {
            transientDetail = 'capture failed: ' + String(err.message || err);
          }
          if (transientDetail !== null) {
            if (await transientRetry(p, transientDetail)) continue;
          } else if (p.reviewAfter && records.find(x => x.id === p.id)?.status === P.COMPLETED) {
            job.reviewGate = { promptId: p.id, referenceOutputId: p.referenceOutputId };
            await saveJob();
            stopping = 'pause';
            FD.bus.send(Msg.NOTIFY, {
              title: 'FLOWDECK — review the seed image',
              body: `Inspect the saved ${p.referenceOutputId} image in Flow. Edit/reload the job if it needs changes; click Resume to approve it and continue.`
            });
            FD.logger.log('reference_review_pause', { promptId: p.id, detail: p.referenceOutputId });
          }
        } else if (r.status === 'rejected') {
          // never auto-retried
          await setPrompt(p, P.FAILED, { errorType: E.CONTENT_REJECTION, errorDetail: r.detail || 'content rejected by Flow', finishedAt: Date.now() });
          FD.logger.log('prompt_failed', { promptId: p.id, detail: 'content_rejection' });
        } else if (r.status === 'quota') {
          await setPrompt(p, P.QUOTA_BLOCKED);
          accumulate();
          job.status = J.QUOTA_PAUSED;
          job.quotaInfo = { promptId: p.id, at: Date.now() };
          await saveJob();
          FD.bus.send(Msg.NOTIFY, { title: 'FLOWDECK — quota wall', body: `Paused at ${p.id} (${completedThisSession} done this session). Resume when credits refresh.` });
          FD.logger.log('quota_pause', { promptId: p.id, detail: { completedThisSession } });
          changed();
          break;
        } else { // timeout | error
          if (await transientRetry(p, r.detail || r.status)) continue;
        }

        if (stopping) break;
        await sleep(job.config.interPromptDelayMs);
      }
    } finally {
      try {
        if (job && job.status === J.RUNNING) { // exited via pause/stop
          accumulate();
          job.status = J.PAUSED;
          const ip = active().find(r => r.status === P.IN_PROGRESS);
          if (ip) await setPrompt(ip, P.PENDING);
          await saveJob();
          FD.logger.log(stopping === 'stop' ? 'stop' : 'pause');
        }
      } finally {
        // Keep Reset blocked until the last checkpoint has settled.
        loopRunning = false;
        stopping = null;
        changed();
      }
    }
  }

  // Folder save when the job picked a root and the prompt names a folder; else Downloads.
  async function saveOne(p, img, i, numbered) {
    if (job.project.saveRoot && p.saveDir) {
      // ponytail: next-free numbering, so a retry after a partial save adds numbers instead of overwriting
      try { return { ok: true, path: await FD.folder.save(p.saveDir, p.saveName, img.ext, img.blob) }; }
      catch (e) { return { ok: false, detail: 'folder save: ' + String(e.message || e) }; }
    }
    const name = numbered ? `${p.filename}-${String(i + 1).padStart(2, '0')}` : p.filename;
    return saveImage(p.id, img, `${job.project.outputFolder}/${name}.${img.ext}`);
  }

  // returns null on success/terminal-fail handled inside; string detail = transient failure
  async function commit(p, handles, t0) {
    const shots = [];
    for (const h of handles) {
      const img = await FD.actuator.captureImage(h);
      // Hash the bytes (blob path) or the source URL (direct path — a distinct Flow
      // generation always has a distinct URL).
      shots.push({ img, hash: await sha256(img.dataUrl || img.directUrl) });
    }
    const previous = job.lastImageHashes || (job.lastImageHash ? [job.lastImageHash] : []);
    if (shots.some(s => previous.includes(s.hash))) {
      // duplicate tripwire: files-shifted-by-one becomes loud, not silent (spec §6)
      await setPrompt(p, P.FAILED, { errorType: E.DUPLICATE_SUSPECT, errorDetail: 'captured image identical to the previous prompt\'s', finishedAt: Date.now() });
      FD.logger.log('prompt_failed', { promptId: p.id, detail: 'duplicate_suspect' });
      return null;
    }
    // Downloads: one output keeps the plain scene filename; several get -01, -02 … in Flow's tile order.
    const numbered = shots.length > 1;
    const paths = [], absolutePaths = [];
    for (const [i, s] of shots.entries()) {
      const saved = await saveOne(p, s.img, i, numbered);
      if (!saved.ok) return 'save failed: ' + saved.detail;
      paths.push(saved.path);
      absolutePaths.push(saved.absolutePath || null);
    }
    if (p.referenceOutputId && !absolutePaths[0]) {
      return 'reference output needs a saved image with an absolute Downloads path; omit saveRoot/saveDir for its seed prompt';
    }
    job.lastImageHashes = shots.map(s => s.hash);
    await setPrompt(p, P.COMPLETED, {
      imagePath: paths.length > 1 ? paths : paths[0],
      referencePath: p.referenceOutputId ? absolutePaths[0] : null,
      finishedAt: Date.now(), errorType: null, errorDetail: null
    });
    durations.push(Date.now() - t0);
    if (durations.length > 10) durations.shift();
    completedThisSession++;
    FD.logger.log('prompt_committed', { promptId: p.id, detail: { images: paths.length } });
    return null;
  }

  // auto-retry once (config.retries), after interPromptDelayMs × 3; then failed(transient)
  async function transientRetry(p, detail) {
    if (p.attempts < job.config.retries) {
      await setPrompt(p, P.PENDING, { attempts: p.attempts + 1 });
      FD.logger.log('retry', { promptId: p.id, attempt: p.attempts, detail: String(detail) });
      await sleep(job.config.interPromptDelayMs * 3);
      return true;
    }
    await setPrompt(p, P.FAILED, { errorType: E.TRANSIENT, errorDetail: String(detail), finishedAt: Date.now() });
    FD.logger.log('prompt_failed', { promptId: p.id, detail: String(detail) });
    return false;
  }

  // ── ETA: rolling avg of last 10 committed × remaining, from active time only (spec §8)
  function eta() {
    if (!job || job.status !== J.RUNNING || !job.counts.remaining) return null;
    let per = null;
    if (durations.length) per = durations.reduce((a, b) => a + b, 0) / durations.length;
    else if (job.counts.completed) per = (job.activeRunMs + (Date.now() - runStartTs)) / job.counts.completed;
    if (!per) return null;
    return per * job.counts.remaining;
  }

  function snapshot() {
    return { job, prompts: active(), eta: eta(), running: loopRunning, changingJob };
  }

  return {
    init: () => changeJob(init),
    loadJson: (json, opts) => changeJob(() => loadJson(json, opts)),
    resume: () => changeJob(resume),
    reset: () => changeJob(reset),
    retryFailed: () => changeJob(retryFailed),
    pause, stop, snapshot,
    onChange(cb) { changed = cb; },
    exportJson: () => FD.logger.exportJson(job, active()),
    exportCsv: () => FD.logger.exportCsv()
  };
})();
