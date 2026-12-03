globalThis.FD = globalThis.FD || {};

// Save straight into a real folder (e.g. products/<id>/results) instead of Downloads.
// Chrome's downloads API can only write under Downloads; the File System Access API can
// write anywhere the user picks, once, with a click. The handle is remembered in IndexedDB.
// ponytail: the grant belongs to the Flow tab's origin (content scripts act for the page),
// so Flow's own page could use it too; a separate extension page would fix that.
FD.folder = {
  pad: n => String(n).padStart(2, '0'),

  // Next free "<base>-NN.<ext>": any existing extension occupies a number, so nothing is overwritten.
  nextName(taken, base, ext) {
    const used = k => taken.some(t => t === k || t.startsWith(k + '.'));
    let n = 1;
    while (used(`${base}-${this.pad(n)}`)) n++;
    return `${base}-${this.pad(n)}.${ext}`;
  },

  async granted(rootName) {
    const h = await FD.db.getKV('saveRoot');
    return !!h && h.name === rootName && (await h.queryPermission({ mode: 'readwrite' })) === 'granted';
  },

  // Call from a click (Resume): Chrome only shows its folder picker / permission prompt on a user gesture.
  async ensure(rootName) {
    let h = await FD.db.getKV('saveRoot');
    if (h && h.name === rootName && (await h.requestPermission({ mode: 'readwrite' })) === 'granted') return;
    h = await window.showDirectoryPicker({ id: 'flowdeck-save-root', mode: 'readwrite' });
    if (h.name !== rootName) throw new Error(`Pick the folder named "${rootName}" (you picked "${h.name}").`);
    await FD.db.putKV('saveRoot', h);
  },

  // dirPath is relative to the picked root. Only the LAST folder is created, so a typo in a
  // product folder name fails loudly instead of creating a stray folder.
  async save(dirPath, base, ext, blob) {
    let dir = await FD.db.getKV('saveRoot');
    if (!dir) throw new Error('no save folder chosen');
    const segs = dirPath.split('/');
    for (const [i, seg] of segs.entries()) {
      dir = await dir.getDirectoryHandle(seg, { create: i === segs.length - 1 });
    }
    const taken = [];
    for await (const name of dir.keys()) taken.push(name);
    const name = this.nextName(taken, base, ext);
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(blob);
    await w.close();
    return `${dirPath}/${name}`;
  }
};
