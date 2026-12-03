// Check a job file the way FLOWDECK will, before you load it:  node test/validate_job.js <job.json> [...]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = vm.createContext({ globalThis: {} });
ctx.globalThis = ctx;
for (const f of ['types.js', 'schema.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', f), 'utf8'), ctx, { filename: f });
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node test/validate_job.js <job.json> [...]');
  process.exit(2);
}

let bad = 0;
for (const file of files) {
  let json;
  try { json = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.log(`FAIL ${file}: not valid JSON — ${e.message}`); bad++; continue; }
  const r = ctx.FD.schema.validate(json);
  if (!r.ok) {
    console.log(`FAIL ${file}`);
    for (const e of r.errors) console.log('   ' + e);
    bad++;
    continue;
  }
  const missingRefs = json.prompts.flatMap(p => (p.references || []).filter(f => !fs.existsSync(f)));
  if (missingRefs.length) {
    console.log(`FAIL ${file}: ${missingRefs.length} reference file(s) missing, e.g. ${missingRefs[0]}`);
    bad++;
    continue;
  }
  const imgs = json.prompts.length * (json.project.outputsPerPrompt || 1);
  console.log(`ok   ${file}  ${json.prompts.length} prompts, ${imgs} images, every reference file present`);
}
process.exit(bad ? 1 : 0);
