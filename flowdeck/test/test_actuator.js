// Regression for the live 2026-10-02 failure: Clear prompt was clicked as submit.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

async function scenario(includeGenerate, pathname='/project/9fde96ca-8405-49c9-9613-d3fb0bfe00c6') {
  const calls = [];
  const button = (aria, text, x) => ({
    textContent: text, disabled: false, offsetParent: {},
    getAttribute: k => k === 'aria-label' ? aria : null,
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({x, y: 100, width: 30, height: 30})
  });
  const clear = button('Clear prompt', 'close', 10);
  const generate = button('Start generation', 'arrow_forward', 90);
  const buttons = includeGenerate ? [clear, generate] : [clear];
  const outer = {
    parentElement: null,
    querySelector: sel => sel === 'button[aria-label="Start generation"]' && includeGenerate ? generate : null,
    querySelectorAll: () => buttons
  };
  const inner = { parentElement: outer, querySelector: () => null };
  const input = {
    parentElement: inner, tagName: 'DIV', isContentEditable: true, textContent: '',
    closest: () => null, scrollIntoView() {}, focus() {}
  };
  let clock = 0;
  class FastDate extends Date { static now() { clock += 11000; return clock; } }
  const ctx = vm.createContext({Date: FastDate, setTimeout: fn => {fn(); return 0;}});
  ctx.globalThis = ctx;
  ctx.document = outer;
  ctx.location = {pathname};
  ctx.FD = {
    selectors: {refs: {ingredient:'ingredients'}, find: key => key === 'promptInput' ? input : includeGenerate ? generate : null},
    bus: {send: async (type, payload) => {calls.push({type, ...payload}); if(type === 'TRUSTED_TYPE') input.textContent = payload.text; return {ok:true};}},
    detector: {awaitSettled: async () => true, snapshot: () => ({count:0})},
    logger: {log() {}}
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'actuator', 'flow-actuator.js'), 'utf8'), ctx);
  if (includeGenerate) {
    await ctx.FD.actuator.submitPrompt({text:'A test image', flowProjectId:'another-project'});
    assert.deepStrictEqual(calls.filter(c => c.type === 'TRUSTED_CLICK'), [{type:'TRUSTED_CLICK', x:105, y:115}]);
  } else {
    await assert.rejects(ctx.FD.actuator.submitPrompt({text:'A test image'}), /Start generation button/);
    assert.ok(!calls.some(c => c.type === 'TRUSTED_CLICK' || c.type === 'TRUSTED_ENTER'), 'missing submit must pause, never click Clear or fire Enter');
  }
}

(async () => {
  await scenario(true);
  await scenario(true,'/u/2/project/current-project');
  await scenario(false);
  console.log('test_actuator: generation control regression passed');
})().catch(e => {console.error(e); process.exitCode = 1;});
