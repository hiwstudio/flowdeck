# FLOWDECK

## Image-only 0.4.5 — Reset button (2026-10-08)

**Reset** clears the loaded image queue, completed/failed status, generated-reference paths, timers and remembered output-folder handle. It returns the panel to **Load JSON**, with zeroed counters. Load the same JSON again to start from the beginning, including prompts previously marked complete. You will choose the output folder again when required. Reset keeps saved images, Google Flow media and diagnostic logs; it does not click Generate. Export JSON/CSV remains available after Reset.

Pause or Stop an active run and wait for its current prompt and writes to finish before using Reset. The button asks for confirmation and stays disabled during a run or another job action. Late browser-download acknowledgments are scoped to their individual save requests so an old completion cannot commit a new job with the same prompt ID. Version 0.4.5 retains the current-Flow-settings policy from 0.4.4. The separate video extension remains unchanged at 1.0.6.

Reload **FLOWDECK** in Edge and refresh Google Flow; confirm **0.4.5** in the panel footer. Use **Reset → Load JSON → Resume**. A fresh run generates the prompts again. Source syntax and preservation checks are recorded in `verification-image-reset-0.4.5.json`; the live button still needs an owner-run check. No automated tests, Computer Use or paid generation were performed by the agent. The 0.4.4 image build is preserved at `../backups/flowdeck-image-0.4.4-before-reset-button-20261008/flowdeck/`.

## Image-only 0.4.4 — use current Flow settings (2026-10-08)

The image extension now generates and saves using the settings you choose in Google Flow. JSON `aspectRatio` and `outputsPerPrompt` are metadata; they do not have to match Flow's current shape or count. A readable Flow ×1–×4 control only guides settling time. All observed new, decoded, stable image results are saved, with numbering based on the actual saved count. Multiple generated seed variations are all saved; the first saved image supplies `referenceOutputId` for dependent prompts.

Log (36) exposed the restored 0.4.3 check: its JSON requested 16:9 while the observed image was 288×512 (9:16 portrait). The old message incorrectly called 16:9 “portrait” and suggested checking ×2. Version 0.4.4 removes ratio/count mismatch stops. Known ingredient thumbnails, picker content and video posters are excluded from image candidates; existing reference sources remain in the pre-submit snapshot. The snapshot is taken after prompt-entry rerenders, immediately before Generate. Capture and folder/download writing remain the image baseline implementation.

Reload **FLOWDECK** in Edge and refresh Google Flow; the panel should show **0.4.4**. Keep Flow in **Images**, choose your model, shape and count, then Resume the loaded image job. The existing image runner generates the pending prompt again on Resume; it does not recover an earlier rejected batch automatically. Saved files and browser job storage are retained. Syntax parsing and preservation checks are recorded in `verification-image-settings-0.4.4.json`; the live image workflow still needs an owner-run check. No automated tests, Computer Use or paid generation were performed by the agent.

The previous 0.4.3 image extension is preserved at `../backups/flowdeck-image-0.4.3-before-settings-policy-fix-20261008/flowdeck/`. The separate owner-confirmed video extension remains **1.0.6**, unchanged.

## Restored image-only baseline — 2026-10-07

At the user's request, the preserved, previously confirmed 0.4.3 image build has
been restored to this folder. The video generation, download, recovery and import
code and controls have been retired. The previous 0.6.11 checkout is archived at
`../backups/flowdeck-0.6.11-retired-for-image-rollback-20261007/flowdeck/`.

The only source changes to that preserved baseline reject video JSON and prevent
a previously stored video job from being resumed as an image job. Browser storage
and generated files were not cleared. Reload FlowDeck in Edge, refresh Google
Flow, confirm **0.4.3**, set Flow to **Images**, and load your image-job JSON. Accept
replacement of the old video job if prompted, then Resume.

The restored image actuator, detector, folder writer, worker and panel are copied
from the preserved image build. This rollback was reviewed by file comparison;
no implementation tests or Computer Use were performed during restoration.

## Image-only 0.4.3: run in the current project

The user requested image generation/saving in whichever Flow project is open.
The legacy project-ID restriction has been removed; optional flowProjectId is
metadata only. Native Characters are looked up by exact name in that current
project and still pause if missing/ambiguous. Local image references are portable
across projects. No video support, new buttons or saving changes were added.

