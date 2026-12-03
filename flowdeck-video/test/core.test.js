const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../src/core.js');
const legacy={schemaVersion:4,project:{name:'Video',mediaType:'video',saveRoot:'production',outputsPerPrompt:2,outputFolder:'clips'},prompts:[{id:'scene-1',prompt:'A slow camera move',references:['C:/references/frame.png'],saveDir:'flowdeck/videos',saveName:'scene-1'}]};
test('legacy video production jobs normalize without enforcing JSON count or aspect',()=>{
  const job=C.validate(legacy);assert.equal(job.prompts[0].reference,'C:/references/frame.png');assert.equal(job.prompts[0].directory,'flowdeck/videos');assert.equal(job.outputsPerPrompt,undefined);
});
test('new simple video JSON is accepted',()=>{const j=structuredClone(legacy);j.schemaVersion=1;j.prompts[0].reference=j.prompts[0].references[0];delete j.prompts[0].references;assert.equal(C.validate(j).prompts.length,1);});
test('invalid references, image jobs and traversing paths cannot reach generation',()=>{
  for(const change of [j=>j.project.mediaType='image',j=>j.prompts[0].saveDir='../other',j=>j.prompts[0].saveName='NUL',j=>j.prompts[0].references=['relative.png'],j=>j.prompts.push(j.prompts[0])]){
    const j=structuredClone(legacy);change(j);assert.throws(()=>C.validate(j));
  }
});
test('signed media authorization is normalized without guessing opaque asset IDs',()=>{
  assert.equal(C.normalizeURL('https://flow-content.google/video/123?Signature=secret&asset=abc'),'https://flow-content.google/video/123?asset=abc');
  assert.notEqual(C.normalizeURL('https://flow.google.com/asb/opaque-one'),C.normalizeURL('https://flow.google.com/asb/opaque-two'));
  assert(!C.mediaURL('https://flow-content.google.evil.test/video/x'));assert(!C.mediaURL('file:///C:/secret'));assert(C.mediaURL('blob:https://flow.google.com/abc'));
});
const box=(type,body)=>{const b=Buffer.alloc(8+body);b.writeUInt32BE(b.length);b.write(type,4);return b;};
test('MP4 completion rejects images, manifests and truncated downloads',async()=>{
  const original=new Blob([box('ftyp',8),box('moov',8),box('mdat',16)]);await C.mp4(original);
  await assert.rejects(C.mp4(original.slice(0,original.size-3)),/truncated/);
  await assert.rejects(C.mp4(new Blob([box('ftyp',8),box('mdat',16)])),/finished/);
  await assert.rejects(C.mp4(new Blob(['<html>login required</html>'.repeat(3)])),/not an original MP4/);
});
test('exported diagnostics redact signed locators and cached bytes',()=>{
  const text=JSON.stringify(C.publicCopy({sourceUrl:'https://flow.google.com/?secret=yes',locator:{aliases:['token']},blob:{bytes:[1]},error:'fetch https://flow.google.com/asb/secret failed'}));
  assert(!text.includes('secret'));assert(!text.includes('token'));assert(!text.includes('bytes'));
});
