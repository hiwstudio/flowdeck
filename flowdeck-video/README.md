# FLOWDECK VIDEO 1.0.7

## 1.0.7 — retain completed downloads and recognize pending video cards (2026-10-09)

Log (8) completed seven prompts with fourteen distinct final MP4s. The second clips of shots 2, 3 and 6 were downloaded twice into the temporary staging folder: a browser download completed, then a worker message-channel failure caused the adapter to discard its ticket and start native export. Shot 7 exposed visible `flow-pending-tile` components with no percentage labels, which the tracker missed; it later required manual selection and encountered a network download failure.

Version **1.0.7** retries interrupted communication for ticket-based download operations, using the same ticket and byte offset. It checkpoints browser completion before transferring bytes, checks the transfer's download ID and size, and keeps the ticket through transport, file-read, decode and unknown failures. It starts a replacement URL download only after a confirmed browser interruption/rejection, with at most two automatic retries per acquisition. It no longer switches a failed URL read into a new native export. Native export remains available when the selected clip has no usable source. Older native fallback checkpoints can recover a completed URL ticket for the exact same result and submission without the former ten-second restriction; ambiguous downloads still require explicit recovery.

The tracker now recognizes a visible pending component scoped to a single video card as rendering evidence. It still requires the observed rendering-to-completion transition and exact identity across remount; positions, titles and counts cannot select older gallery clips. Duplicate-byte and source ownership checks remain in place.

Reload **FLOWDECK VIDEO** in Edge, refresh Google Flow, and confirm **1.0.7** in the panel. Keep completed queues as they are. For an interrupted queue, choose the same output folder and **Resume**; existing submissions and saved receipts are retained. A Reset starts new generations and is unnecessary for this update.

Source review and syntax parsing are recorded in `verification-1.0.7.json`. No automated tests, Computer Use or paid generation were performed by the agent; live acceptance remains pending. The previous 1.0.6 build is backed up at `../backups/flowdeck-video-1.0.6-before-transport-recovery-fix-20261009/flowdeck-video/`. The image extension is unchanged at 0.4.5.

A separate unpacked Edge/Chrome extension for reference-image-to-video batches in Google Flow. The image extension remains in `../flowdeck`; this extension has its own worker, database and queue.

## Install in Edge

1. Open `edge://extensions` and enable Developer mode.
2. Turn off the image FLOWDECK extension while running video jobs. Both need browser input control.
3. Click **Load unpacked** and select `C:\Users\ALLTRON\FlowDeck\flowdeck-video`.
4. Open this extension's Details and enable **Allow access to file URLs** for local reference uploads.
5. Refresh your open Google Flow project, then click the **FLOWDECK VIDEO** extension icon.

No build, Node installation or terminal command is required to use it. When updating these files, click Reload on its extension card and refresh Flow.

## Run a job

1. Open the project's **All media** gallery. Choose **Video / Frames** in Flow and your desired model, aspect ratio and output count.
2. Wait for any earlier generations to finish. Keep this Flow tab visible and avoid scrolling, filtering, submitting other prompts or downloading other Flow assets during the run.
3. **Load JSON**, then **Choose folder**. If the JSON has `saveRoot`, select the folder with that name. Nested output directories are created before generation.
4. Click **Run queue**. FlowDeck attaches the reference, types the prompt, submits once, observes new results and saves completed videos.
5. If Flow asks about upload rights, answer that dialog and click **Resume**. Set `agreeUploadRights: true` only when you want the extension to affirm that you have those rights.

The output-count setting is a waiting hint. A JSON count mismatch does not block the run. Only clips traced from this prompt's rendering cards determine the files saved. Older completed gallery cards are ignored even when Flow changes their thumbnail links. The panel shows the Flow count when readable and the number of videos discovered/saved. Keep English Flow UI labels for this version.

Files are named `saveDir/saveName-01.mp4`, `-02.mp4`, etc. Existing names are skipped. Direct browser downloads also leave a staging copy in `Downloads/FlowDeck Video/staging`; native Flow exports remain in your normal Downloads location. Keep those copies until the queue reports the final file saved.

## JSON

See `samples/video-job.example.json`. Replace the example reference path with an existing local PNG, JPEG or WebP. Each prompt uses exactly one local start-frame reference. Existing FlowDeck **schemaVersion 4 video jobs** with a single `references` entry per prompt are accepted too; image jobs, characters, inherited references and end-frame jobs are not supported.

