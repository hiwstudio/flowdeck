// Cold debugger attach must reflow the viewport BEFORE targets are measured.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const source = fs.readFileSync(path.join(__dirname, '..', 'src/content/actuator/flow-actuator.js'), 'utf8');

async function scenario({cold = true, blocked = false, reattach = false, unstable = false, code = source} = {}) {
  let clock = 0, connected = !cold, picker = false, attached = 0, generated = 0, focused = false;
  let layoutAt = cold ? Infinity : -Infinity, shifted = !cold, width = 900, height = 900;
  const calls = [], measurements = [];
  const element = (text, x, aria = null) => ({
    textContent:text, offsetParent:{}, disabled:false, scrollIntoView() {}, getClientRects:() => [{}],
    getAttribute:k => k === 'aria-label' ? aria : null,
    getBoundingClientRect:() => {measurements.push({x, connected, shifted}); return {x, y:height - 100, width:10, height:10};}
  });
  const add = element('add', 10), upload = element('Upload media', 20), mara = element('Mara Character', 30);
  const generate = element('arrow_forward', 90, 'Start generation');
  const scope = {parentElement:null, querySelector:() => generate, querySelectorAll:() => [generate]};
  const input = {tagName:'DIV', isContentEditable:true, textContent:'', parentElement:scope, scrollIntoView() {}, closest:() => null, focus() {focused = true;}};
  class FakeDate extends Date {static now() {return clock;}}
  const ctx = vm.createContext({Date:FakeDate, setTimeout:(fn, ms) => {
    clock += ms;
    if (clock >= layoutAt) {height = 850; shifted = true;}
    if (unstable && connected) height = Math.floor(clock / 100) % 2 ? 840 : 850;
    ctx.innerHeight = height;
    fn(); return 0;
  }});
  ctx.globalThis = ctx; ctx.innerWidth = width; ctx.innerHeight = height;
  ctx.location = {pathname:'/project/pilot'};
  ctx.document = {
    querySelector:s => s === 'add' ? add : s === 'ingredients' && attached ? {} : null,
    querySelectorAll:s => s === 'options' ? picker ? [mara] : [] : s === 'ingredients' || s === 'characters' ? Array(attached).fill({}) : s === 'button' ? [generate, ...(picker ? [upload] : [add])] : []
  };
  ctx.FD = {
    selectors:{refs:{addIngredients:'add',assetOption:'options',ingredient:'ingredients',characterIngredient:'characters',uploadMediaText:'upload media'},find:key => key === 'promptInput' ? input : generate},
    detector:{awaitSettled:async () => {}, snapshot:() => ({count:generated})},logger:{log() {}},
    bus:{send:async (type, payload) => {
      calls.push({type, ...payload});
      if (type === 'TRUSTED_PREPARE') {
        if (blocked) return {ok:false,error:'debugger blocked'};
        const fresh = !connected;
        if (fresh) {connected = true; shifted = false; layoutAt = clock + 200;}
        return {ok:true,attachedFresh:fresh};
      }
      if (type === 'TRUSTED_CLICK') {
        // Old path attaches only after its caller already measured coordinates.
        if (!connected) {connected = true; height = 850; ctx.innerHeight = height; shifted = true;}
        if (payload.y !== height - 95) return {ok:true}; // first click missed
        if (payload.x === 15) picker = true;
        if (payload.x === 35) {attached++; picker = false;}
        if (payload.x === 95) {generated++; input.textContent = '';}
      }
      if (type === 'TRUSTED_TYPE') {
        assert.ok(focused); input.textContent = payload.text;
        if (reattach) {connected = false; shifted = false; layoutAt = Infinity;}
      }
      return {ok:true};
    }}
  };
  vm.runInContext(code, ctx);
  const run = () => ctx.FD.actuator.submitPrompt({text:'Cold start image', characters:['Mara'],flowProjectId:'pilot'});
  if (blocked || unstable) {
    await assert.rejects(run(), blocked ? /debugger blocked/ : /viewport did not settle/);
    assert.ok(!calls.some(c => c.type === 'TRUSTED_CLICK' || c.type === 'TRUSTED_TYPE'), 'preflight failure must send no input');
  } else if (code !== source) {
    await assert.rejects(run(), /asset picker to open/);
    assert.strictEqual(generated, 0, 'old cold path reproducibly misses first click');
  } else {
    await run();
    assert.strictEqual(attached, 1); assert.strictEqual(generated, 1);
    assert.ok(measurements.every(m => m.connected && m.shifted), 'all clicks measured only after attach/reflow');
    assert.strictEqual(calls.filter(c => c.type === 'TRUSTED_CLICK' && c.x === 95).length, 1, 'never blindly retry generation');
  }
}

(async () => {
  // A negative control demonstrates this mock fails without the readiness step.
  const oldOrdering = source.replace(/await prepareInput\(\);/g, '');
  await scenario({code:oldOrdering});
  await scenario();
  await scenario({cold:false});
  await scenario({reattach:true});
  await scenario({blocked:true});
  await scenario({unstable:true});
  console.log('test_cold_start: old-order reproduction, cold/warm/re-attach, blocked/unstable and single-submit passed');
})().catch(error => {console.error(error);process.exitCode = 1;});
