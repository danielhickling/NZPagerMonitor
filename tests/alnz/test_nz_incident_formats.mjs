import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {parseJobTimeline,formatJobDuration,jobMilestones} from '../../frontend/src/utils/nzJobTimeline.mjs';
import {detectDispatch,describeMpds,referenceIndex} from '../../frontend/src/utils/mpdsDisplay.mjs';
import * as uiEvent from '../../frontend/src/utils/fenzEvent.mjs';
const require=createRequire(import.meta.url);
const event=require('../../backend/src/utils/fenzEvent');
const location=require('../../backend/src/utils/parseLocation');
const fenz=require('../../backend/src/utils/nzFenzGeocode');
const {createStore,COLUMNS}=require('../../backend/src/services/mpdsReference');
const pocsag=message=>({message,protocol:'POCSAG1200'});
const flex=message=>({message,protocol:'FLEX'});
const text='Unit:EXAM2 Job #0000-1-2026/1Responded:10:00Located:10:16Departed:10:40Destination:10:50';
test('standalone degree and decimal-minute coordinates, NZ only, strict bounds',()=>{
  for(const protocol of ['POCSAG1200','FLEX']){
    const r=location.parseLocation("39 1.500'S 176 2.100'E",'nz',null,protocol);
    assert.ok(Math.abs(r.lat-(-39.025))<1e-8);
    assert.ok(Math.abs(r.lng-176.035)<1e-8);
    for(const bad of ["39 60.000'S 176 2.100'E","39 1.500'N 176 2.100'E","39 1.500'S 276 2.100'E","39 1.500'S 176 2.100'E extra"]){
      const x=location.parseLocation(bad,'nz',null,protocol);assert.equal(x.lat,null,bad);assert.equal(x.lng,null,bad);
    }
  }
  assert.notEqual(location.parseLocation("39 1.500'S 176 2.100'E",'au',null,'POCSAG1200').lat,-39.025);
});
test('NZ callsign-prefixed degree/decimal-minute coordinate fixes are explicit and bounded',()=>{
  const valid="a1demo 41 02.250'S 173 01.500'E";
  for(const protocol of ['POCSAG512','POCSAG1200','POCSAG2400','FLEX']){
    const r=location.parseLocation(valid,'nz',null,protocol);
    assert.ok(Math.abs(r.lat-(-41.0375))<1e-8);
    assert.ok(Math.abs(r.lng-173.025)<1e-8);
    assert.deepEqual(location.parseLocation(valid.replace('a1demo','EXAMFRU'),'nz',null,protocol),r);
    for(const bad of [valid.replace('a1demo','NOTE'),valid.replace('02.250','62.250'),
      valid.replace('01.500','61.500'),valid.replace("'S","'N"),valid.replace('173','123'),
      valid+' (Part 1 of 2)',valid+' extra',valid+'\u0001',valid.replace("173 01.500'E",'')]){
      assert.deepEqual(location.parseLocation(bad,'nz',null,protocol),{lat:null,lng:null,candidates:[]},bad);
    }
  }
  assert.notEqual(location.parseLocation(valid,'au',null,'POCSAG1200').lat,-41.0375);
});
test('address stops before known response form fields, raw text unchanged',()=>{
  const message='EXAM1 ORANGE 1 RESPAW SAMPLE ; Flat/Unit: /130 SAMPLE RD TESTVILLE Response #:0000Name: To: / @Pick Up: Appt:';
  const parsed=location.parseLocation(message,'nz',null,'POCSAG1200');
  assert.deepEqual(parsed.candidates,['130 SAMPLE RD TESTVILLE, New Zealand']);
  assert.ok(message.endsWith('Appt:'));
  assert.equal(detectDispatch(pocsag(message)).code,'RESPAW');
  assert.match(location.parseLocation(message,'au',null,'POCSAG1200').candidates[0],/Response/);
  const unit=location.parseLocation(message.replace('/130','A /130'),'nz',null,'POCSAG1200');
  assert.equal(unit.candidates.alnzPocsagUnit,true);
  assert.equal(unit.candidates[0],'A/130 SAMPLE RD TESTVILLE, New Zealand');
});
test('compound FENZ unit after building number overrides building name',()=>{
  const m='(EXAM211, EXAM217) FIREALM (Alarm Type SMOKE) (Box -01-0000) SAMPLE HALL 10 MA14\\57 EXAMPLE DR TESTVILLE TEST CITY. ACCESS VIA SAMPLE';
  const ctx=fenz.parseFenz(m);
  assert.equal(ctx.addresses[0],'MA14/57 EXAMPLE DR TESTVILLE TEST CITY');
  assert.equal(location.parseLocation(m,'nz',null,'FLEX').candidates[0],ctx.addresses[0]+', New Zealand');
});
test('addressless and unambiguously joined determinants; no guessing malformed or ambiguous tokens',()=>{
  assert.equal(detectDispatch(pocsag('EXAM1 RED 2 99C04 FICTIONAL REPORT NOW')).code,'99C04');
  const joined=detectDispatch(pocsag('EXAM1 ORANGE20D01H FICTIONAL REPORT; Flat/Unit: /16 SAMPLE ST TESTVILLE'));
  assert.equal(joined.code,'20D01H');assert.equal(joined.receivedPriority,'ORANGE');
  for(const bad of ['EXAM1 RED 2 99C04','EXAM1 RED 2 99C04 ONE','EXAM1 RED 2 99C04 RECORD 99C05','EXAM1 RED 2 99C04 FICTIONAL REPORT<NUL>','EXAM1 ORANGE12D01H FICTIONAL REPORT; Flat/Unit: /16 SAMPLE ST TESTVILLE']){
    assert.equal(detectDispatch(pocsag(bad)),null,bad);
  }
  assert.equal(detectDispatch(flex('EXAM1 RED 2 99C04 FICTIONAL REPORT NOW')),null);
});
test('CSV community lookup may display base only, never an invented suffix or exact combined code',()=>{
  const csv=COLUMNS.join(',')+'\n99C01,Sample protocol,Sample level,Sample determinant,\n';
  let value;const store=createStore({read:()=>value,write:(_,v)=>value=v});
  const ref=store.importFile({filename:'fixture.csv',content:csv,authorized:true}).reference;
  const msg=pocsag('EXAM1 RED 2 99C01I FICTIONAL REPORT NOW');
  const d=describeMpds(msg,ref,referenceIndex(ref));
  assert.equal(d.entry.code,'99C01');assert.equal(d.entry.suffix_label,'');assert.equal(d.componentOnly,true);assert.equal(d.missingSuffix,true);
  const excluded={...ref,blockedCodes:['99C01I']};
  assert.equal(describeMpds(msg,excluded,referenceIndex(excluded)).entry,null);
  const priv={...ref,kind:'private'};
  assert.equal(describeMpds(msg,priv,referenceIndex(priv)).entry,null);
});
test('job timeline returns elapsed intervals but no fabricated dispatch time; validates rollover',()=>{
  const t=parseJobTimeline(pocsag(text));
  assert.deepEqual(t.intervals,{toLocated:16,onScene:24,transport:10,total:50});
  assert.equal(t.dispatch,undefined);assert.equal(t.rollover,false);
  assert.equal(formatJobDuration(70),'1 h 10 min');
  assert.deepEqual(location.parseLocation(text,'nz',null,'POCSAG1200'),{lat:null,lng:null,candidates:[]});
  const midnight=parseJobTimeline(pocsag(text.replace('10:00','23:50').replace('10:16','00:06').replace('10:40','00:30').replace('10:50','00:40')));
  assert.deepEqual(midnight.intervals,t.intervals);assert.equal(midnight.rollover,true);
  assert.equal(parseJobTimeline(pocsag(text.replace('10:16','09:59'))).intervals,null);
  for(const bad of [text.replace('10:16','24:01'),text.replace('Located:10:16',''),text+'\u0001',text+' (Part 1 of 2)'])assert.equal(parseJobTimeline(pocsag(bad)),null);
  assert.equal(parseJobTimeline(flex(text)),null);
});
const refText="Unit:EXAM2 Ref:0001-1-2026/01/02 Rec'd:10:00Disp:10:05Resp:10:05Loc:10:13Dep:10:35Dest:10:45";
test('abbreviated Ref status includes six reported milestones and real dispatch intervals',()=>{
  const t=parseJobTimeline(pocsag(refText));
  assert.equal(t.unit,'EXAM2');
  assert.equal(t.job,'0001-1-2026/01/02');
  assert.deepEqual(t.intervals,{toLocated:8,onScene:22,transport:10,total:40,
    receiptToDispatch:5,dispatchToResponse:0,dispatchToLocated:8,
    dispatchToDestination:40,receiptToDestination:45});
  assert.deepEqual(jobMilestones(t),[
    ['Received','10:00',null],['Dispatched','10:05',5],
    ['Responded','10:05',0],['Located (arrival)','10:13',8],
    ['Departed (transport)','10:35',22],['Destination','10:45',10]
  ]);
  assert.deepEqual(jobMilestones(parseJobTimeline(pocsag(text))).map(r=>r[0]),
    ['Responded','Located (arrival)','Departed (transport)','Destination']);
  assert.deepEqual(location.parseLocation(refText,'nz',null,'POCSAG1200'),{lat:null,lng:null,candidates:[]});
  assert.equal(parseJobTimeline(pocsag(refText.replace("Rec'd","Rec’d"))).dispatch,'10:05');
  const delayed=parseJobTimeline(pocsag(refText.replace('Resp:10:05','Resp:10:07')));
  assert.equal(delayed.intervals.dispatchToLocated,8);
  assert.equal(delayed.intervals.toLocated,6);
});
test('abbreviated Ref validation and midnight handling',()=>{
  const midnight=parseJobTimeline(pocsag(refText.replace('10:00','23:55')
    .replaceAll('10:05','00:00').replace('10:13','00:08').replace('10:35','00:30').replace('10:45','00:40')));
  assert.equal(midnight.rollover,true);
  assert.equal(midnight.intervals.receiptToDestination,45);
  const ambiguous=parseJobTimeline(pocsag(refText.replace('Disp:10:05','Disp:09:05')));
  assert.equal(ambiguous.intervals,null);
  assert.equal(jobMilestones(ambiguous).length,6);
  assert.ok(jobMilestones(ambiguous).every(r=>r[2]==null));
  for(const bad of [refText.replace('10:13','24:00'),refText.replace('10:13','10:60'),
    refText.replace('Disp:10:05',''),refText+' (Part 1 of 2)',refText+'\u0001',
    refText.replace("Rec'd","Unrelated")])assert.equal(parseJobTimeline(pocsag(bad)),null,bad);
  assert.equal(parseJobTimeline({...pocsag(refText),multipart_status:'inferred'}),null);
  assert.equal(parseJobTimeline(flex(refText)),null);
});
test('bare ambulance Ref callsign and omitted receipt, without fabricating a time',()=>{
  const bare=refText.replace('Unit:','').replace("Rec'd:10:00",'').replace('Resp:10:05','Resp:10:06');
  const t=parseJobTimeline(pocsag(bare));
  assert.equal(t.unit,'EXAM2');
  assert.equal(t.received,undefined);
  assert.equal(t.dispatch,'10:05');
  assert.deepEqual(t.intervals,{toLocated:7,onScene:22,transport:10,total:39,
    dispatchToResponse:1,dispatchToLocated:8,dispatchToDestination:40});
  assert.deepEqual(jobMilestones(t),[
    ['Dispatched','10:05',null],['Responded','10:06',1],['Located (arrival)','10:13',7],
    ['Departed (transport)','10:35',22],['Destination','10:45',10]
  ]);
  assert.deepEqual(location.parseLocation(bare,'nz',null,'POCSAG1200'),{lat:null,lng:null,candidates:[]});
  assert.equal(parseJobTimeline(pocsag('Unit:'+bare)).received,undefined);
  assert.equal(parseJobTimeline(pocsag(refText.replace('Unit:',''))).received,'10:00');
  assert.equal(parseJobTimeline(pocsag(bare.replace('EXAM2','EXAMFRU'))).unit,'EXAMFRU');
  const midnight=parseJobTimeline(pocsag(bare.replace('10:05','23:55').replace('10:06','23:56')
    .replace('10:13','00:03').replace('10:35','00:25').replace('10:45','00:35')));
  assert.equal(midnight.rollover,true);
  assert.deepEqual(midnight.intervals,t.intervals);
  assert.equal(parseJobTimeline(pocsag(bare.replace('Loc:10:13','Loc:09:13'))).intervals,null);
  for(const bad of [bare.replace('EXAM2','NOTICE'),bare.replace('EXAM2','1234'),
    bare.replace('Disp:10:05',''),bare.replace('Resp:10:06',''),bare.replace('Loc:10:13','Loc:25:10'),
    bare.replace('Ref:',''),bare+' (Part 1 of 2)',bare+'\u0001'])assert.equal(parseJobTimeline(pocsag(bad)),null,bad);
  assert.equal(parseJobTimeline(flex(bare)),null);
  assert.equal(parseJobTimeline({...pocsag(bare),multipart_status:'partial'}),null);
});
test('FENZ literal event number exact matching and FTS query, no alias or prefix false positives',()=>{
  assert.equal(event.normalizeFenzEvent(' #f1234567 '),'F1234567');
  const rows=[flex('SAMPLE #F1234567'),flex('SAMPLE #f1234567. Other'),flex('SAMPLE #F12345670'),flex('SAMPLE #F1234567A'),flex('F1234567'),pocsag('SAMPLE #F1234567'),flex('Other'),flex('SAMPLE #F1234567; #F7654321')];
  for(const [i,m] of rows.entries()){
    assert.deepEqual(event.fenzEventIds(m),uiEvent.fenzEventIds(m));
    assert.equal(event.matchesFenzEvent(m,'F1234567'),[0,1,7].includes(i));
  }
  // Both application search routes keep the exact-token search paths.
  assert.match(readFileSync(new URL('../../backend/src/services/database.js',import.meta.url),'utf8'),/matchesFenzEvent\(row,event\)/);
  assert.match(readFileSync(new URL('../../backend/src/services/archive.js',import.meta.url),'utf8'),/UPPER\(m.message\) GLOB/);
});