```json
{
  "schemaVersion": 1,
  "project": { "name": "Video batch", "mediaType": "video" },
  "prompts": [{
    "id": "shot-01",
    "reference": "C:/Users/ALLTRON/Pictures/reference.png",
    "prompt": "Slow forward camera movement. Preserve the scene and subject.",
    "saveDir": "videos",
    "saveName": "shot-01"
  }]
}
```

Optional project fields: `saveRoot` (folder name), `outputFolder` (relative default directory), `agreeUploadRights` (default false), `defaults.timeoutMs` (default 900000; 30000–1800000), `defaults.interPromptDelayMs` (default 4000; 0–60000). Use forward slashes for relative output folders. JSON settings for count, duration and aspect ratio do not override Flow.

## Pause, Resume and recovery

- **Pause** stops at the next workflow boundary. An ongoing upload or file write may finish first.
- **Resume** continues the recorded submission. After the submission checkpoint it never automatically clicks Generate again, even if the original click had an uncertain result. Completed results retain exact media aliases; a matching gallery count, reused page element or sole remaining card cannot reassign a missing result. Saved and cached bindings are preserved. If a rendering trace or exact result binding becomes unavailable, it automatically shows the thumbnail selection panel. Choose this prompt's remaining clips, click Use selected clips, then Resume. Unsaved 1.0.3 results require explicit selection because that version could include older videos in its result set.
- **Recover clips** lets you select existing completed results when a refresh changes Flow's media links. Open All media first and choose only this prompt's remaining clips. Your selection determines the replacement count; it need not match an incorrect old count. Previous selection metadata is archived, saved receipts are kept and replacement clips receive fresh cache IDs.
- **Replace clips** appears on prompt rows that already have saved files. Use it to correct a completed prompt's selected videos. Select that prompt's actual clips in All media, click **Use selected clips**, then **Resume**. The previous row and its receipts are archived; existing files remain on disk, and corrected copies get the next free filenames. The original submission is retained, so this action does not click Generate. Explicit replacement can correct a legacy clip that was wrongly assigned to another prompt by 1.0.3.
- **Import MP4s** accepts manually downloaded originals for an interrupted prompt, validates and caches them, then Resume writes them to the output folder.
- **Reset queue** archives queue metadata and starts a fresh run on the next Run. That can spend generation credits again. Saved files are kept.
- **Export log** creates diagnostic JSON. Media URLs are redacted; prompt text and local paths remain, so review it before sharing.

If Edge shows a Save As dialog or download warning, resolve it there and Resume. If browser control cannot attach, disable the image extension and close DevTools for the Flow tab. Completed browser tickets can be recovered in a new tab for the original project when the old checkpoint identifies one completed download. Active downloads remain scoped to their original tab. A changed gallery with saved/cached results can still require explicit clip selection.

If Flow generates some clips and reports others failed, available completed clips are saved and the queue pauses for review. It does not silently regenerate the failed outputs. Use the exported log to investigate; Reset deliberately starts a new run.

## How saving works

The queue records the gallery before submission. Before clicking Generate, it starts observing cards with explicit generation progress. Version 1.0.6 recognizes generation labels, percentages (including spaces/decimals), determinate ARIA progress and HTML progress throughout the card. A placeholder need not already contain `flow-video-tile`. The observer follows its outer card through completion and requires a completed video component before saving. A generic indeterminate poster/player loading spinner does not establish a new generation. Removal/recycling of the card, replacement of an already observed video component or a conflicting provider identity invalidates continuity. Reconnection requires exact aliases; missing provenance requires explicit clip selection. It never treats every unfamiliar completed thumbnail as a new output. Static DOM nodes, titles, gallery position and output count do not establish completed-video identity.

It first checks the exact owned tile's decoded video source on hover. Version 1.0.5 keeps a temporary, observed binding during that hover's thumbnail-to-player transition: the same selected video component must remain connected, without removal or conflicting/changing provider identity. This is not a general node-based recovery rule; a remounted result still needs exact aliases. Posters, players and controls can be siblings inside the same video card, with nested cards and picker content excluded. A visible child supplies click geometry when a custom component has no box. Preview metadata gets up to eight seconds to become ready.

When necessary it opens that selected result and reads its actual visible, decoded player source (including open shadow roots). Background network preloads cannot supply a missing player source. It fetches and verifies available MP4 bytes before leaving the player. It does not derive a video URL from a thumbnail ID. A source already assigned to another clip is rejected before starting a source download; video bytes identical to another saved result are rejected before final writing. Image URLs and image MIME types are rejected.

