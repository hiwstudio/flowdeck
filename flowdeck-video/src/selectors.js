globalThis.FDV = globalThis.FDV || {};

// ⚠ ALL Flow DOM selectors + locale text table live HERE and only here. (rev 2026-09-11)
// A Google UI reshuffle is a one-file patch: selfCheck() names the missing key,
// you fix the chain, done.
// Chain order per key: primary → aria/text → structural.
FDV.selectors = {
  chains: {
    promptInput: [
      'textarea#PINHOLE_TEXT_AREA_ELEMENT_ID',
      'textarea[placeholder*="create" i]',
      '[contenteditable="true"][role="textbox"]',
      // live flow.google.com 2026-09-11: the editor is a contenteditable div with NO role,
      // and an unrelated placeholder-less <textarea> exists — so this must come before 'textarea'.
      '[contenteditable="true"]',
      'textarea[placeholder]',
      'textarea'
    ],
    generateButton: [
      'button[aria-label="Start generation"]',
      // live Flow: arrow_forward icon button, aria-label "Start generation" (2026-09-11).
      // The actuator finds the arrow structurally within the prompt container first;
      // these chains are fallback only.
      'button[aria-label*="generate" i]',
      'button[aria-label*="generation" i]',
      // + text fallback below
    ],
    resultsContainer: [
      '[data-results]',
      'main'
    ],
    resultTile: [
      'img[src^="blob:"]',
      'img[src*="flow-content.google"]',
      'img[src*="googleusercontent"]',
      'main img'
    ]
  },

  // Reference images (live flow.google.com 2026-09-11). Labels and text, not class names.
  refs: {
    addIngredients: 'button[aria-label="Add ingredients to the prompt box"]',
    assetOption: '[role="option"]',               // uploaded Image or saved Character picker rows
    ingredient: 'img[alt="Ingredient image"], img[alt="Character ingredient image"]',
    characterIngredient: 'img[alt="Character ingredient image"]',
    ingredientRemoveLabel: 'Ingredient',           // aria-label of each attached reference's remove button
    pickerCloseLabel: 'Close',
    // lowercase substrings of a button's aria-label + text
    uploadMediaText: 'upload media',               // compact layout: aria-label; wide layout: button text
    addToPromptText: 'add to prompt',              // wide layout only; compact layout attaches on row click
    rightsAgreeText: 'i agree',
    rightsTitle: 'rights to use this image',
    uploadingText: 'uploading'
  },

  video: {
    controls: 'button, [role="button"], [role="tab"]',
    frameLabel: /^(?:\+\s*)?(?:(?:add|remove|replace|change)\s+)?(?:start|first)\s+frame$/i,
    endFrameLabel: /^(?:\+\s*)?(?:(?:add|remove|replace|change)\s+)?(?:end|last)\s+frame$/i,
    // Observed in flowdeck-log (4).json, 2026-10-04: compact Frames editor.
    // Short names are admitted ONLY with the exact swap-frames control present.
    shortStartLabel: /^start$/i,
    shortEndLabel: /^end$/i,
    swapFramesLabel: /^swap first and last frames$/i,
    framesMode: /^(?:frames|frames to video)$/i,
    textMode: /^(?:text to video)$/i,
    mediaMode: /^video$/i,
    thumbnail: 'img',
    settingsLabel: /^settings trigger$/i,
    readSettings(controls) {
      // Grounded in exported Flow controls (logs 18/20), not menu guesses.
      const matches=controls.filter(el=>this.settingsLabel.test(el.getAttribute('aria-label')||''));
      if(matches.length!==1) return {readable:false,reason:matches.length?'ambiguous settings summary':'missing settings summary'};
      const text=(matches[0].textContent||'').replace(/\s+/g,' ').trim();
      const unique=values=>[...new Set(values)];
      const durations=unique([...text.matchAll(/\b(4|6|8)\s*s\b/gi)].map(m=>Number(m[1])));
      const counts=unique([...text.matchAll(/\bx([1-4])\b/gi)].map(m=>Number(m[1])));
      const ratios=unique([...text.matchAll(/\bcrop_(16_9|9_16)\b|\b(16:9|9:16)\b/gi)].map(m=>(m[1]||m[2]).replace('_',':')));
      return {readable:/\bvideo\b/i.test(text)&&durations.length===1&&counts.length===1&&ratios.length===1,
        text:text.slice(0,140),durationSeconds:durations.length===1?durations[0]:null,
        outputsPerPrompt:counts.length===1?counts[0]:null,aspectRatio:ratios.length===1?ratios[0]:null};
    },
    // Observed live 2026-10-05: picker ASB preview = named grid tile URL;
    // grid img[data-media-id] UUID = attached Flow CDN /image/<UUID>.
    mediaIdImage: 'img[data-media-id]',
    mediaTile: 'flow-grid-tile-container',
    videoTile: 'flow-video-tile',
    // Log (8): generating videos can expose this component without any text.
    videoPending: 'flow-pending-tile',
    videoPoster: 'img[alt="Generated video thumbnail"]',
    viewerVideo: 'video[aria-label="Generated video"]',
    viewerVideoFallback: 'video',
    // Gallery Download can be direct or open the export-size chooser. The
    // earlier native recovery used Download media > 720p Original size.
    downloadMenuItems: '[role="menuitem"]',
    downloadMenuLabel: /^download(?:\s+media)?$/i,
    originalDownloadControls: '[role="menuitem"], button, [role="button"]',
    originalDownloadLabel: /^(?:(?:\d{3,4}p|4k)\s+)?original\s+size$/i,
    originalMenuLabel(el) {
      return this.menuLabel(el).replace(/^(?:file_download|get_app|download)\s*/i,'')
        .replace(/\s+/g,' ').trim();
    },
    menuLabel(el) {
      const aria=(el.getAttribute('aria-label')||'').trim();
      if(aria) return aria;
      return (el.innerText||el.textContent||'').replace(/\s+/g,' ').trim()
        .replace(/^(?:file_download|get_app|download)\s+(?=download\b)/i,'').trim();
    },
    gallery(root=document,{includePending=false}={}) {
      // Inspected live 2026-10-05. Images and editor/history thumbnails are
      // excluded. A poster is identity/provenance only, NEVER video payload.
      return [...root.querySelectorAll(this.mediaTile)].flatMap(tile=>{
        if(!tile.querySelector(this.videoTile)) return [];
        const poster=tile.querySelector(this.videoPoster);
        const title=tile.getAttribute('aria-label')||'';
        const source=poster?.currentSrc||poster?.src||'';
        const mediaId=this.mediaId(poster);
        const identity=mediaId?'media:'+mediaId:this.posterIdentity(source);
        // A completed card can gain a permanent media ID after its poster was
        // checkpointed. Keep BOTH exact identities; title/order are not aliases.
        const aliases=[...new Set([identity,source?this.posterIdentity(source):null].filter(Boolean))];
        return (source||includePending)?[{tile,title,identity,aliases,key:source?JSON.stringify([title,source]):null,ready:!!poster?.complete&&poster.naturalWidth>=200&&poster.naturalHeight>=200}]:[];
      });
    },
    resultAliases(item) {
      const aliases=[item.galleryIdentity||item.identity,...(item.galleryAliases||item.aliases||[])];
      // Existing 0.6.x records also carry the exact title+poster tuple. Recover
      // its poster alias, never use the title by itself or strip opaque tokens.
      try {
        const tuple=JSON.parse(item.galleryKey||item.key||'');
        if(Array.isArray(tuple)&&tuple.length===2&&typeof tuple[1]==='string'&&tuple[1])aliases.push(this.posterIdentity(tuple[1]));
      } catch { /* earlier non-JSON keys remain exact-key-only */ }
      // A CDN image UUID identifies the recorded poster. It is not a required
      // UUID for the MP4 payload; source bindings keep those resources separate.
      // Preserve old poster identities; opaque ASB proxies remain opaque.
      for(const alias of [...aliases]) if(typeof alias==='string'&&alias.startsWith('poster:')) {
        const id=this.mediaIdFromSource(alias.slice(7));
        if(id) aliases.push('media:'+id);
      }
      return [...new Set(aliases.filter(a=>typeof a==='string'&&a))];
    },
    resultMediaId(item) {
      const ids=[...new Set(this.resultAliases(item).filter(a=>a.startsWith('media:')).map(a=>this.validMediaId(a.slice(6))).filter(Boolean))];
      if(ids.length>1) throw new Error('Conflicting recorded video media IDs; no download');
      return ids[0]||null;
    },
    originalVideoId(source) {
      try {
        const u=new URL(source);
        if(u.protocol!=='https:'||u.hostname!=='flow-content.google'||u.port||u.username||u.password)return null;
        const match=u.pathname.match(/^\/video\/([^/]+)$/);
        return match?this.validMediaId(match[1]):null;
      } catch {return null;}
    },
    videoSourceAllowed(source) {
      try {
        const u=new URL(source);
        if(u.protocol==='blob:')return u.origin==='https://flow.google.com';
        return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
          (['flow.google.com','flow-content.google','storage.googleapis.com'].includes(u.hostname)||u.hostname.endsWith('.googleusercontent.com'));
      } catch {return false;}
    },
    videoSourceSummary(source) {
      try {
        const u=new URL(source);
        return {protocol:u.protocol,origin:u.origin,mediaId:this.originalVideoId(source),
          sourceShape:u.protocol==='blob:'?'blob':u.pathname.startsWith('/video/')?'video':u.pathname.startsWith('/asb/')?'asb':'other'};
      } catch {return {protocol:'unreadable',mediaId:null};}
    },
    matchesResult(handle,card) {
      const expected=this.resultAliases(handle),actual=this.resultAliases(card);
      const strong=list=>list.filter(a=>a.startsWith('media:')&&this.validMediaId(a.slice(6)));
      const oldIds=strong(expected),newIds=strong(actual);
      if(oldIds.length>1)throw new Error('Conflicting recorded video media IDs; no download');
      if(newIds.length>1)throw new Error('Conflicting current video media IDs; no download');
      // A shared/stale poster can NEVER override a contradictory permanent ID.
      if(oldIds.length&&newIds.length&&!oldIds.some(id=>newIds.includes(id)))return false;
      if(expected.length)return expected.some(alias=>actual.includes(alias));
      return !!handle.galleryKey&&card.key===handle.galleryKey;
    },
    identitySummary(value) {
      const text=String(value||'');let hash=2166136261;
      for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
      const result={kind:text.startsWith('media:')?'media-id':text.startsWith('poster:')?'poster':'other',fingerprint:(hash>>>0).toString(16).padStart(8,'0'),length:text.length};
      if(text.startsWith('media:')&&this.validMediaId(text.slice(6)))result.mediaId=text.slice(6);
      if(text.startsWith('poster:'))try{const u=new URL(text.slice(7));result.origin=u.origin;result.sourceShape=u.pathname.startsWith('/asb/')?'asb':u.pathname.startsWith('/image/')?'image':'other';}catch{}
      // Fingerprints are diagnostics only, never used to associate a download.
      return result;
    },
    posterIdentity(source) {
      if(!source)return null;
      try {
        const u=new URL(source);
        // Only well-defined authorization parameters are volatile. Retain
        // unknown parameters: they may identify different media. Titles and
        // DOM nodes are not asset identities. Never decode opaque ASB tokens.
        for(const key of [...u.searchParams.keys()]) {
          if(/^(?:authuser|Signature|Expires|GoogleAccessId|X-Goog-Algorithm|X-Goog-Credential|X-Goog-Date|X-Goog-Expires|X-Goog-SignedHeaders|X-Goog-Signature)$/i.test(key))u.searchParams.delete(key);
        }
        u.hash='';u.searchParams.sort();
        return 'poster:'+u.href;
      } catch {return 'poster:'+source;}
    },
    validMediaId(value) {
      return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value||'') ? value.toLowerCase() : null;
    },
    mediaIdFromSource(source) {
      try {
        const u=new URL(source);
        if(u.protocol!=='https:'||u.hostname!=='flow-content.google'||u.port||u.username||u.password) return null;
        const match=u.pathname.match(/^\/image\/([^/]+)$/);
        return match ? this.validMediaId(match[1]) : null;
      } catch {return null;}
    },
    mediaId(image) {
      const attr=this.validMediaId(image?.getAttribute('data-media-id'));
      const source=this.mediaIdFromSource(image?.currentSrc||image?.src||'');
      if(attr&&source&&attr!==source) throw new Error('Conflicting Flow image media IDs; no generation.');
      return attr||source;
    },
    selectedMediaId(image,name,root=document) {
      const source=image?.currentSrc||image?.src||'';
      const direct=this.mediaId(image);
      const ids=new Set(direct?[direct]:[]);
      // Never use a nearest image, loose filename substring or ASB token guess.
      // A fallback must have BOTH the exact picker URL and exact tile filename.
      for(const candidate of root.querySelectorAll(this.mediaIdImage)) {
        if((candidate.currentSrc||candidate.src||'')!==source) continue;
        if(candidate.closest(this.mediaTile)?.getAttribute('aria-label')!==name) continue;
        const id=this.mediaId(candidate);
        if(id) ids.add(id);
      }
      if(ids.size>1) throw new Error('Ambiguous named Flow asset identity; no generation.');
      return [...ids][0]||null;
    },
    label(el) {
      return (el.getAttribute('aria-label') || el.textContent || '').replace(/(?:add_photo_alternate|photo_library|videocam|movie|arrow_drop_down|expand_more|image|add)/g, ' ').replace(/\s+/g,' ').trim();
    },
    visibleControls(root) {
      return [...root.querySelectorAll(this.controls)].filter(el=>el.getClientRects().length>0);
    },
    compactFrames(root) {
      return this.visibleControls(root).filter(el=>this.swapFramesLabel.test(this.label(el))).length===1;
    },
    slot(root, end = false) {
      const re = end ? this.endFrameLabel : this.frameLabel;
      const short = end ? this.shortEndLabel : this.shortStartLabel;
      const compact = this.compactFrames(root);
      const controls = this.visibleControls(root);
      const matches = controls.filter(el=>re.test(this.label(el))||(compact&&short.test(this.label(el))));
      // Live Flow renames an occupied frame to "Image ingredient". Admit it
      // only in the semantically anchored Start / Swap / End triplet, never
      // as a generic ingredient or an arbitrary image elsewhere on the page.
      if (compact) {
        const i = controls.findIndex(el=>this.swapFramesLabel.test(this.label(el)));
        // Slot identity is semantic/structural, not thumbnail readiness. Flow
        // changes Start to Image ingredient before its preview has decoded.
        // Image content is verified separately; an occupied label never proves
        // the correct frame, and is admitted only inside this exact triplet.
        const occupied = el => !!el && /^image ingredient$/i.test((el.getAttribute('aria-label')||el.textContent||'').trim());
        const first = controls[i-1], last = controls[i+1];
        const firstValid = first && (this.frameLabel.test(this.label(first))||this.shortStartLabel.test(this.label(first))||occupied(first));
        const lastValid = last && (this.endFrameLabel.test(this.label(last))||this.shortEndLabel.test(this.label(last))||occupied(last));
        const candidate = end ? last : first;
        if (firstValid && lastValid && occupied(candidate) && !matches.includes(candidate)) matches.push(candidate);
      }
      return matches.length===1 ? matches[0] : null;
    }
  },

  // Text fallback for keys whose chains may all miss (locale-sensitive, last resort).
  textFallbacks: {
    generateButton: ['generate image', 'generate video', 'start generation', 'generate', 'generieren']
  },

  // Terminal-state locale strings — fallback ONLY; structural signals are checked first
  // (completion-detector.js). Lowercase substrings.
  terminalText: {
    quota: ['out of credits', 'no credits', 'credit limit', 'daily limit', 'quota', 'limit reached', 'try again tomorrow'],
    rejection: ["can't generate", 'cannot generate', 'unable to generate', 'violat', 'policy', 'not able to help', 'blocked'],
    // Flow's per-generation failure ("Oops, something went wrong!") → transient retry.
    genError: ['something went wrong', 'oops', 'please try again', 'generation failed']
  },

  find(key, root = document) {
    for (const sel of this.chains[key] || []) {
      try {
        const el = [...root.querySelectorAll(sel)].find(e => e.getClientRects().length > 0);
        if (el) return el;
      } catch { /* bad selector in chain — skip */ }
    }
    const texts = this.textFallbacks[key];
    if (texts) {
      for (const b of root.querySelectorAll('button')) {
        const t = (b.textContent || '').trim().toLowerCase();
        if (t && texts.some(x => t === x || t.includes(x))) return b;
      }
    }
    return null;
  },

  findAll(key, root = document) {
    for (const sel of this.chains[key] || []) {
      try {
        const els = root.querySelectorAll(sel);
        if (els.length) return [...els];
      } catch { /* skip */ }
    }
    return [];
  },

  // Result tiles: EVERY <img> on the page, deduped. We cannot assume Flow's generated
  // images match a narrow selector (host/container vary), so we return the superset and
  // let the detector isolate the real generation via (a) snapshot-diff AFTER the prior
  // generation settled and (b) the completion gate (fully rendered + size/src stable).
  // Those two gates are what make the broad scan safe — a narrow selector that misses
  // the generation is far worse (detection sees nothing → timeout → no save).
  resultTiles(root = document) {
    try { return [...root.querySelectorAll('img')]; } catch { return []; }
  }
};
