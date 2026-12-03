// Regression for live 2026-11-24: Flow's "What's new" backdrop swallowed every trusted click.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function run({ covered, agentText = 'spark_off', disabled = false }) {
  const gen = { getBoundingClientRect: () => ({ x: 0, y: 0, width: 10, height: 10 }), contains: e => e === gen };
  const backdrop = { contains: () => false };
  const wrapper = { contains: e => e === gen }; // disabled button: hit lands on its own wrapper
  const dialog = { getAttribute: k => (k === 'aria-label' ? "What's new" : null), innerText: '' };
  const agent = { getAttribute: () => null, textContent: agentText };
  const ctx = vm.createContext({ setTimeout });
  ctx.globalThis = ctx;
  ctx.document = {
    elementFromPoint: () => (covered ? backdrop : disabled ? wrapper : gen),
    querySelector: sel => (sel === '[role="dialog"]' ? (covered ? dialog : null) : sel.includes('Flow Agent') ? agent : null)
  };
  ctx.FD = { selectors: { refs: {}, find: () => gen }, bus: {}, logger: { log() {} } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'actuator', 'flow-actuator.js'), 'utf8'), ctx);
  return ctx.FD.actuator.selfCheck();
}

assert.ok(run({ covered: false }).ok, 'clear page passes');
assert.ok(run({ covered: false, disabled: true }).ok, 'disabled Start generation (empty prompt) is not a popup');
const blocked = run({ covered: true });
assert.ok(!blocked.ok && /What's new/.test(blocked.problems[0]), 'popup over the prompt box is named and blocks the run');
assert.ok(!run({ covered: false, agentText: 'spark' }).ok, 'Flow Agent switch on blocks the run');
console.log('popup guard ok');

// Live 2026-11-24: tiles are =s512-rw previews; captures must request the =s0 original.
{
  const ctx = vm.createContext({ setTimeout });
  ctx.globalThis = ctx; ctx.document = {};
  let fetched = null;
  ctx.fetch = async u => { fetched = u; return { ok: true, blob: async () => ({ size: 1, type: 'image/jpeg' }) }; };
  ctx.FD = { selectors: { refs: {} }, bus: {}, logger: { log() {} } };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'actuator', 'flow-actuator.js'), 'utf8'), ctx);
  ctx.FD.actuator.captureImage({ tagName: 'IMG', currentSrc: 'https://flow.google.com/asb/ABC=s512-rw', naturalWidth: 286, naturalHeight: 512 })
    .then(r => { assert.equal(fetched, 'https://flow.google.com/asb/ABC=s0'); assert.equal(r.directUrl, fetched); assert.equal(r.ext, 'jpg'); console.log('original capture ok'); });
}