Batch image-generation runner for Google Flow. MV3 extension per [flowdeck-architecture.md](../flowdeck-architecture.md). No build step, no dependencies — load the folder as-is.

## Install

1. `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select this `flowdeck/` folder. (Already loaded? Click its **reload** icon after every update.)
2. Jobs with reference images: FLOWDECK → **Details** → turn on **Allow access to file URLs**. Without it Chrome refuses to hand local files to Flow's upload box.
3. Open Google Flow at `https://flow.google.com/` (the old `labs.google/fx/tools/flow` redirects there) and open a project.
4. Set Flow's settings by hand — FLOWDECK uses your current model (e.g. **Nano Banana Pro**), aspect (e.g. **3:4**), and count (e.g. **x4**). JSON settings do not need to match.
5. Click the FLOWDECK toolbar icon **while the Flow tab is focused** → panel mounts.
6. Load JSON → Resume.

Where images go:
- **Straight into a real folder** when the job has `project.saveRoot` plus `saveDir`/`saveName` per prompt. On the first Resume, FLOWDECK asks you to pick the folder named `saveRoot` (Chrome's folder picker; say **Allow** to edit files, and choose "Allow on every visit" if offered). Each image is written to `<saveRoot>/<saveDir>/<saveName>-NN.<ext>` with the next free number, so nothing is overwritten.
- **Otherwise** in `Downloads/<outputFolder>/` (Chrome's downloads can only write there): `<filename>.<ext>` for one observed output, `<filename>-01.<ext>`, `-02` … for several. Generated-reference chains use this route to hand later prompts the first saved seed's absolute local path.

## Job fields beyond the basics (added 2026-09-11)

```json
"project":  { "outputsPerPrompt": 4, "agreeUploadRights": false, ... },
"prompts": [{ "id": "P002-model", "filename": "P002-...__model", "prompt": "...",
              "references": ["C:\\...\\_flowdeck\\refs\\P002-01-product-front.png", "..."] }]
```

- `references` — absolute paths, uploaded and attached before the prompt is typed. Flow's picker lists uploads **by file name**, so names must be unique across the job (the Mhidey builder prefixes the product ID). A file already in the picker is not uploaded again.
- `characters: ["Mara"]` — saved native Flow Character names on a scene prompt. The runner selects an exact **Character** row in the asset picker and verifies a **Character ingredient image** is attached. It never substitutes an ordinary uploaded image or an unresolved name.
- Native Character jobs require `schemaVersion: 3` and FlowDeck 0.4.0+. Older builds reject v3 rather than silently ignoring Character fields; ordinary v2 jobs remain supported. Reload the extension and refresh the Flow tab after updating, then re-import the job. The panel footer reports the loaded content-script version.
- `project.flowProjectId` — optional legacy metadata. Image jobs run in whichever Flow project is open; this field does not restrict generation. Named Characters must exist in that current project's picker. Local image references can be uploaded in any project.
- `referenceOutputId` — optional ID on a seed prompt. FLOWDECK saves its generated images in Downloads and records the first saved image's absolute path for dependent prompts.
- `referencesFrom` — optional array of earlier `referenceOutputId` values. FLOWDECK resolves these after the source image is committed, then uploads/attaches them through Flow's existing reference picker. Forward, unknown, or ambiguous dependencies fail validation. Flow can generate multiple seed variations; the first saved image is used.
- `reviewAfter: true` — optional human checkpoint on a reference-producing prompt. FLOWDECK pauses after saving the image, shows a review banner, and only continues after Resume. Editing/reloading that seed prompt resets every dependent prompt.
- `outputsPerPrompt` — optional legacy count metadata (1–4). It does not set, require or cap Flow's actual output count.
- `agreeUploadRights` — Flow shows "Rights to use this image" on every upload. `false`: FLOWDECK notifies you and waits up to 30 min for you to answer it. `true`: FLOWDECK clicks **I agree** for you; only set it if you agree to those terms for every upload in the job.
- Changing a prompt's text, reference config, or reference role resets it on reconciling reload; changing a seed also resets its dependent prompts.

Generated-image chain example (the seed must be saved through Downloads; omit `saveDir` on that prompt):

```json
{
  "id": "mara_seed_image",
  "filename": "mara_seed",
  "prompt": "Create Mara's clean canonical character reference...",
  "referenceOutputId": "mara_seed",
  "reviewAfter": true
}
```

```json
{
  "id": "scene_01",
  "filename": "scene_01",
  "prompt": "Use attached image 1 as Mara's identity authority...",
  "referencesFrom": ["mara_seed"]
}
```

The absolute Downloads path is returned by Chrome's downloads API after completion. That same file remains on disk and is uploaded as a Flow ingredient for every dependent prompt; it is not a Flow-native named Character.

The Mhidey Empire job files are generated, not hand-written: `products/flowdeck_job.py` writes one `flowdeck.json` per product folder, plus combined files (e.g. `flowdeck-remaining.json`) that run many products back to back.

Check any job file before loading it:

```
node test/validate_job.js <path to job.json>
```

Same validation the panel runs, plus it confirms every reference file still exists on disk.

## Live Flow facts the code relies on

Actuator spike, 2026-07-07:
- The prompt box only accepts **trusted input**: synthetic events, `execCommand` and `.click()` are ignored. All typing and clicking goes through the service worker's **chrome.debugger (CDP)** channel, which needs the `"debugger"` permission.
- The submit control is the **arrow_forward** icon button; it signals disabled via **aria-disabled**.

Reference-image probe on flow.google.com, 2026-09-11:
- The prompt box is a `contenteditable` div **without** a textbox role, and an unrelated `<textarea>` also exists.
- **+** ("Add ingredients to the prompt box") opens the asset picker. **Upload media** creates a hidden `<input type=file multiple>` and clicks it; the worker intercepts that file chooser and fills it with `DOM.setFileInputFiles`.
- Attaching is one image per round trip. Compact window: clicking a picker row attaches it. Wide window: the row previews, then **Add to prompt** attaches. Each attached image shows as `img[alt="Ingredient image"]`.
- **Submitting clears the references**, so they are attached again for every prompt.
- Generated references use the same attach path as local refs. The first prompt's saved absolute Downloads path is persisted with the prompt record, so reload/restart does not lose the dependency.
- Result tiles are 896x1200 JPEGs on `flow-content.google`, identical to Flow's own download. Capture Strategy A (fetch the tile URL) is full resolution.

Operational notes:
- v0.4.2 prepares the debugger before measuring click/upload coordinates, and waits for a stable viewport on cold attach/re-attach. Previously the first click could miss when the debugging infobar reflowed the page; retry then worked because the connection was already open. It does not retry generation clicks or hide genuine missing assets.
- On first submit the browser shows *"FLOWDECK started debugging this browser."* Leave it open; if dismissed, the worker re-attaches on the next action.
- `chrome.debugger.attach` fails while DevTools is open on the Flow tab. Close DevTools before running a job.
- Keep the Flow tab **visible, focused and unobstructed** while a job runs: trusted clicks land at real viewport coordinates, and hidden tabs are throttled.
- Upload or attach failures **pause the job** (actuator broken) instead of generating without references. Fix the cause, then Resume.

Still open:
- v0.4.0 adds native Character attachment and replaces the unsafe submit-button heuristic. Native Mara creation and manual Character attachment were verified live on 2026-10-02; the updated extension's full scene-generation/download run is still pending.
- **(b)** Run until the quota wall; the `quota_pause` log records prompts completed this session. That is your per-day credit budget.

## Kill test (build step 7)

Start a 3-scene job, kill the tab mid-generation, reopen Flow, click the toolbar icon: the in-flight prompt shows `pending` again, Resume continues from it. Re-running is safe — same filename, `conflictAction: overwrite`.

## Self-check

```
node test/test_schema.js
node test/test_actuator.js
node test/test_native_character.js
node test/test_cold_start.js
node test/test_trusted_prepare.js
```

Covers JSON validation (including generated-reference dependency order, review gates, and outputsPerPrompt) and reconciling-reload dependency invalidation — the pure-logic core. Everything else requires the live extension.
