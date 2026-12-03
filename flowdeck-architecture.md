# FLOWDECK — Architecture v2.0

Batch image-generation runner for Google Flow. A Chromium MV3 extension that mounts a control panel inside the Flow tab, consumes one JSON job file, drives Flow's UI prompt-by-prompt, saves each image under its scene filename, and survives crashes, restarts, and quota walls with one-click Resume.

Status: final pre-build spec. All decisions closed. Codename is a placeholder.

---

## 1. Locked decisions

| Decision | Call |
|---|---|
| Runtime | Chromium MV3 extension, panel injected into the Flow tab (Shadow DOM), mounted by toolbar click |
| Capture | Strategy A: fetch the image URL directly from content context. Strategy B (drive Flow's own download) exists as a swappable fallback behind the same contract |
| Variations | Save one per prompt: the first stable **new** tile (snapshot-diff defined, §6) |
| Projects | One active job at a time |
| Transient failures | Auto-retry once (after `interPromptDelayMs × 3`), then leave for manual retry |
| Quota | Pause the whole job and wait for the user. No auto-resume in v1 |
| Per-prompt settings | **Cut from v1.** Aspect ratio / model are set manually in Flow before the run. `overrides` are out of the schema. Reference images shipped 2026-09-11 as `prompts[].references` (§13) |
| Restart behavior | Never auto-runs after mount; reconciles state and waits for Resume click |
| Browsers | Chrome, Edge, Brave, Opera — one package, `chrome.*` namespace. Firefox out of scope |
| Output location | Subpath under browser Downloads; completed downloads expose their absolute path internally for generated-reference chaining |

---

## 2. Topology

Three contexts, one source of truth:

**Content world (inside the Flow tab)** — the engine room. Dormant content script; toolbar click mounts the panel in a Shadow DOM. Hosts the orchestrator (job loop), the dashboard UI, and the actuator (the only code that touches Flow's DOM). Everything here talks by plain function calls.

**Service worker** — stateless relay. Saves files via `chrome.downloads`, fires notifications, routes the mount trigger, runs the heartbeat alarm. Allowed to die at any time; holds nothing.

**Disk** — the truth. `chrome.storage.local` for small hot job meta and config. IndexedDB for per-prompt records and the append-only session log. State is written *ahead* of every transition, so disk is always at least as current as reality. The panel is a live view that can rebuild itself from disk at any moment.

The only cross-context wire is content ↔ worker messaging (§7). The worker never reads job state except for the heartbeat check.

---

## 3. File layout

```
flowdeck/
├─ manifest.json                  # MV3 · downloads, storage, notifications, alarms
│                                 # host_permissions + content match: https://labs.google/*
│                                 # ← CONFIRM against the real Flow URL before build
├─ src/
│  ├─ background/
│  │  └─ service-worker.js        # relay: save · notify · mount trigger · heartbeat
│  ├─ content/
│  │  ├─ mount.js                 # dormant until toolbar click → boots panel (Shadow DOM)
│  │  ├─ panel/
│  │  │  ├─ panel.html / panel.css / panel.js    # dashboard, renders from state
│  │  ├─ orchestrator.js          # loop · transitions table · watchdog · ETA (one file)
│  │  └─ actuator/
│  │     ├─ flow-actuator.js      # contract: selfCheck · submit · awaitResult · captureImage
│  │     ├─ selectors.js          # ⚠ ALL Flow DOM selectors + locale text table. Only brittle file
│  │     └─ completion-detector.js# snapshot-diff + structural terminal-state detection
│  ├─ lib/
│  │  ├─ store.js                 # storage.local wrapper (flowdeck:job)
│  │  ├─ db.js                    # IndexedDB: prompts store + logs store
│  │  ├─ schema.js                # JSON validation · dry run · reconciling reload
│  │  ├─ messaging.js             # typed content ↔ worker bus
│  │  ├─ logger.js                # append-only session events + export
│  │  └─ types.js                 # enums: states · message types · error types
│  └─ assets/icons/
```

Dependencies flow one way: panel → orchestrator → actuator → selectors; everything may use lib; the worker stands alone. Nothing reaches back up.

---

## 4. Input contract (JSON, schema v2)

```json
{
  "schemaVersion": 2,
  "project": {
    "name": "ancient-humans-ep04",
    "outputFolder": "renders/ep04",
    "aspectRatio": "16:9",
    "defaults": {
      "interPromptDelayMs": 4000,
      "retries": 1,
      "timeoutMs": 120000
    }
  },
  "prompts": [
    {
      "id": "scene_01",
      "filename": "scene_01",
      "prompt": "Wide shot of a savanna at dawn..."
    }
  ]
}
```

Notes against v1: `retries: 1` (was `maxRetries: 3` — corrected to the locked decision; with one retry there is no backoff curve, just the ×3 delay). `aspectRatio` is **project-level metadata only** — recorded in the results manifest for traceability, never applied by the actuator; the user sets it in Flow's UI before starting. `overrides`, `referenceImage`, `negativePrompt`, `model`, and `skipIfExists` are removed. Per-prompt overrides, negative prompts, and model selection remain deferred; static and generated-image references have since been added through explicit reference-upload paths.

Optional generated-image chaining is layered onto v2: `referenceOutputId` exposes a prompt's single saved image, `referencesFrom` names earlier outputs as reference ingredients, and `reviewAfter` persists a pause for human inspection before dependent prompts can run. A seed used as a dynamic reference must use the Chrome Downloads save route so the worker can return its absolute path; File System Access API folder saves do not provide a path usable by `<input type=file>`.

**Validation (dry run, before anything starts):** schemaVersion match; `id` and `filename` unique; no empty prompts; `filename` sanitized to safe path characters; `outputFolder` is a relative path with no traversal. Errors reported with the offending prompt index. A job that fails validation never touches disk state.

**Reconciling reload (replaces `skipIfExists`):** loading a JSON whose `project.name` matches the job on disk triggers a diff by prompt `id`:

- id exists, prompt text unchanged → keep existing status (completed stays completed)
- id exists, prompt text or reference configuration changed → reset to `pending`, clear error/attempts
- a reference-producing prompt changed or reset → reset every transitive dependent prompt to `pending` too, so no scene silently keeps an image generated from an old seed
- new id → append as `pending`
- id removed from file → archive the record (kept in log, excluded from counts)

A non-matching `project.name` prompts: replace the current job (explicit confirm) or cancel. This makes the real workflow — edit failed scenes in the file, reload, Retry — first-class.

---

## 5. Data models

### `chrome.storage.local` → key `flowdeck:job`

```
jobId, project { name, outputFolder, aspectRatio }
config { interPromptDelayMs, retries, timeoutMs }
status: idle | running | paused | quota_paused | done
counts { total, completed, failed, remaining }
startedAt, updatedAt
activeRunMs          // accumulated running time, excludes pauses (feeds ETA)
lastImageHash        // duplicate tripwire (§6)
```

### IndexedDB store `prompts` (key = `id`)

```
id, filename, prompt
status: pending | in_progress | completed | failed | quota_blocked
attempts, errorType, errorDetail
imagePath, startedAt, finishedAt
archived: bool
```

`errorType ∈ { transient, content_rejection, quota, actuator_broken, duplicate_suspect }`

### IndexedDB store `logs` (append-only)

```
ts, event, promptId?, attempt?, detail?
```

Events: session_start/end, prompt_start, prompt_committed, prompt_failed, retry, quota_pause (with completed-this-session count — builds your per-day credit budget over runs), resume, reload_reconciled, reference_blocked, reference_review_pause, reference_review_approved, actuator_selfcheck, heartbeat_stall, export.

Why the split stands: per-prompt and per-event writes in IndexedDB are cheap and isolated; the same data in a `storage.local` array would rewrite the whole blob on every event — pathological on a 500-scene job.

### Legal state transitions

```
pending      → in_progress                       (loop picks it up)
in_progress  → completed                         (DOWNLOAD_DONE — the only commit)
in_progress  → pending                           (crash reconcile; quota reset; retry re-queue)
in_progress  → failed                            (retry exhausted, rejection, watchdog)
in_progress  → quota_blocked                     (quota detected → job status quota_paused)
failed       → pending                           (manual Retry failed / reconciling reload)
quota_blocked→ pending                           (user clicks Resume)
```

Anything else is a bug. The transitions table lives in `orchestrator.js` and every transition writes to disk before proceeding.

---

## 6. The actuator — the only contact with Flow

### Contract

```
selfCheck()                → { ok, missing: [selectorKeys] }
submitPrompt({ text })     → void            // types prompt, clicks generate
awaitResult({ timeoutMs }) → { status: 'done', handle }        // handle = new tile element ref
                           | { status: 'rejected' }
                           | { status: 'quota' }
                           | { status: 'timeout' }
                           | { status: 'error', detail }
captureImage(handle)       → { dataUrl, bytesLength, naturalW, naturalH }
```

`awaitResult` returns a **handle**, not a URL — capture strategy is a separate, swappable step. Strategy A (default): resolve the tile's image URL and `fetch` it from content context (page cookies apply; `blob:` URLs are fetchable here). Strategy B (fallback, built only if the spike demands it): drive Flow's native download for that tile. The orchestrator never knows which strategy ran.

### Snapshot-diff completion (kills the misattribution failure)

Flow's workspace shows prior generations alongside new ones, so "an image appeared" is not a safe signal. Protocol:

1. Before `submitPrompt`, snapshot the identity of every tile currently in the results container (element refs + src fingerprints).
2. DONE = a tile **not present in the snapshot** appears, has a real `src`, `naturalWidth > 0`, and is unchanged for a stability window (~800ms).
3. "Save one" is precisely: the **first stable new tile in DOM order**.

**Duplicate tripwire:** the orchestrator hashes captured bytes; if a capture hashes identical to `lastImageHash`, the prompt is marked `failed / duplicate_suspect` instead of committed, and the panel flags it. Converts the worst silent failure — files shifted by one for the rest of the night — into a loud, recoverable one.

### Terminal-state detection: structural first, text last

Rejection and quota are detected by structural/attribute signals first (generate control disabled state, aria/role attributes, error-styled containers), with locale text strings as fallback only, housed in a table in `selectors.js` next to the selectors. An unrecognized terminal state classifies as **transient** — one cheap retry, then failed-with-detail — never as quota, so misclassification can't spam a hard wall.

### Selector discipline

Every selector in `selectors.js` has a fallback chain (`primary → aria/text → structural`). `selfCheck()` runs before every job start and after every Resume; if anything is missing, the job refuses to start and the panel names the missing key. A Google UI reshuffle is a one-file patch and a first-second error — never a 3 a.m. silent failure.

---

## 7. Message protocol (content ↔ worker)

Five messages total:

```
MOUNT_PANEL       worker → content    // toolbar click
SAVE_IMAGE        content → worker    // { promptId, dataUrl, path }
DOWNLOAD_DONE     worker → content    // { promptId, path }   ✔ the commit signal
DOWNLOAD_FAILED   worker → content    // { promptId, detail } → transient handling
NOTIFY            content → worker    // { title, body }
```

Save round-trip: content captures (fetch → Blob → dataUrl, because MV3 workers can't create object URLs and the page's cookies live in content), sends `SAVE_IMAGE`; worker calls `chrome.downloads.download` with the explicit relative `filename` (`renders/ep04/scene_01.png`, `conflictAction: 'overwrite'`); on `onChanged → complete` it replies `DOWNLOAD_DONE`. Only then does the orchestrator mark `completed`. `onDeterminingFilename` is not used — the filename travels in the message.

---

## 8. The run loop

Serial, one prompt at a time — keeps Flow's UI deterministic and quota consumption predictable.

```
on Resume:
  selfCheck() — refuse to start if broken
  loop:
    p = first prompt with status pending
    if none → job done → NOTIFY complete → exit
    p → in_progress (write-ahead) · arm watchdog(timeoutMs)
    submitPrompt(p) · r = awaitResult()
    switch r.status:
      done     → captureImage(handle)
                 → hash check (duplicate tripwire)
                 → SAVE_IMAGE → await DOWNLOAD_DONE → p → completed ✔
                 → update counts + ETA → wait interPromptDelayMs → loop
      rejected → p → failed(content_rejection) → loop        // never auto-retried
      quota    → p → pending (reset) · job → quota_paused
                 → NOTIFY quota → stop; wait for user Resume
      timeout/
      error    → if p.attempts < retries:
                   attempts++ · p → pending · wait delay×3 · loop
                 else p → failed(transient) → loop
      (selfCheck-class failure mid-run) → job hard-stops · NOTIFY actuator_broken
```

**Watchdog** is a `Promise.race` between the detector and a timer inside `awaitResult` — not a separate module. **ETA** = rolling average of the last 10 committed durations × remaining, computed from `activeRunMs`, which **excludes paused time** — a job paused overnight on quota shows a sane ETA on resume, not garbage.

---

## 9. Recovery and liveness

### Reconcile on mount

Toolbar click → load `flowdeck:job` + prompt records → any `in_progress` is ambiguous (image may or may not have saved) → reset to `pending` → recompute counts → render → **wait for the Resume click**. Re-running the ambiguous prompt is safe: saving the same filename overwrites. Resume is nothing more than "run the loop," which naturally starts at the first non-completed prompt. No job on disk → empty state: "Load a JSON to begin."

### Heartbeat (new in v2 — the unattended-job guarantee)

The failure this addresses: Chrome Memory Saver discards inactive tabs, the OS sleeps, and the engine room dies *silently* — recovery works, but "unattended overnight run" quietly became "stalled at 1:47 AM." Mechanism: while a job is `running`, the worker sets a `chrome.alarms` ping every 2 minutes and messages the content script; if job state says `running` but nothing answers, fire a notification — "FLOWDECK stalled — reopen the Flow tab" — and log `heartbeat_stall`. Detection and honest notification, **not** keepalive hacks fighting the browser; those are fragile and this posture is resilient by construction. Costs one alarm plus the messaging that already exists.

Documented in the panel for long runs: keep the Flow tab focused in its own window; exempt the site from Memory Saver; optional screen wake-lock toggle during runs (off by default).

### Quota as a planned state, not an alarm

For your job sizes, hitting the daily credit wall is the *expected midpoint* of a large run, not an edge case. The panel treats it that way: "Paused on quota at scene 141 · 3:12 AM · Resume when credits refresh," calm styling, clock stopped. Each quota event logs scenes-completed-this-session, so within two runs you know your real per-day budget and can size batches. (v1.1 candidate if multi-day pauses grate: scheduled "resume at 9:00" — noted, not built.)

---

## 10. Panel

Header: project name + job status pill. Meters: total / completed / generating / failed / remaining. Progress bar + ETA (active-time based). Per-prompt table: id, prompt preview, status, and the actual `errorDetail` string on failures. Controls: **Load JSON · Resume · Pause · Stop · Retry failed (n) · Export log**. Retry-failed re-queues `transient` and `duplicate_suspect` failures; `content_rejection` stays parked until the prompt text changes (via reconciling reload), which resets it automatically. Notifications fire only on: job complete, quota pause, heartbeat stall, actuator broken.

---

## 11. Logging and export

Append-only session log (store above), exportable as JSON or CSV, plus a **results manifest**: `id → filename → status → imagePath → attempts → errorType` for the whole job — every image traceable to its scene, every gap explained.

---

## 12. Build order

Each step ends runnable. The feasibility risk is front-loaded.

1. **Actuator spike** ⚠ *the make-or-break step, now first.* Against live Flow: `selfCheck` selectors; submit one prompt; snapshot-diff detects the new tile; Strategy A captures it. **Spike must answer:** (a) does the tile URL yield full-resolution bytes — compare dimensions/size against Flow's native download; if preview-only, Strategy B gets built; (b) roughly how many images one day's credits buys; (c) confirm the real Flow origin for the manifest.
2. **Scaffold + mount** — manifest, dormant content script, toolbar click mounts an empty Shadow-DOM panel.
3. **lib foundation** — types, store, db, schema; load + validate JSON; persist job; dashboard renders from state.
4. **Save round-trip** — dummy dataUrl through `SAVE_IMAGE → DOWNLOAD_DONE`; commit path proven with zero Flow risk.
5. **Loop** — orchestrator with watchdog + ETA; run a real 3-scene job end to end.
6. **Failure handling** — full taxonomy, auto-retry-once, quota pause, duplicate tripwire, Retry-failed button.
7. **Recovery** — reconcile-on-mount + reconciling reload. Kill test: kill the tab mid-job, reopen, Resume, watch it continue correctly.
8. **Heartbeat + logs + export + notifications.**
9. **Polish + cross-browser** — empty/error states, wake-lock toggle, load test in Edge/Brave/Opera.

Escape hatch, stated plainly: if step 1 finds Flow undrivable or preview-locked, the JSON schema, state model, failure taxonomy, and loop design transfer wholesale to the Playwright/CDP runtime explored separately. Nothing before step 2 is extension-specific work.

---

## 13. Deferred (v1.1 candidates — named, not built)

Per-prompt overrides (aspect ratio, model) with a designed actuator mechanism · scheduled quota resume · run-window pacing · Firefox.

**Shipped 2026-09-11 (v0.2.0):** reference-image upload and attach (`prompts[].references`), saving every variation (`project.outputsPerPrompt`), the Flow origin moved to `flow.google.com`, and handling for the upload rights dialog (`project.agreeUploadRights`).

**Shipped 2026-10-02 (v0.3.1):** generated-image reference chaining (`referenceOutputId` → `referencesFrom`), absolute Downloads path handoff, persisted image review gate (`reviewAfter`), and transitive dependent-prompt invalidation on reconciling reload. Aspect ratio and model are still set by hand.

**Implemented 2026-10-02 (v0.4.0):** scene prompts can select saved native Characters through `characters`, bound to `project.flowProjectId`. Native jobs require schemaVersion 3; v2 remains accepted for existing jobs. Exact Character picker rows and Character ingredient images are checked before generation. Submission now uses an explicit generation button only: exported HIW failure logs proved the old narrow-container/icon heuristic clicked Clear prompt and timed out. Actuator errors persist in the panel, and its footer displays the loaded script version. Mara was created, saved and manually attached live in a fresh Flow project. Updated-extension end-to-end generation and download are pending because desktop browser control stopped when it could not verify a new tab's URL. Native Character creation is currently an operator step, not an automated JSON stage.

---

## 14. Open items at build start

Exactly one: **confirm the Flow origin URL** (proposed `https://labs.google/*`) against your address bar. Everything else in this document is closed.
