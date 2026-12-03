const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const source = fs.readFileSync(path.join(__dirname, '..', 'src/background/service-worker.js'), 'utf8');

function worker({blocked = false} = {}) {
  const listeners = [], commands = []; let attaches = 0, onDetach;
  const noop = {addListener() {}};
  const chrome = {
    action:{onClicked:noop}, downloads:{onChanged:noop}, alarms:{onAlarm:noop},
    runtime:{onMessage:{addListener:fn => listeners.push(fn)},onInstalled:noop,onStartup:noop},
    debugger:{onDetach:{addListener:fn => {onDetach = fn;}},
      attach:async () => {attaches++; if (blocked) throw new Error('another debugger');},
      sendCommand:async (target, method, params) => {commands.push({target,method,params});return {};}
    }
  };
  vm.runInNewContext(source, {chrome,console,setTimeout,clearTimeout});
  const prepare = (tabId = 7) => new Promise(resolve => {
    let handled = false;
    for (const fn of listeners) if (fn({type:'TRUSTED_PREPARE'}, {tab:{id:tabId}}, resolve) === true) handled = true;
    assert.ok(handled, 'worker must acknowledge readiness messages');
  });
  return {prepare,commands,attaches:() => attaches,detach:() => onDetach({tabId:7})};
}

(async () => {
  const w = worker();
  assert.strictEqual((await w.prepare()).attachedFresh, true);
  assert.strictEqual((await w.prepare()).attachedFresh, false);
  assert.strictEqual(w.attaches(), 1);
  w.detach();
  assert.strictEqual((await w.prepare()).attachedFresh, true);
  assert.strictEqual(w.attaches(), 2);
  assert.strictEqual((await w.prepare(8)).attachedFresh, true);
  assert.ok(w.commands.every(c => c.method === 'Page.getLayoutMetrics'), 'preparation must never click/type/upload/generate');
  const denied = worker({blocked:true});
  const result = await denied.prepare();
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /close DevTools/);
  assert.strictEqual(denied.commands.length, 0);
  console.log('test_trusted_prepare: cold/warm/detached/per-tab and blocked readiness passed');
})().catch(error => {console.error(error);process.exitCode = 1;});
