globalThis.FD = globalThis.FD || {};

// ⚠ ALL Flow DOM selectors + locale text table live HERE and only here. (rev 2026-09-11)
// A Google UI reshuffle is a one-file patch: selfCheck() names the missing key,
// you fix the chain, done.
// Chain order per key: primary → aria/text → structural.
FD.selectors = {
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

  // Keep the broad image scan, excluding known reference/picker content and
  // video posters. No required image shape, CDN host or generated-image label.
  // The detector snapshots all existing image sources before Generate.
  resultTiles(root = document) {
    try { return [...root.querySelectorAll('img')].filter(img =>
      !/^(?:Ingredient image|Character ingredient image|Generated video thumbnail|Video thumbnail)$/i.test((img.alt || '').trim()) &&
      !img.closest('flow-video-tile,[role="dialog"],[role="listbox"]'));
    } catch { return []; }
  }
};
