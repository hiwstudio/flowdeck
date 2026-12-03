// Native Character rows can arrive after Image rows in Flow's asset picker.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

async function scenario({ delay = 0, missing = false, duplicate = false, wide = false, pathname='/project/pilot', omitProjectId=false } = {}) {
  let clock = 0, picker = false, openedAt = 0, attached = 0, generated = 0;
  const calls = [], logs = [];
  const el = (text, x, aria = null) => ({
    textContent: text, disabled: false, offsetParent: {},
    getAttribute: k => k === 'aria-label' ? aria : null,
    getClientRects: () => [{}], scrollIntoView() {},
    getBoundingClientRect: () => ({x, y: 100, width: 10, height: 10})
  });
  const add = el('add', 10, 'Add ingredients to the prompt box');
  const upload = el('Upload media', 20);
  const image = el('Mara Image', 30);
  const decoy = el('Mara v2 Character', 40);
  const mara = el('Mara\n Character', 50);
  const twin = el('Mara Character', 60);
  const addToPrompt = el('Add to prompt', 70);
  const close = el('close', 80, 'Close');
  const generate = el('arrow_forward', 90, 'Start generation');
  const rows = () => !picker ? [] : [image, decoy, ...(!missing && clock - openedAt >= delay ? (duplicate ? [mara, twin] : [mara]) : [])];
  const scope = {
    parentElement: null,
    querySelector: () => generate,
    querySelectorAll: () => [generate]
  };
  const input = {parentElement: scope, tagName:'DIV', isContentEditable:true, textContent:'', scrollIntoView() {}, focus() {}, closest: () => null};
  class FakeDate extends Date {static now() {return clock;}}
  const ctx = vm.createContext({Date:FakeDate, setTimeout: (fn, ms) => {clock += ms; fn(); return 0;}});
  ctx.globalThis = ctx;
  ctx.location = {pathname};
  ctx.document = {
    body:{innerText:''},
    querySelector: selector => selector === 'add' ? add : selector === 'ingredients' && attached ? {} : null,
    querySelectorAll: selector => selector === 'options' ? rows() : selector === 'ingredients' || selector === 'characters' ? Array(attached).fill({}) : selector === 'button' ? [generate, ...(picker ? [upload, close, ...(wide ? [addToPrompt] : [])] : [add])] : []
  };
  ctx.FD = {
    selectors:{refs:{addIngredients:'add', assetOption:'options', ingredient:'ingredients', characterIngredient:'characters', uploadMediaText:'upload media', addToPromptText:'add to prompt', pickerCloseLabel:'Close'}, find:key => key === 'promptInput' ? input : generate},
    detector:{awaitSettled:async () => {}, snapshot: () => ({count:generated})},
    logger:{log:(event, data) => logs.push({event, data})},
    bus:{send:async (type, payload) => {
      calls.push({type, ...payload});
      if (type === 'TRUSTED_TYPE') input.textContent = payload.text;
      if (type === 'TRUSTED_CLICK') {
        if (payload.x === 15) {picker = true; openedAt = clock;}
        if (payload.x === 55 && !wide) {attached++; picker = false;}
        if (payload.x === 75 && wide) attached++;
        if (payload.x === 85) picker = false;
        if (payload.x === 95) {generated++; input.textContent = '';}
      }
      return {ok:true};
    }}
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'actuator', 'flow-actuator.js'), 'utf8'), ctx);
  const run = () => ctx.FD.actuator.submitPrompt({text:'A character test', characters:['Mara'], ...(omitProjectId?{}:{flowProjectId:'pilot'})});
  if (missing || duplicate) {
    await assert.rejects(run(), missing ? /found 0 after waiting 15s/ : /found 2/);
    assert.strictEqual(attached, 0);
    assert.strictEqual(generated, 0);
    assert.ok(!calls.some(c => c.type === 'TRUSTED_TYPE'), 'failed lookup must stop before typing');
    assert.ok(!calls.some(c => c.type === 'TRUSTED_CLICK' && [35,45,55,65,75,95].includes(c.x)), 'never select a decoy/ambiguous asset or generate');
    if (missing) {
      assert.ok(clock >= 15000 && clock < 16000, 'missing Character must have a bounded wait');
      assert.ok(logs.some(l => l.event === 'native_character_lookup_failed'));
    }
  } else {
    await run();
    assert.strictEqual(attached, 1);
    assert.strictEqual(generated, 1, 'submit only once');
    assert.ok(calls.some(c => c.type === 'TRUSTED_CLICK' && c.x === 55), 'select exact Mara, not Mara Image or Mara v2');
    assert.ok(logs.some(l => l.event === 'native_character_attached' && l.data.detail === 'Mara'));
  }
}

(async () => {
  await scenario();
  await scenario({delay:1500});
  await scenario({delay:1500, wide:true});
  await scenario({missing:true});
  await scenario({duplicate:true});
  await scenario({pathname:'/project/another-project'});
  await scenario({pathname:'/u/2/project/another-project'});
  await scenario({pathname:'/u/2/project/another-project',omitProjectId:true});
  await scenario({pathname:'/u/2/project/another-project',omitProjectId:true,missing:true});
  console.log('test_native_character: immediate/delayed/wide/exact/missing/duplicate checks passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