When direct fetch is unavailable, an observed source is downloaded through the browser. If no source is available, the adapter opens the owned tile's menu and searches within that menu for Download, then within its export menus/dialog for Original size. It closes previous menus first and never chooses a global page Download button. The extension worker reads the completed ticket's actual local file and transfers bounded byte chunks; it does not expose a disk-backed File through the Flow page. This requires the declared file URL permission and the Details toggle. Durable tickets allow recovery after worker suspension. A read failure keeps its completed ticket for Resume. MP4 structure, decode metadata and SHA-256 are checked before final writing; size and hash are checked again after the output stream closes. The queue caches retrieved bytes until a final save receipt is committed.

Version 1.0.3 tracks direct downloads by the ID returned by Edge. An empty/pending filename or absent optional extension attribution does not reject that ID. Filename-token checks are used when recovering a lost ID. File details may finish after the download starts, so the reader waits for them. A 1.0.2 unused native fallback can recover its immediately preceding completed source download. New tickets also record submission/result bindings. Exact source URLs from the completed download can reconnect a remounted tile; thumbnail IDs are never assumed to be MP4 IDs.

Browser debugger permission supplies trusted upload, typing and clicking. This produces Edge's debugging banner during operation. File URL access is used by the worker only for a completed download tied to the queue; the caller cannot provide an arbitrary path. No generation API requests are constructed or replayed.

## Validation status and live recovery

**Owner-confirmed working baseline: 1.0.6 (2026-10-08).** After the latest update, the owner reported: “the flowdeck video works well now”. This build is preserved in `../backups/flowdeck-video-1.0.6-owner-confirmed-working-20261008/flowdeck-video`. No additional log accompanied that confirmation, so the exact job and scenarios covered are not independently established. The evidence below records the earlier diagnosis and recovery instructions.

**The owner's `flowdeck-video-log (6).json` confirms that 1.0.5 saved both explicitly selected canopy videos.** `HE01-canopy-motion` is done, with two distinct MP4 receipts. The actual `HE01-canopy-motion-02.mp4` and `-03.mp4` files exist, and both SHA-256 hashes match the receipts. The first clip records `selected_preview_handoff`, followed by completed browser download 521 and verified bytes; the second uses download 522. The original paid submission is retained.

The queue then prepared and submitted `HE02-survey-drone-motion`, with Flow set to ×2. Its rendering observer recorded zero progress traces. Four older gallery bindings were missing, so unfamiliar completed thumbnails were correctly excluded; the unclaimed count later rose from four to six. No survey-drone result was attributed or saved. A later Resume reported a missing trace; that message did not establish that a refresh caused the original failure.

Version **1.0.6** expands generation observation to placeholders and progress anywhere inside their card, instead of requiring a visible finished video component and narrow labels inside that component. It also records a bounded progress/structure snapshot when no trace is observed, and makes the missing-trace message accurate. The log contains no in-progress markup, so it does not establish the precise missed placeholder or label. This observer change is source-reviewed and syntax-parsed; its automatic fresh-generation tracking still needs an owner-run check. No automated tests, browser control or paid generation were performed by the agent. The image extension remains unchanged. See `verification-1.0.6.json`.

For the existing survey-drone submission: reload **FLOWDECK VIDEO** in Edge, refresh Flow, open **All media → Recover clips**, choose only the two survey-drone outputs for `HE02-survey-drone-motion`, click **Use selected clips**, then **Resume**. The already completed canopy prompt is kept. Do not Reset: a new observer cannot reconstruct a progress transition that was never recorded, while explicit selection can recover those already generated videos without another Generate.

### Earlier release evidence

**Version 1.0.5 addresses the capture gap exposed by `flowdeck-video-log (5).json`.** The active job is `TC006-Hidden-Earthworks-motion`. The owner explicitly replaced the first prompt's five legacy results with its two canopy clips. Resume then failed to obtain a decoded tile source, timed out finding the double-click target, and lost the gallery lookup before any new browser download or final save receipt. The second prompt remains queued. Older successful downloads in this cumulative log belong to 1.0.3 attempts.

Source review found that 1.0.4 repeatedly discarded its selected target unless a current thumbnail/source alias still matched, scoped players only inside the custom video component, and required the outer tile to have click geometry. Version 1.0.5 preserves a guarded thumbnail-to-preview handoff, scopes to the selected card, supports visible child geometry, and adds redacted alias fingerprints and player readiness diagnostics. The log redacts media aliases and has no DOM snapshot, so it does not prove which of these UI changes occurred live. The source changes need an owner-run check. No automated tests, browser control or paid generation were performed by the agent. JavaScript syntax parsing and the unchanged image-extension hashes are recorded in `verification-1.0.5.json`.

