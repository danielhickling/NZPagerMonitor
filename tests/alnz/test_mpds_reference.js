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

// Locally supplied source text, all clinical descriptions fictional.
const wiki=`=== Fictional complaint ===
<pre>
99B04  Base sample
99B05  Conflicting sample
99B05  Another sample
99B06  Uncertain ??
99B04X Uncertain ??
99B09  another base
Suffixes:
G = Example qualifier
X = Another qualifier
Q = ??
P = One qualifier
P = Other qualifier
</pre>
=== (RESP) Response Codes ===
<pre>
RESP4  Example response
RESP5  ??
</pre>
=== (RESPA) Air Response Codes ===
<pre>
RESPARCC Example air
</pre>
=== (ECP) Example ===
<pre>
ECP1 Example ECP
</pre>
=== (HCP) Example ===
<pre>
HCP01 Example referral
</pre>`;
test('community import skips uncertain and duplicate keys, stores explicit independent suffixes, requires private permission',()=>{
  const {parseCommunity}=require('../../backend/src/services/mpdsReference');
  const parsed=parseCommunity(wiki);
  assert.deepEqual(parsed.entries.map(e=>e.code),['99B04','99B09','RESP4','RESPARCC','ECP1','HCP01']);
  assert.deepEqual(parsed.suffixes.map(s=>s.suffix),['G','X']);
  assert.ok(parsed.blockedCodes.includes('99B04X'));
  assert.ok(parsed.blockedCodes.includes('99B05'));
  assert.equal(parsed.entries[0].level_label,'Bravo');
  assert.ok(parsed.excluded.length>=5);
  assert.throws(()=>parseCommunity('=== Mystery ===\n<pre>\n99B04 label'));
  assert.throws(()=>parseCommunity('x'.repeat(MAX_CSV_BYTES+1)));
  const f=fixture();
  const args={version:'fictional revision',source:'fictional source',text:wiki};
  assert.throws(()=>f.store.importCommunity(args));assert.equal(f.writes(),0);
  const result=f.store.importCommunity({...args,authorized:true});
  assert.equal(result.reference.kind,'community');assert.equal(f.store.get().enabled,false);
  assert.equal(f.store.get().suffixes.length,2);
  assert.ok(f.store.get().blockedCodes.includes('99B04X'));
  assert.equal(f.store.get().text,undefined);
});
test('local code families and separately listed components are distinct; no ambiguous or private fallback',async()=>{
  const {describeMpds,referenceIndex,detectDispatch,dispatchCategories,dispatchCategory,splitDispatchCode}=await import('../../frontend/src/utils/mpdsDisplay.mjs');
  const f=fixture();f.store.importCommunity({version:'fictional revision',source:'fictional source',text:wiki,authorized:true});
  const ref=f.store.setEnabled(true),index=referenceIndex(ref);
  const a=describeMpds(pocsag('EXAM1 RED 1 99B04G SAMPLE'),ref,index);
  assert.equal(a.entry.suffix_label,'Example qualifier');assert.equal(a.componentOnly,true);
  assert.equal(a.kind,'community');assert.equal(a.receivedPriority,'RED 1');
  for(const code of ['99B04X','99B04Q','99B05G','99B04P','99B04Z'])
    assert.equal(describeMpds(pocsag('EXAM1 RED 1 '+code+' SAMPLE'),ref,index).entry,null);
  assert.equal(describeMpds(pocsag('EXAM1 RED 1 99B04 SAMPLE'),ref,index).componentOnly,false);
  const msgs=['EXAM1 ORANGERESP4 SAMPLE','EXAM1 ORANGE 2 RESPARCC SAMPLE','EXAM1 RED ECP1 SAMPLE','EXAM1 RED HCP01 SAMPLE','EXAM1 RED 1 99B04G SAMPLE','EXAM1 RED 1 99B04 SAMPLE'].map(pocsag);
  assert.equal(detectDispatch(msgs[0]).receivedPriority,'ORANGE');
  assert.equal(describeMpds(msgs[0],ref,index).entry.determinant_label,'Example response');
  assert.equal(detectDispatch(msgs[1]).family,'RESPA');
  assert.deepEqual(msgs.map(dispatchCategory),['RESP','RESPA','ECP','HCP','MPDS 99','MPDS 99']);
  assert.equal(dispatchCategories(msgs,ref).find(c=>c.key==='MPDS 99').count,2);
  for(const bad of ['EXAM1 RED 1 RESP4 SAMPLE 99B04','EXAM1 RED 1 RESP42','EXAM1 RED 1 RESPA123','EXAM1 RED 1 RESP4PARTIAL','EXAM1 RED 1 99B04\x01'])
    assert.equal(detectDispatch(pocsag(bad)),null,bad);
  assert.equal(splitDispatchCode('RESP4').family,'RESP');
  assert.equal(detectDispatch({...msgs[0],protocol:'FLEX'}),null);
});
test('existing private stored settings and official exact-code semantics remain compatible',async()=>{
  const f=fixture(),r=f.store.importReference(importInput);
  const legacy={...r};delete legacy.kind;delete legacy.suffixes;delete legacy.blockedCodes;f.corrupt(legacy);
  assert.equal(f.store.get().kind,'private');assert.deepEqual(f.store.get().suffixes,[]);
  assert.equal(f.store.get().entries.length,2);
  const {normalizeDispatchCode}=require('../../backend/src/services/mpdsReference');
  for(const code of ['RESP4','RESPA','RESPARCC','ECP1','HCP01','99B04G'])assert.equal(normalizeDispatchCode(code),code);
  assert.throws(()=>parseCsv(header+'\nRESP4,Response,Not a level,Example,'));
});

