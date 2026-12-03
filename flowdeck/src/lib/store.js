globalThis.FD = globalThis.FD || {};

// chrome.storage.local wrapper for the hot job meta (key flowdeck:job).
FD.store = {
  KEY: 'flowdeck:job',
  async get() {
    return (await chrome.storage.local.get(this.KEY))[this.KEY] || null;
  },
  async set(job) {
    job.updatedAt = Date.now();
    await chrome.storage.local.set({ [this.KEY]: job });
    return job;
  },
  async clear() {
    await chrome.storage.local.remove(this.KEY);
  }
};
