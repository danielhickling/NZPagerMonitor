'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createStore,normalizeCode,parseCsv,COLUMNS,MAX_CSV_BYTES}=require('../../backend/src/services/mpdsReference');
const header=COLUMNS.join(',');
// Synthetic labels, deliberately not real clinical definitions.
const csv=header+'\r\n99B04G,"Fictional, sample protocol",Sample level,"Sample ""quoted"" determinant",Sample suffix\r\n99B04,Sample protocol,Sample level,Sample base,\r\n';
const fixture=()=>{
  let value=null,writes=0;
  const store=createStore({read:()=>value,write:(_k,v)=>{value=JSON.parse(JSON.stringify(v));writes++;},now:()=>new Date('2026-12-27T00:00:00Z')});
  return {store,writes:()=>writes,value:()=>value,corrupt:v=>{value=v;}};
};
const importInput={version:'FICTIONAL TEST EDITION',source:'Synthetic test fixture',authorized:true,csv};
const pocsag=header=>({protocol:'POCSAG1200',message:header+' ; Flat/Unit: /12 EXAMPLE RD TESTVILLE'});

test('reference starts empty/off; enabling code components does not materialise labels',()=>{
  const {store}=fixture();const initial=store.get();
  assert.equal(initial.enabled,false);assert.deepEqual(initial.entries,[]);
  const enabled=store.setEnabled(true);assert.equal(enabled.enabled,true);assert.deepEqual(store.get().entries,[]);
  assert.throws(()=>store.setEnabled('true'));assert.equal(store.get().enabled,true);
});
test('bounded CSV supports BOM, CRLF, quoted commas and doubled quotes; codes normalized exactly',()=>{
  assert.equal(normalizeCode('2e01'),'02E01');
  assert.equal(normalizeCode(' 17b04g '),'17B04G');
  assert.equal(normalizeCode('29B00POL'),'29B00POL');
  for(const bad of ['0B04','17B4G','17B04GZABCDE','RESP4','17B04*','17B04 G','17Z04',null])assert.equal(normalizeCode(bad),null);
  const rows=parseCsv('\uFEFF'+csv);
  assert.equal(rows.length,2);
  assert.equal(rows[0].protocol_label,'Fictional, sample protocol');
  assert.equal(rows[0].determinant_label,'Sample "quoted" determinant');
  assert.equal(rows[1].code,'99B04');
});
test('import rejects duplicates, missing columns, malformed CSV, controls, oversized files, missing descriptions and unmatched suffix labels',()=>{
  for(const bad of [
    'code,description\n99B04,Sample',
    header+'\n7B01,Sample,,,\n07B01,Sample,,,',
    header+'\n99B04,"unclosed,,,',
    header+'\n99B04,Sample,"quoted"x,,',
    header+'\n99B04,Sample\x01,,,',
    header+'\n\t99B04,Sample,,,',
    header+'\n99B04,Sample,,\r,',
    header+'\n99B04,,,,',
    header+'\n99B04,Sample,,,Suffix',
    header+'\n99B04,Sample,Level,Detail,Suffix,Extra',
    header+'\n99B04,A,,,\n'+ 'x'.repeat(MAX_CSV_BYTES),
    header+'\n',
    header+'\n'+('99B04,Sample,,,\n'.repeat(5001))
  ])assert.throws(()=>parseCsv(bad));
});
test('private import is atomic, requires authorisation and edition/source, disables on replacement and removal',()=>{
  const f=fixture(),{store}=f;
  store.setEnabled(true);
  for(const input of [{...importInput,authorized:false},{...importInput,version:''},{...importInput,source:''},{...importInput,csv:'bad'}]){
    const before=f.writes();assert.throws(()=>store.importReference(input));assert.equal(f.writes(),before);
  }
  const r=store.importReference(importInput);assert.equal(r.enabled,false);assert.equal(r.entries.length,2);
  assert.equal(store.get().version,importInput.version);
  assert.equal(store.get().source,importInput.source);
  assert.equal(store.get().importedAt,'2026-12-27T00:00:00.000Z');
  store.setEnabled(true);
  const previous=store.get();
  assert.throws(()=>store.importReference({...importInput,csv:'bad'}));assert.deepEqual(store.get(),previous);
  const updated=store.importReference({...importInput,version:'FICTIONAL SECOND EDITION'});
  assert.notEqual(updated.revision,previous.revision);assert.equal(updated.enabled,false);
  store.removeReference();assert.deepEqual(store.get().entries,[]);assert.equal(store.get().enabled,false);
  f.corrupt({enabled:true,entries:[{code:'17B04G'}]});assert.equal(store.get().enabled,false);
});
test('display recognises only explicit ambulance POCSAG header; preserves received priority, code and suffix',async()=>{
  const {detectMpds,splitMpdsCode}=await import('../../frontend/src/utils/mpdsDisplay.mjs');
  const a=detectMpds(pocsag('EXAM1 RED 1 17B04G FICTIONAL NARRATIVE'));
  assert.deepEqual(a,{code:'17B04G',protocol:'17',level:'B',determinant:'04',suffix:'G',rawCode:'17B04G',receivedPriority:'RED 1'});
  assert.equal(detectMpds(pocsag('EXAM1 PURPLE 02E01 TEST')).code,'02E01');
  assert.equal(detectMpds(pocsag('EXAM2 ORANGE2 29B00POL TEST')).suffix,'POL');
  assert.equal(detectMpds(pocsag('EXAM1 ORANGE 2 2E01 TEST')).code,'02E01');
  for(const raw of ['17B04G','2E01','99B04','29B00POL','0B04','17B4G','17Z04','17B04*','RESP4'])assert.equal(splitMpdsCode(raw)?.code||null,normalizeCode(raw));
  for(const msg of [
    pocsag('EXAM1 ORANGERESP4 TIME SENSITIVE'),
    pocsag('EXAM1 RED 1 TEST 17B04G'),
    pocsag('EXAM1 RED 1 17B04G TEST 29B00POL'),
    pocsag('EXAM1 RED 1 17B04G TEST\x02'),
    pocsag('EXAM1 ORANGE 2 29B0 TEST'),
    pocsag('EXAM RED 1 17B04G TEST'),
    {...pocsag('EXAM1 RED 1 17B04G TEST'),protocol:'FLEX'},
    {...pocsag('EXAM1 RED 1 17B04G TEST'),multipart_status:'partial'},
    {protocol:'POCSAG1200',message:'EXAM1 RED 1 17B04G TEST'},
    {protocol:'POCSAG1200',message:'EXAM1 RED 1 TEST ; Flat/Unit: /17B04G EXAMPLE ROAD'}
  ])assert.equal(detectMpds(msg),null,JSON.stringify(msg));
});
test('exact suffixed key only; no synthetic clinical meaning or inference from base or current pager priority',async()=>{
  const {describeMpds,referenceIndex}=await import('../../frontend/src/utils/mpdsDisplay.mjs');
  const {store}=fixture();
  const message=pocsag('EXAM1 RED 1 99B04G SYNTHETIC TEXT');
  assert.equal(describeMpds(message,store.get(),referenceIndex(store.get())),null);
  let ref=store.setEnabled(true);
  let details=describeMpds(message,ref,referenceIndex(ref));assert.equal(details.entry,null);assert.equal(details.hasReference,false);
  store.importReference(importInput);ref=store.setEnabled(true);
  details=describeMpds(message,ref,referenceIndex(ref));
  assert.equal(details.entry.suffix_label,'Sample suffix');
  assert.equal(details.entry.determinant_label,'Sample "quoted" determinant');
  assert.equal(details.receivedPriority,'RED 1');assert.equal(details.version,importInput.version);
  const unknown=describeMpds(pocsag('EXAM1 RED 1 99B04X TEST'),ref,referenceIndex(ref));
  assert.equal(unknown.entry,null);assert.equal(unknown.hasReference,true);
  const revised=describeMpds(pocsag('EXAM1 RED 1 99B04 TEST'),ref,referenceIndex(ref));
  assert.equal(revised.entry.determinant_label,'Sample base');
  assert.equal(message.message,pocsag('EXAM1 RED 1 99B04G SYNTHETIC TEXT').message);
});
test('source integration: private protected route, no feed/notification payload or browser storage',()=>{
  const root=path.resolve(__dirname,'../..');
  const read=p=>fs.readFileSync(path.join(root,p),'utf8');
  assert.match(read('backend/src/routes/admin.js'),/router\.use\('\/mpds-reference', platformOnly/);
  assert.match(read('backend/src/routes/admin.js'),/Cache-Control','no-store, private'/);
  assert.match(read('frontend/src/context/MpdsReferenceContext.jsx'),/user\?\.isPlatformAdmin/);
  assert.match(read('frontend/src/context/MpdsReferenceContext.jsx'),/cache:'no-store'/);
  assert.doesNotMatch(read('frontend/src/context/MpdsReferenceContext.jsx'),/localStorage|sessionStorage/);
  for(const p of ['backend/src/services/sdr.js','backend/src/routes/client.js','backend/src/services/fanout.js','backend/src/services/notifications.js','backend/src/routes/api.js','backend/src/services/nzLocalAI.js'])
    assert.doesNotMatch(read(p),/mpdsReference|nz_mpds_reference/);
  assert.match(read('frontend/src/components/MessageRow.jsx'),/const mpds=describeMpds\(msg,mpdsReference,mpdsIndex\)/);
  assert.match(read('frontend/public/sw.js'),/url\.pathname\.startsWith\('\/admin\/'\)/);
});
