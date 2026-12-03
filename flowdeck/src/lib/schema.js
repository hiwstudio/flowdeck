globalThis.FD = globalThis.FD || {};

// JSON validation (dry run) + reconciling reload. Pure functions, no chrome APIs.
FD.schema = {
  DEFAULTS: { interPromptDelayMs: 6000, retries: 1, timeoutMs: 120000 },

  validate(json) {
    const errors = [];
    if (!json || typeof json !== 'object') return { ok: false, errors: ['input is not a JSON object'] };
    if (![2, 3].includes(json.schemaVersion)) errors.push('schemaVersion must be 2 or 3');

    const seg = /^[A-Za-z0-9._ -]+$/;
    const safeSeg = s => seg.test(s) && !/^\.+$/.test(s);
    const p = json.project;
    if (p?.mediaType !== undefined && p.mediaType !== 'image') {
      errors.push('This FlowDeck version is image-only. Load an image-job JSON.');
    }
    if (!p || typeof p !== 'object') {
      errors.push('project is required');
    } else {
      if (typeof p.name !== 'string' || !p.name.trim()) errors.push('project.name required');
      if (p.flowProjectId !== undefined && (typeof p.flowProjectId !== 'string' || !/^[a-f0-9-]{36}$/i.test(p.flowProjectId))) {
        errors.push('project.flowProjectId must be the UUID from the Flow project URL');
      }
      const f = p.outputFolder;
      if (typeof f !== 'string' || !f.trim() || f.includes('\\') || f.startsWith('/') || f.includes(':') ||
          !f.split('/').every(safeSeg)) {
        errors.push('project.outputFolder must be a safe relative path (no traversal, no absolute paths)');
      }
      // Optional legacy metadata. Flow's current setting determines the batch.
      if (p.outputsPerPrompt !== undefined && ![1, 2, 3, 4].includes(p.outputsPerPrompt)) {
        errors.push('project.outputsPerPrompt must be 1, 2, 3 or 4');
      }
      // Name of the folder the user picks once; prompts' saveDir paths are inside it.
      if (p.saveRoot !== undefined && (typeof p.saveRoot !== 'string' || !safeSeg(p.saveRoot))) {
        errors.push('project.saveRoot must be a plain folder name');
      }
    }

    if (!Array.isArray(json.prompts) || json.prompts.length === 0) {
      errors.push('prompts must be a non-empty array');
    } else {
      const ids = new Set(), files = new Set(), referenceOutputs = new Map();
      json.prompts.forEach((pr, i) => {
        const tag = `prompt[${i}]${pr && pr.id ? ` (${pr.id})` : ''}`;
        if (!pr || typeof pr.id !== 'string' || !pr.id.trim()) errors.push(`${tag}: missing id`);
        else if (ids.has(pr.id)) errors.push(`${tag}: duplicate id "${pr.id}"`);
        else ids.add(pr.id);
        if (!pr || typeof pr.filename !== 'string' || !/^[A-Za-z0-9._-]+$/.test(pr.filename) || /^\.+$/.test(pr.filename)) {
          errors.push(`${tag}: filename must use safe characters (A-Z a-z 0-9 . _ -)`);
        } else if (files.has(pr.filename)) errors.push(`${tag}: duplicate filename "${pr.filename}"`);
        else files.add(pr.filename);
        if (!pr || typeof pr.prompt !== 'string' || !pr.prompt.trim()) errors.push(`${tag}: empty prompt`);
        if (pr && pr.characters !== undefined) {
          if (!Array.isArray(pr.characters) || !pr.characters.every(n => typeof n === 'string' && n.trim() === n && n.length > 0 && n.length <= 80) || new Set(pr.characters).size !== pr.characters.length) {
            errors.push(`${tag}: characters must be an array of distinct saved Character names`);
          }
          if (Array.isArray(pr.characters) && pr.characters.length && json.schemaVersion !== 3) errors.push(`${tag}: native characters require schemaVersion 3 (FlowDeck 0.4.0+)`);
        }
        if (pr && pr.referenceOutputId !== undefined) {
          if (typeof pr.referenceOutputId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(pr.referenceOutputId) || /^\.+$/.test(pr.referenceOutputId)) {
            errors.push(`${tag}: referenceOutputId must use safe characters (A-Z a-z 0-9 . _ -)`);
          } else if (referenceOutputs.has(pr.referenceOutputId)) {
            errors.push(`${tag}: duplicate referenceOutputId "${pr.referenceOutputId}"`);
          } else referenceOutputs.set(pr.referenceOutputId, i);
        }
        if (pr && pr.reviewAfter !== undefined && typeof pr.reviewAfter !== 'boolean') {
          errors.push(`${tag}: reviewAfter must be true or false`);
        }
        if (pr && pr.reviewAfter === true && !pr.referenceOutputId) {
          errors.push(`${tag}: reviewAfter needs referenceOutputId`);
        }
        if (pr && pr.referencesFrom !== undefined) {
          if (!Array.isArray(pr.referencesFrom) || !pr.referencesFrom.every(id =>
            typeof id === 'string' && /^[A-Za-z0-9._-]+$/.test(id) && !/^\.+$/.test(id))) {
            errors.push(`${tag}: referencesFrom must be an array of safe referenceOutputId values`);
          } else if (new Set(pr.referencesFrom).size !== pr.referencesFrom.length) {
            errors.push(`${tag}: referencesFrom must not contain duplicates`);
          }
        }
        if (pr && pr.references !== undefined) {
          // Absolute paths: the worker hands them to Chrome's file input as-is.
          if (!Array.isArray(pr.references) || !pr.references.every(r =>
            typeof r === 'string' && /^([A-Za-z]:[\\/]|\/)/.test(r) && /\.(png|jpe?g|webp)$/i.test(r))) {
            errors.push(`${tag}: references must be absolute paths to .png/.jpg/.webp files`);
          } else {
            // Flow's picker lists uploads by file name only, so names must be unique within a prompt.
            const names = pr.references.map(r => r.split(/[\\/]/).pop());
            if (new Set(names).size !== names.length) errors.push(`${tag}: references need distinct file names`);
          }
        }
        if (pr && (pr.saveDir !== undefined || pr.saveName !== undefined)) {
          if (!p || typeof p.saveRoot !== 'string') errors.push(`${tag}: saveDir needs project.saveRoot`);
          if (typeof pr.saveDir !== 'string' || !pr.saveDir.split('/').every(safeSeg)) {
            errors.push(`${tag}: saveDir must be a relative folder path inside project.saveRoot`);
          }
          if (typeof pr.saveName !== 'string' || !/^[A-Za-z0-9._-]+$/.test(pr.saveName) || /^\.+$/.test(pr.saveName)) {
            errors.push(`${tag}: saveName must use safe characters (A-Z a-z 0-9 . _ -)`);
          }
        }
        if (pr && pr.referenceOutputId && pr.saveDir !== undefined) {
          errors.push(`${tag}: reference outputs must use Downloads (omit saveDir) so later prompts can upload the generated image`);
        }
      });

      json.prompts.forEach((pr, i) => {
        if (!pr || !Array.isArray(pr.referencesFrom)) return;
        for (const refId of pr.referencesFrom) {
          if (!referenceOutputs.has(refId)) errors.push(`prompt[${i}] (${pr.id || 'unknown'}): referencesFrom "${refId}" has no referenceOutputId`);
          else if (referenceOutputs.get(refId) >= i) errors.push(`prompt[${i}] (${pr.id || 'unknown'}): referencesFrom "${refId}" must point to an earlier prompt`);
        }
      });
      // When Flow produces multiple seed variations, save them all and use the
      // first saved image as the referenceOutputId for dependent prompts.
    }
    return { ok: errors.length === 0, errors };
  },

  freshRecord(pr, seq) {
    return {
      id: pr.id, filename: pr.filename, prompt: pr.prompt, references: pr.references || [],
      characters: pr.characters || [],
      referenceOutputId: pr.referenceOutputId || null,
      referencesFrom: pr.referencesFrom || [],
      reviewAfter: pr.reviewAfter === true,
      referencePath: null,
      saveDir: pr.saveDir || null, saveName: pr.saveName || null, seq,
      status: 'pending', attempts: 0, errorType: null, errorDetail: null,
      imagePath: null, startedAt: null, finishedAt: null, archived: false
    };
  },

  // Diff a reloaded JSON (same project.name) against existing records, by prompt id.
  // Changed prompt text OR changed references reset the prompt: either one changes the image.
  reconcile(json, records, { resetAll = false } = {}) {
    const byId = new Map(records.map(r => [r.id, r]));
    const stats = { kept: 0, reset: 0, added: 0, archived: 0 };
    const updated = [];
    const seen = new Set();
    const refsKey = x => JSON.stringify({
      references: x.references || [],
      characters: x.characters || [],
      referencesFrom: x.referencesFrom || [],
      referenceOutputId: x.referenceOutputId || null,
      reviewAfter: x.reviewAfter === true
    });
    const changed = new Set();
    for (const pr of json.prompts) {
      const ex = byId.get(pr.id);
      if (resetAll || !ex || ex.prompt !== pr.prompt || refsKey(ex) !== refsKey(pr)) changed.add(pr.id);
    }
    const outputOwners = new Map(json.prompts.filter(pr => pr.referenceOutputId).map(pr => [pr.referenceOutputId, pr.id]));
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const pr of json.prompts) {
        if (!changed.has(pr.id) && (pr.referencesFrom || []).some(refId => changed.has(outputOwners.get(refId)))) {
          changed.add(pr.id);
          expanded = true;
        }
      }
    }
    json.prompts.forEach((pr, i) => {
      seen.add(pr.id);
      const ex = byId.get(pr.id);
      if (!ex) { updated.push(this.freshRecord(pr, i)); stats.added++; }
      else if (changed.has(pr.id)) { updated.push(this.freshRecord(pr, i)); stats.reset++; }
      else {
        updated.push({ ...ex, filename: pr.filename, saveDir: pr.saveDir || null, saveName: pr.saveName || null,
          referenceOutputId: pr.referenceOutputId || null, referencesFrom: pr.referencesFrom || [],
          reviewAfter: pr.reviewAfter === true, seq: i, archived: false });
        stats.kept++;
      }
    });
    let seq = json.prompts.length;
    for (const r of records) {
      if (!seen.has(r.id)) { updated.push({ ...r, seq: seq++, archived: true }); stats.archived++; }
    }
    return { updated, stats };
  }
};
