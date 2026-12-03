const CHOOSER_TIMEOUT_MS = 15000;
const attachedTabs = new Set();
let attachmentRevision = 0;

async function attach(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/already attached/i.test(m)) {
      // A different extension can own the debugger. Only reuse a session if
      // this extension can actually issue commands through it.
      try {await chrome.debugger.sendCommand({tabId},'Page.getLayoutMetrics',{});}
      catch {throw new Error('Another automation extension or DevTools owns this Flow tab. Disable the image extension for this video run, close DevTools, then Resume.');}
    }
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
        '). In chrome://extensions → FLOWDECK VIDEO → Details, turn on "Allow access to file URLs", and check the paths exist.');
    }
  } finally {
    if (onEvent) chrome.debugger.onEvent.removeListener(onEvent);
    await cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
  }
}

