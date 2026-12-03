globalThis.FD = globalThis.FD || {};

// Dashboard — a live view that renders purely from orchestrator state.
FD.panel = (() => {
  const { JobStatus: J, PromptStatus: P, ErrorType: E } = FD.types;
  let host = null, sh = null, wakeLock = null;
  let actionBusy = false;
  const $ = sel => sh.querySelector(sel);

  async function toggle() {
    if (host) {
      host.style.display = host.style.display === 'none' ? '' : 'none';
      return;
    }
    host = document.createElement('div');
    Object.assign(host.style, { position: 'fixed', top: '16px', right: '16px', zIndex: '2147483647' });
    sh = host.attachShadow({ mode: 'open' });
    const [html, css] = await Promise.all(
      ['panel.html', 'panel.css'].map(f =>
        fetch(chrome.runtime.getURL('src/content/panel/' + f)).then(r => r.text()))
    );
    sh.innerHTML = '<style>' + css + '</style>' + html;
    document.documentElement.appendChild(host);
    wire();
    FD.orchestrator.onChange(render);
    await FD.orchestrator.init();
    render();
    setInterval(() => { // ETA tick while running
      const s = FD.orchestrator.snapshot();
      if (s.running) render();
    }, 1000);
  }

  function showMsg(text) {
    const m = $('#msg');
    m.hidden = !text;
    m.textContent = text || '';
  }

  async function jobAction(fn) {
    if (actionBusy) return;
    actionBusy = true;
    render();
    try { await fn(); }
    catch (error) { showMsg(String(error.message || error)); }
    finally { actionBusy = false; render(); }
  }

  function wire() {
    $('#hide').onclick = () => { host.style.display = 'none'; };

    $('#file').onchange = (ev) => {
      const file = ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      return jobAction(async () => {
        let json;
        try { json = JSON.parse(await file.text()); }
        catch (e) { showMsg('Not valid JSON: ' + e.message); return; }
        let r = await FD.orchestrator.loadJson(json);
        if (r.needsConfirm && confirm(`A different job ("${r.currentName}") is on disk. Replace it?`)) {
          r = await FD.orchestrator.loadJson(json, { replace: true });
        }
        if (r.ok) showMsg(null);
        else if (r.errors) showMsg('Validation failed:\n' + r.errors.join('\n'));
      });
    };

    $('#resume').onclick = () => jobAction(async () => {
      showMsg(null);
      // Folder access must be asked for inside this click: Chrome only shows the picker on a user gesture.
      const { job } = FD.orchestrator.snapshot();
      if (job && job.project.saveRoot && !FD.orchestrator.snapshot().running) {
        try {
          await FD.folder.ensure(job.project.saveRoot);
        } catch (e) {
          showMsg(e.name === 'AbortError'
            ? `Pick the "${job.project.saveRoot}" folder so images can be saved there.`
            : String(e.message || e));
          return;
        }
      }
      const r = await FD.orchestrator.resume();
      if (r && !r.ok) showMsg(r.errors.join('\n'));
      updateWakeLock();
    });
    $('#pause').onclick = () => { FD.orchestrator.pause(); showMsg(null); };
    $('#stop').onclick = () => { FD.orchestrator.stop(); showMsg(null); };
    $('#retry').onclick = () => jobAction(async () => {
      const r = await FD.orchestrator.retryFailed();
      if (r?.errors) showMsg(r.errors.join('\n'));
    });
    $('#reset').onclick = () => jobAction(async () => {
      const { job, running } = FD.orchestrator.snapshot();
      if (running) { showMsg('Pause or stop and wait for the current prompt to finish before Reset.'); return; }
      if (!job || !confirm('Reset this image job? Queue progress and the remembered output folder will be cleared. Saved images and Flow media are kept. Load your JSON again to start a fresh run.')) return;
      const r = await FD.orchestrator.reset();
      showMsg(r.ok ? 'Reset complete. Load your JSON to start a fresh image job.' : r.errors.join('\n'));
    });
    $('#wakelock').onchange = updateWakeLock;

    $('#export-json').onclick = async () =>
      download('flowdeck-log.json', await FD.orchestrator.exportJson(), 'application/json');
    $('#export-csv').onclick = async () =>
      download('flowdeck-log.csv', await FD.orchestrator.exportCsv(), 'text/csv');
  }

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function updateWakeLock() {
    const want = $('#wakelock').checked && FD.orchestrator.snapshot().running;
    try {
      if (want && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!want && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch { /* wake lock unavailable — non-fatal */ }
  }

  function fmtEta(ms) {
    if (ms == null) return '';
    const m = Math.round(ms / 60000);
    return m < 1 ? 'ETA < 1 min' : m < 60 ? `ETA ~ ${m} min` : `ETA ~ ${Math.floor(m / 60)}h ${m % 60}m`;
  }

  function render() {
    $('#version').textContent = 'FLOWDECK ' + FD.version;
    const { job, prompts, eta, running, changingJob } = FD.orchestrator.snapshot();
    const blocked = actionBusy || changingJob;
    $('#file').disabled = blocked || running;
    $('#load-btn').setAttribute('aria-disabled', String(blocked || running));

    if (!job) {
      $('#proj').textContent = 'FLOWDECK';
      $('#pill').textContent = 'no job';
      $('#pill').className = 'pill idle';
      $('#rows').innerHTML = '<tr><td colspan="4" class="empty">Load a JSON to begin.</td></tr>';
      ['resume', 'pause', 'stop', 'retry', 'reset'].forEach(id => { $('#' + id).disabled = true; });
      ['m-total', 'm-completed', 'm-generating', 'm-failed', 'm-remaining'].forEach(id => { $('#' + id).textContent = '0'; });
      $('#fill').style.width = '0';
      $('#eta').textContent = '';
      $('#retry').textContent = 'Retry failed (0)';
      $('#export-json').disabled = blocked;
      $('#export-csv').disabled = blocked;
      $('#quota-banner').hidden = true;
      $('#review-banner').hidden = true;
      updateWakeLock();
      return;
    }

    $('#proj').textContent = job.project.name;
    $('#pill').textContent = job.status.replace('_', ' ');
    $('#pill').className = 'pill ' + job.status;

    const generating = prompts.filter(r => r.status === P.IN_PROGRESS).length;
    $('#m-total').textContent = job.counts.total;
    $('#m-completed').textContent = job.counts.completed;
    $('#m-generating').textContent = generating;
    $('#m-failed').textContent = job.counts.failed;
    $('#m-remaining').textContent = job.counts.remaining;
    $('#fill').style.width = job.counts.total ? (100 * job.counts.completed / job.counts.total) + '%' : '0';
    $('#eta').textContent = running ? fmtEta(eta) : '';

    const qb = $('#quota-banner');
    if (job.status === J.QUOTA_PAUSED && job.quotaInfo) {
      qb.hidden = false;
      qb.textContent = `Paused on quota at ${job.quotaInfo.promptId} · ${new Date(job.quotaInfo.at).toLocaleTimeString()} · Resume when credits refresh.`;
    } else qb.hidden = true;

    const rb = $('#review-banner');
    if (job.reviewGate) {
      rb.hidden = false;
      rb.textContent = `Image ready: ${job.reviewGate.referenceOutputId}. Inspect it in Flow before continuing. Edit and reload the JSON to revise it, or click Resume to approve and continue.`;
    } else rb.hidden = true;

    const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    $('#rows').innerHTML = prompts.map(r => `
      <tr>
        <td>${esc(r.id)}</td>
        <td class="prompt" title="${esc(r.prompt)}">${esc(r.prompt.slice(0, 80))}</td>
        <td><span class="st ${r.status}">${r.status.replace('_', ' ')}</span></td>
        <td class="err">${esc(r.errorDetail || '')}</td>
      </tr>`).join('');

    const retryable = prompts.filter(r =>
      r.status === P.FAILED && (r.errorType === E.TRANSIENT || r.errorType === E.DUPLICATE_SUSPECT)).length;
    $('#retry').textContent = `Retry failed (${retryable})`;
    $('#retry').disabled = blocked || running || !retryable;
    $('#resume').disabled = blocked || running || !job.counts.remaining;
    $('#pause').disabled = blocked || !running;
    $('#stop').disabled = blocked || !running;
    $('#reset').disabled = blocked || running;
    $('#export-json').disabled = blocked;
    $('#export-csv').disabled = blocked;

    updateWakeLock();
  }

  return { toggle };
})();
