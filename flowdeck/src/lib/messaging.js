globalThis.FD = globalThis.FD || {};

// Typed content ↔ worker bus. Handlers that return a value respond synchronously.
FD.bus = {
  send(type, payload = {}) {
    return chrome.runtime.sendMessage({ type, ...payload }).catch(() => {});
  },
  on(type, handler) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === type) {
        const r = handler(msg, sender);
        if (r !== undefined) sendResponse(r);
      }
    });
  }
};
