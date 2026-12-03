// Stateless relay: save files, fire notifications, route the mount trigger,
// run the heartbeat alarm. Allowed to die at any time; holds nothing durable.
// Standalone — no imports (spec §3: "the worker stands alone").

const FLOW_URL = 'https://flow.google.com/*'; // labs.google/fx/tools/flow redirects here (confirmed live 2026-09-11)
const ICON = 'assets/icons/icon128.png';
const JOB_KEY = 'flowdeck:job';
const HEARTBEAT_ALARM = 'fd-heartbeat';
const STALL_THROTTLE_MS = 10 * 60 * 1000;
const CHOOSER_TIMEOUT_MS = 10000;

function notify(title, message) {
  // Notifications are non-essential — never let a failed icon load reject and crash
  // the worker. Absolute getURL avoids relative-path resolution quirks; the callback
  // swallows the async error ("Unable to download all specified images") via lastError.
  try {
    chrome.notifications.create('', {
      type: 'basic', iconUrl: chrome.runtime.getURL(ICON), title, message
    }, () => void chrome.runtime.lastError);
  } catch { /* notifications unavailable — ignore */ }
}

// ── mount trigger
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'MOUNT_PANEL' });
  } catch {
    notify('FLOWDECK', 'Open the Google Flow tab (flow.google.com) first, then click the toolbar icon there.');
  }
});

// ── save round-trip: SAVE_IMAGE → chrome.downloads → DOWNLOAD_DONE (the commit signal)
// ponytail: dlMap dies with the worker; content's 60s confirmation timeout + retry
// covers that gap (re-save overwrites the same filename, so it's safe).
const dlMap = new Map(); // downloadId → { tabId, promptId, requestId, path }

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === 'SAVE_IMAGE') {
    const tabId = sender.tab.id;
    chrome.downloads.download({
      url: msg.directUrl || msg.dataUrl,   // prefer the real image URL; data: only for blob captures
      filename: msg.path,                  // explicit relative path — onDeterminingFilename not used
      conflictAction: 'overwrite',
      saveAs: false
    }).then(id => {
      dlMap.set(id, { tabId, promptId: msg.promptId, requestId: msg.requestId, path: msg.path });
      // A small image can finish before the onChanged listener sees the new map entry.
      chrome.downloads.search({ id }).then(items => {
        if (items[0] && items[0].state === 'complete') finishDownload(id, items[0].filename);
      }).catch(() => {});
    }).catch(e => {
      const detail = (chrome.runtime.lastError && chrome.runtime.lastError.message) || String(e && e.message || e);
      chrome.tabs.sendMessage(tabId, { type: 'DOWNLOAD_FAILED', promptId: msg.promptId, requestId: msg.requestId, detail }).catch(() => {});
    });
  } else if (msg.type === 'NOTIFY') {
    notify(msg.title, msg.body);
  }
});

function finishDownload(id, absolutePath = null) {
  const rec = dlMap.get(id);
  if (!rec) return;
  dlMap.delete(id);
  chrome.tabs.sendMessage(rec.tabId, {
    type: 'DOWNLOAD_DONE', promptId: rec.promptId, requestId: rec.requestId, path: rec.path, absolutePath
  }).catch(() => {});
}

chrome.downloads.onChanged.addListener((delta) => {
  const rec = dlMap.get(delta.id);
  if (!rec) return;
  const state = delta.state && delta.state.current;
  if (state === 'complete') {
    chrome.downloads.search({ id: delta.id }).then(items => {
      finishDownload(delta.id, items[0] && items[0].filename);
    }).catch(() => finishDownload(delta.id));
  } else if (state === 'interrupted' || delta.error) {
    dlMap.delete(delta.id);
    chrome.tabs.sendMessage(rec.tabId, {
      type: 'DOWNLOAD_FAILED', promptId: rec.promptId, requestId: rec.requestId,
      detail: (delta.error && delta.error.current) || 'download interrupted'
    }).catch(() => {});
  }
});

// ── trusted input via chrome.debugger (CDP Input domain)
// Verified live 2026-07-07: Flow's editor state only updates from isTrusted
// input — synthetic events, execCommand, and .click() are ALL ignored (visible
// text changes but the app submits its own stale state). CDP input goes through
// the browser's real input pipeline, so events arrive trusted.
const attachedTabs = new Set();
let attachmentRevision = 0;

async function attach(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/already attached/i.test(m)) { /* fine — reuse the session */ }
    else if (/DevTools|another debugger/i.test(m)) {
      throw new Error('debugger blocked — close DevTools on the Flow tab, then Resume');
    } else throw e;
  }
  attachedTabs.add(tabId);
  attachmentRevision++;
}

// Self-healing: Chrome detaches the debugger if the user dismisses the
// "started debugging" infobar or DevTools takes the tab. Re-attach on demand
// instead of failing every subsequent submit into silent timeouts.
async function cdp(tabId, method, params) {
  if (!attachedTabs.has(tabId)) await attach(tabId);
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (e) {
    if (/not attached|detached/i.test(String((e && e.message) || e))) {
      attachedTabs.delete(tabId);
      await attach(tabId);
      return chrome.debugger.sendCommand({ tabId }, method, params);
    }
    throw e;
  }
}
chrome.debugger.onDetach.addListener(({ tabId }) => attachedTabs.delete(tabId));