Reload **FLOWDECK VIDEO** in Edge, refresh the Flow tab and click **Resume** on the existing job. If refreshed media links need reselection, use **Recover clips**, choose the two canopy outputs, then Resume. Do not Reset for this recovery: Reset deliberately clears the submission and starts a new generation. The selected paid submission, completed browser tickets, cached bytes and saved files remain recoverable.

Version 1.0.4 fixes the ownership failure demonstrated by `flowdeck-video-log (4).json`. The three-prompt job was set to ×1 but recorded 1, 2 and 4 results. The second prompt re-saved the first prompt's exact bytes, and the third re-saved both earlier outputs and another unrelated card. A successful file write therefore did not establish correct prompt attribution. The active-run code previously accepted any completed card outside its original thumbnail snapshot, while only checking missing historical cards after a page refresh. Changed gallery links could consequently admit old clips.

The 1.0.4 source passes JavaScript syntax parsing for all ten source files; the manifest parses and all 31 preserved image-extension hashes remain unchanged. The existing unit suites were not run or changed for this request. The new rendering trace, multiple-prompt ownership, replacement controls and scoped native menu behavior need an owner-run live check. No browser operation or paid generation was performed by the agent. Reload the video extension and refresh Flow to load 1.0.4. To repair the completed three-prompt run, use **Replace clips** on `shot-02-single-blink` and `shot-03-eyebrow-raise`, choose their actual generated clips and Resume. Reset is not needed for replacement. Previously saved files are kept and must be reviewed separately; changing the extension does not correct existing mislabeled copies.

The 1.0.3 checks passed 57 tests covering JSON validation, MP4 structure, queue recovery, cached saves, worker restart, download ownership, selected-player retrieval before leaving the editor, owned byte transfers, gallery remount recovery, completed-ticket adoption by a new tab and the automatic recovery picker. Added regressions cover pending filenames, absent optional attribution, browser-renamed files, discarded source download recovery, native menu labels and one remaining unsaved clip after partial progress. Browser dependencies are simulated; they do not establish complete compatibility with the current live Flow UI.

The owner's 1.0.0 log proves reference attachment, generation and discovery of two videos succeeded. It failed reading the downloaded MP4 through a hidden page input, then lost a gallery link. The existing 911050-byte downloaded file was independently probed as a 360×640 H.264 video, 6.016 seconds. The subsequent `flowdeck-video-log (1).json` reports 1.0.1 loaded but paused on stale result links. `flowdeck-video-log (2).json` shows 1.0.2 successfully recovered both links and started a source download, rejected its ownership check, then failed finding a native Download action. The new 330196-byte staging MP4 was independently probed and fully decoded: 360×640 H.264, 6.013968 seconds. Those failed runs did not establish whether the worker's new local byte reader worked.

**The owner's `flowdeck-video-log (3).json` confirms successful 1.0.3 recovery and final saving of both existing videos.** The queue and prompt are `done`, with two save receipts and no final error. The worker restored completed source download 94, read and verified its bytes, then downloaded and verified the second clip as download 96. Both actual output files were found in the selected production folder; their SHA-256 hashes match the receipts, and ffprobe reports H.264, 360×640 and 6.013968 seconds for each. The original submission token is preserved. Earlier errors in this cumulative log describe prior attempts. Computer Use was not used.

That 1.0.3 acceptance covered one recovered prompt with two outputs, completed browser-ticket recovery, a new browser source download, local byte transfer and both final folder saves. Log (4) subsequently established a fresh source download and exposed the multiple-prompt ownership defect. It did not establish correct batch attribution. For 1.0.4, check a multiple-prompt job and compare each saved clip's content with its prompt, as well as checking the count and done state. Export the log if any step pauses unexpectedly. A changing Flow UI, delayed/unmounted gallery tiles or ambiguous native downloads can still require recovery. See `verification-1.0.3.json` and `verification-1.0.4.json` for the recorded evidence.

## Source layout

- `core.js`: schema, identities, paths, MP4 validation and hashing.
- `reference.js`, `selectors.js`, `trusted-input.js`: adapted reference and trusted input helpers.
- `flow.js`: gallery observation, selected-player capture and native export.
- `worker.js`: debugger transport and durable browser download tickets.
- `storage.js`, `engine.js`: committed queue state, cached media and resumable execution.
- `files.js`: output permissions, filenames, writes and receipts.
- `panel.js`: queue controls, manual recovery and logs.

Implementation references: [Chrome downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads), [Chrome debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger), [Google Flow asset download instructions](https://support.google.com/flow/answer/16935308?hl=en).
