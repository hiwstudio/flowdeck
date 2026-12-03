globalThis.FD = globalThis.FD || {};

// IndexedDB: prompts store (key = id) + append-only logs store + kv (the save-folder handle).
FD.db = (() => {
  let dbp = null;

  function open() {
    if (!dbp) {
      dbp = new Promise((res, rej) => {
        const req = indexedDB.open('flowdeck', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('prompts')) db.createObjectStore('prompts', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('logs')) db.createObjectStore('logs', { autoIncrement: true });
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv'); // v2: directory handles can't go in chrome.storage
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    }
    return dbp;
  }

  const reqP = (r) => new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

  async function store(name, mode) {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  return {
    async putPrompt(p) { return reqP((await store('prompts', 'readwrite')).put(p)); },
    async allPrompts() { return reqP((await store('prompts', 'readonly')).getAll()); },
    async clearPrompts() { return reqP((await store('prompts', 'readwrite')).clear()); },
    async resetJob() {
      const db = await open();
      const tx = db.transaction(['prompts', 'kv'], 'readwrite');
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error('Job reset was aborted'));
      });
      tx.objectStore('prompts').clear();
      tx.objectStore('kv').delete('saveRoot');
      return done;
    },
    async addLog(e) { return reqP((await store('logs', 'readwrite')).add(e)); },
    async allLogs() { return reqP((await store('logs', 'readonly')).getAll()); },
    async getKV(k) { return reqP((await store('kv', 'readonly')).get(k)); },
    async putKV(k, v) { return reqP((await store('kv', 'readwrite')).put(v, k)); }
  };
})();