async function trustedType(tabId, text) {
  const key = (type, o) => cdp(tabId, 'Input.dispatchKeyEvent', { type, ...o });
  // Ctrl+A then Delete: clear placeholder/leftover state (trusted).
  const ctrlA = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 };
  await key('keyDown', ctrlA); await key('keyUp', ctrlA);
  const del = { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46, nativeVirtualKeyCode: 46 };
  await key('keyDown', del); await key('keyUp', del);
  // Commit the text (fast IME-style insert).
  await cdp(tabId, 'Input.insertText', { text });
  // Keystroke nudge: a real space then backspace. Net text unchanged, but it emits
  // the trusted keydown/beforeinput/input sequence Flow's editor needs to enable the
  // submit arrow. insertText ALONE left Chrome's arrow disabled — this fixes it.
  const sp = { key: ' ', code: 'Space', text: ' ', unmodifiedText: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 };
  await key('keyDown', sp); await key('keyUp', sp);
  const bs = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 };
  await key('keyDown', bs); await key('keyUp', bs);
}

async function trustedClick(tabId, x, y) {
  const base = { x, y, button: 'left', clickCount: 1, pointerType: 'mouse' };
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
}

async function trustedEnter(tabId) {
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
}

// Reference upload. Verified live 2026-09-11: Flow's "Upload media" builds a hidden
// <input type=file multiple> and .click()s it. With interception on, Chrome emits
// Page.fileChooserOpened instead of showing the OS dialog, and DOM.setFileInputFiles
// fills that exact input from absolute paths on disk.
async function trustedUpload(tabId, x, y, files) {
  await cdp(tabId, 'Page.enable');
  await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
  let onEvent = null;
  try {
    const opened = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Flow opened no file chooser — the Upload media click missed')), CHOOSER_TIMEOUT_MS);
      onEvent = (src, method, params) => {
        if (src.tabId !== tabId || method !== 'Page.fileChooserOpened') return;
        clearTimeout(timer);
        resolve(params);
      };
      chrome.debugger.onEvent.addListener(onEvent);
    });
    await trustedClick(tabId, x, y);
    const { backendNodeId } = await opened;
    try {
      await cdp(tabId, 'DOM.setFileInputFiles', { files, backendNodeId });
    } catch (e) {
      throw new Error('could not hand the reference files to Flow (' + String((e && e.message) || e) +
        '). In chrome://extensions → FLOWDECK → Details, turn on "Allow access to file URLs", and check the paths exist.');
    }
  } finally {
    if (onEvent) chrome.debugger.onEvent.removeListener(onEvent);
    await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !sender.tab || !['TRUSTED_PREPARE', 'TRUSTED_TYPE', 'TRUSTED_CLICK', 'TRUSTED_ENTER', 'TRUSTED_UPLOAD'].includes(msg.type)) return;
  const tabId = sender.tab.id;
  (async () => {
    if (msg.type === 'TRUSTED_PREPARE') {
      // Attach without dispatching input. The browser's debugging infobar can
      // resize/reflow Flow; content must measure coordinates AFTER this reply.
      const before = attachmentRevision;
      await cdp(tabId, 'Page.getLayoutMetrics', {});
      sendResponse({ ok: true, attachedFresh: attachmentRevision !== before });
      return;
    }
    if (msg.type === 'TRUSTED_TYPE') await trustedType(tabId, msg.text);
    else if (msg.type === 'TRUSTED_CLICK') await trustedClick(tabId, msg.x, msg.y);
    else if (msg.type === 'TRUSTED_UPLOAD') await trustedUpload(tabId, msg.x, msg.y, msg.files);
    else await trustedEnter(tabId);
    sendResponse({ ok: true });
  })().catch(e => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true; // async sendResponse
});

// ── heartbeat: detection + honest notification, never keepalive hacks (spec §9)
const armAlarm = () => chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 2 });
chrome.runtime.onInstalled.addListener(armAlarm);
chrome.runtime.onStartup.addListener(armAlarm);

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== HEARTBEAT_ALARM) return;
  const job = (await chrome.storage.local.get(JOB_KEY))[JOB_KEY];
  if (!job || job.status !== 'running') return;

  const tabs = await chrome.tabs.query({ url: FLOW_URL });
  for (const t of tabs) {
    try {
      const r = await chrome.tabs.sendMessage(t.id, { type: 'HEARTBEAT' });
      if (r && r.alive) return; // engine room answered — all good
    } catch { /* tab discarded or script dead — keep checking */ }
  }

  // stalled: job says running, nothing answered. Throttle to one nag per 10 min.
  const { lastStall = 0 } = await chrome.storage.session.get('lastStall');
  if (Date.now() - lastStall < STALL_THROTTLE_MS) return;
  await chrome.storage.session.set({ lastStall: Date.now() });
  notify('FLOWDECK stalled', 'Job says running but the Flow tab is not responding — reopen the Flow tab and click Resume.');
});
