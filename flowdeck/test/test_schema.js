// Runnable check for the pure-logic core: node test/test_schema.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ctx = vm.createContext({ globalThis: {} });
ctx.globalThis = ctx;
for (const f of ['types.js', 'schema.js', 'folder.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', f), 'utf8'), ctx, { filename: f });
}
const { FD } = ctx;

const good = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'samples', 'job.example.json'), 'utf8'));

// valid sample passes
assert.ok(FD.schema.validate(good).ok, 'sample job must validate');

const portableCharacterJob=JSON.parse(JSON.stringify(good));
portableCharacterJob.schemaVersion=3;
delete portableCharacterJob.project.flowProjectId;
portableCharacterJob.prompts[0].characters=['Theo'];
assert.ok(FD.schema.validate(portableCharacterJob).ok,'saved Characters require a local name, not a fixed project ID');

// wrong schemaVersion fails
assert.ok(!FD.schema.validate({ ...good, schemaVersion: 1 }).ok);

// duplicate id fails, error names the index
let bad = JSON.parse(JSON.stringify(good));
bad.prompts[1].id = 'scene_01';
let r = FD.schema.validate(bad);
assert.ok(!r.ok && r.errors.some(e => e.includes('prompt[1]') && e.includes('duplicate id')));

// path traversal in outputFolder fails
bad = JSON.parse(JSON.stringify(good));
bad.project.outputFolder = '../escape';
assert.ok(!FD.schema.validate(bad).ok);
bad.project.outputFolder = '/absolute';
assert.ok(!FD.schema.validate(bad).ok);
bad.project.outputFolder = 'C:/windows';
assert.ok(!FD.schema.validate(bad).ok);

// '..' filename fails (dots alone are not a filename)
bad = JSON.parse(JSON.stringify(good));
bad.prompts[0].filename = '..';
assert.ok(!FD.schema.validate(bad).ok);

// empty prompt fails
bad = JSON.parse(JSON.stringify(good));
bad.prompts[2].prompt = '  ';
assert.ok(!FD.schema.validate(bad).ok);

// references: absolute image paths with distinct file names
bad = JSON.parse(JSON.stringify(good));
bad.prompts[0].references = ['C:\\refs\\P001-01-product-front.png', '/refs/P001-02-product-back.jpg'];
assert.ok(FD.schema.validate(bad).ok, 'absolute image references validate');
bad.prompts[0].references = ['refs/front.png'];
assert.ok(!FD.schema.validate(bad).ok, 'relative reference fails');
bad.prompts[0].references = ['C:\\refs\\notes.txt'];
assert.ok(!FD.schema.validate(bad).ok, 'non-image reference fails');
bad.prompts[0].references = ['C:\\a\\front.png', 'C:\\b\\front.png'];
assert.ok(!FD.schema.validate(bad).ok, 'same file name twice fails (picker selects by name)');

// saveRoot / saveDir / saveName: save straight into a picked folder
bad = JSON.parse(JSON.stringify(good));
bad.project.saveRoot = 'products';
bad.prompts[0].saveDir = 'P002-keyhole-mini-dress/results';
bad.prompts[0].saveName = 'model';
assert.ok(FD.schema.validate(bad).ok, 'folder save fields validate');
bad.prompts[0].saveDir = '../escape';
assert.ok(!FD.schema.validate(bad).ok, 'saveDir traversal fails');
bad.prompts[0].saveDir = 'P002/results';
delete bad.project.saveRoot;
assert.ok(!FD.schema.validate(bad).ok, 'saveDir without project.saveRoot fails');

// next free numbered name: never overwrite, any extension occupies a number
assert.strictEqual(FD.folder.nextName([], 'model', 'jpg'), 'model-01.jpg');
assert.strictEqual(FD.folder.nextName(['model-01.jpg', 'model-03.png', 'floating-02.jpg'], 'model', 'jpg'), 'model-02.jpg');
assert.strictEqual(FD.folder.nextName(['model-01.jpg', 'model-02.jpeg'], 'model', 'jpg'), 'model-03.jpg');
assert.strictEqual(FD.folder.nextName(['model-010.jpg'], 'model', 'jpg'), 'model-01.jpg', 'model-010 is not model-01');

// outputsPerPrompt: 1-4 only
bad = JSON.parse(JSON.stringify(good));
bad.project.outputsPerPrompt = 4;
assert.ok(FD.schema.validate(bad).ok);
bad.project.outputsPerPrompt = 5;
assert.ok(!FD.schema.validate(bad).ok);

// ── reconcile: keep / reset / add / archive
const records = [
  { ...FD.schema.freshRecord(good.prompts[0], 0), status: 'completed', imagePath: 'renders/ep04/scene_01.png', attempts: 1 },
  { ...FD.schema.freshRecord(good.prompts[1], 1), status: 'failed', errorType: 'transient', attempts: 2 },
  FD.schema.freshRecord({ id: 'scene_99', filename: 'scene_99', prompt: 'old scene' }, 2)
];
const reload = JSON.parse(JSON.stringify(good));
reload.prompts[1].prompt = 'EDITED prompt text';           // → reset
reload.prompts.push({ id: 'scene_04', filename: 'scene_04', prompt: 'new scene' }); // → added
// scene_99 not in file → archived; scene_01 unchanged → kept (stays completed);
// scene_03 + scene_04 were never in records → added