test('quick CSV import needs no manually entered metadata and immediately enables community display',()=>{
  const f=fixture(),input={filename:'sample.csv',content:csv,authorized:true};
  const {reference:r,excluded}=f.store.importFile(input);
  assert.equal(r.enabled,true);assert.equal(r.kind,'community');assert.equal(r.entries.length,2);
  assert.equal(r.version,'Edition unspecified (local import)');assert.equal(r.source,'Local file: sample.csv');
  assert.deepEqual(excluded,[]);assert.deepEqual(f.store.get(),r);assert.equal(f.writes(),1);
  for(const change of [{authorized:false},{filename:'bad.exe'},{filename:'../sample.csv'},
    {filename:'dir\\sample.csv'},{content:'bad CSV'},{kind:'unknown'},{kind:'private'},
    {kind:'private',version:'sample',source:''}]){
    assert.throws(()=>f.store.importFile({...input,...change}));
    assert.deepEqual(f.store.get(),r);assert.equal(f.writes(),1);
  }
  const updated=f.store.importFile({...input,kind:'private',version:'sample',source:'local sample'}).reference;
  assert.equal(updated.enabled,true);assert.equal(updated.kind,'private');
  assert.notEqual(updated.revision,r.revision);assert.equal(f.writes(),2);
});
test('quick TXT import keeps independent suffixes and excluded keys without a separate preview step',async()=>{
  const f=fixture();
  const {reference:r,excluded}=f.store.importFile({filename:'sample.TXT',content:wiki,authorized:true});
  assert.equal(r.enabled,true);assert.equal(r.kind,'community');assert.equal(r.entries.length,6);
  assert.equal(r.suffixes.length,2);assert.ok(excluded.length>=5);assert.ok(r.blockedCodes.includes('99B04X'));
  assert.deepEqual(f.store.get(),r);
  const {describeMpds,referenceIndex}=await import('../../frontend/src/utils/mpdsDisplay.mjs');
  const index=referenceIndex(r);
  assert.equal(describeMpds(pocsag('EXAM1 RED 1 99B04G SAMPLE'),r,index).componentOnly,true);
  assert.equal(describeMpds(pocsag('EXAM1 RED 1 99B04X SAMPLE'),r,index).entry,null);
  assert.throws(()=>f.store.importFile({filename:'sample.txt',content:'bad',authorized:true}));
  assert.throws(()=>f.store.importFile({filename:'sample.txt',content:wiki,kind:'private',version:'sample',source:'sample',authorized:true}));
  assert.equal(f.writes(),1);
});
test('quick import UI no longer needs a separate checkbox, mandatory community metadata or enable step',()=>{
  const root=path.resolve(__dirname,'../..');
  const ui=fs.readFileSync(path.join(root,'frontend/src/components/admin/MpdsReferenceConfig.jsx'),'utf8');
  assert.match(ui,/useState\('community'\)/);
  assert.match(ui,/request\('POST','\/file'/);
  assert.match(ui,/kind==='private'&&\(!version\.trim\(\)\|\|!source\.trim\(\)\)/);
  assert.doesNotMatch(ui,/type="checkbox"|Preview import|window\.confirm\('Replace/);
  assert.match(ui,/current\?\.revision===result\.revision&&current\.enabled===true/);
  assert.match(fs.readFileSync(path.join(root,'backend/src/routes/admin.js'),'utf8'),/router\.post\('\/mpds-reference\/file'/);
});
