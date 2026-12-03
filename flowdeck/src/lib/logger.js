globalThis.FD = globalThis.FD || {};

// Append-only session log + export (JSON bundle with results manifest, or CSV of events).
FD.logger = {
  log(event, fields = {}) {
    FD.db.addLog({ ts: Date.now(), event, ...fields }).catch(() => {});
  },

  async exportJson(job, prompts) {
    const logs = await FD.db.allLogs();
    const manifest = prompts.map(p => ({
      id: p.id, filename: p.filename, status: p.status,
      imagePath: p.imagePath, attempts: p.attempts, errorType: p.errorType
    }));
    this.log('export', { detail: 'json' });
    return JSON.stringify({ extension: 'FLOWDECK', version: FD.version, exportedAt: new Date().toISOString(), job, manifest, logs }, null, 2);
  },

  async exportCsv() {
    const logs = await FD.db.allLogs();
    const esc = v => v == null ? '' :
      '"' + String(typeof v === 'object' ? JSON.stringify(v) : v).replace(/"/g, '""') + '"';
    this.log('export', { detail: 'csv' });
    return ['ts,event,promptId,attempt,detail',
      ...logs.map(l => [new Date(l.ts).toISOString(), l.event, l.promptId, l.attempt, l.detail].map(esc).join(','))
    ].join('\n');
  }
};