const { updated, stats } = FD.schema.reconcile(reload, records);
// JSON round-trip: stats was built in the vm realm, deepStrictEqual rejects foreign prototypes
assert.deepStrictEqual(JSON.parse(JSON.stringify(stats)), { kept: 1, reset: 1, added: 2, archived: 1 });
const byId = Object.fromEntries(updated.map(u => [u.id, u]));
assert.strictEqual(byId.scene_01.status, 'completed', 'unchanged completed stays completed');
assert.strictEqual(byId.scene_02.status, 'pending', 'edited prompt resets to pending');
assert.strictEqual(byId.scene_02.attempts, 0, 'reset clears attempts');
assert.strictEqual(byId.scene_02.errorType, null, 'reset clears error');
assert.strictEqual(byId.scene_99.archived, true, 'removed id is archived');
assert.strictEqual(byId.scene_04.status, 'pending', 'new id appended as pending');

// ── generated-image reference chaining + seed review gate
const chain = {
  schemaVersion: 2,
  project: { name: 'seed-chain', outputFolder: 'renders/seed-chain', outputsPerPrompt: 1 },
  prompts: [
    { id: 'seed', filename: 'mara-seed', prompt: 'Generate a clean Mara reference', referenceOutputId: 'mara_seed', reviewAfter: true },
    { id: 'scene_01', filename: 'scene_01', prompt: 'Kitchen scene', referencesFrom: ['mara_seed'] },
    { id: 'scene_02', filename: 'scene_02', prompt: 'Hallway scene', referencesFrom: ['mara_seed'] }
  ]
};
assert.ok(FD.schema.validate(chain).ok, 'a later prompt can depend on one earlier generated reference');
bad = JSON.parse(JSON.stringify(chain));
bad.prompts[1].referencesFrom = ['missing_seed'];
assert.ok(!FD.schema.validate(bad).ok, 'unknown generated reference is rejected');
bad = JSON.parse(JSON.stringify(chain));
bad.prompts[0].referenceOutputId = 'scene_ref';
bad.prompts[0].reviewAfter = true;
bad.prompts[1].referencesFrom = ['scene_ref'];
bad.prompts[0].id = 'later_seed';
assert.ok(!FD.schema.validate(bad).ok, 'a reference cannot point forward in the job');
bad = JSON.parse(JSON.stringify(chain));
bad.project.outputsPerPrompt = 2;
assert.ok(FD.schema.validate(bad).ok, 'multi-output seeds are allowed; the first saved image is the reference (README)');
bad = JSON.parse(JSON.stringify(chain));
bad.prompts[0].saveRoot = 'x';
bad.prompts[0].saveDir = 'images';
bad.prompts[0].saveName = 'mara';
chain.project.saveRoot = 'x';
chain.prompts[0].saveDir = 'images';
chain.prompts[0].saveName = 'mara';
assert.ok(!FD.schema.validate(chain).ok, 'a generated reference must have a usable Downloads path');
delete chain.project.saveRoot;
delete chain.prompts[0].saveDir;
delete chain.prompts[0].saveName;

const chainRecords = chain.prompts.map((pr, i) => FD.schema.freshRecord(pr, i));
chainRecords[0].status = 'completed';
chainRecords[0].referencePath = 'C:\\Users\\test\\Downloads\\mara-seed.jpg';
chainRecords[1].status = 'completed';
chainRecords[2].status = 'completed';
const changedSeed = JSON.parse(JSON.stringify(chain));
changedSeed.prompts[0].prompt = 'Regenerate a revised Mara reference';
const chainReload = FD.schema.reconcile(changedSeed, chainRecords);
const chainById = Object.fromEntries(chainReload.updated.map(r => [r.id, r]));
assert.strictEqual(chainById.seed.status, 'pending', 'edited seed is reset');
assert.strictEqual(chainById.seed.referencePath, null, 'edited seed clears its saved reference path');
assert.strictEqual(chainById.scene_01.status, 'pending', 'changing a seed invalidates its first dependent scene');
assert.strictEqual(chainById.scene_02.status, 'pending', 'changing a seed invalidates every dependent scene');


// Native Characters resolve in the current project; identity changes reset scenes.
const nativeJob = JSON.parse(JSON.stringify(good));
nativeJob.schemaVersion = 3;
nativeJob.project.flowProjectId = '9fde96ca-8405-49c9-9613-d3fb0bfe00c6';
nativeJob.prompts[0].characters = ['Mara'];
assert.ok(FD.schema.validate(nativeJob).ok);
assert.ok(!FD.schema.validate({...nativeJob, schemaVersion:2}).ok, 'native jobs declare v3 so older extensions fail instead of silently dropping Character fields');
const nativeBad = JSON.parse(JSON.stringify(nativeJob));
delete nativeBad.project.flowProjectId;
assert.ok(FD.schema.validate(nativeBad).ok, 'native characters may resolve in the currently open project');
for (const invalid of [null, 'Mara', [''], ['Mara', 'Mara']]) {
  nativeBad.project.flowProjectId = nativeJob.project.flowProjectId;
  nativeBad.prompts[0].characters = invalid;
  assert.ok(!FD.schema.validate(nativeBad).ok, 'malformed Character names fail without throwing');
}
const nativeRecords = nativeJob.prompts.map((p, i) => ({...FD.schema.freshRecord(p, i), status:'completed'}));
const otherCharacter = JSON.parse(JSON.stringify(nativeJob));
otherCharacter.prompts[0].characters = ['AnotherCharacter'];
assert.strictEqual(FD.schema.reconcile(otherCharacter, nativeRecords).updated[0].status, 'pending');
assert.ok(FD.schema.reconcile(nativeJob, nativeRecords, {resetAll:true}).updated.every(r => r.status === 'pending'), 'switching Flow projects resets generated results');

console.log('test_schema: all assertions passed');
