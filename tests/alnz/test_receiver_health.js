'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createDiagnostics} = require('../../backend/src/services/receiverDiagnostics');
const {parseThrottled} = require('../../backend/src/services/hostDiagnostics');
function database() {
  try {const DB=require(process.env.ALNZ_TEST_SQLITE_MODULE || '../../backend/node_modules/better-sqlite3'); return new DB(':memory:');}
  catch(e) { if(e.code!=='MODULE_NOT_FOUND') throw e; const {DatabaseSync}=require('node:sqlite'); return new DatabaseSync(':memory:');}
}
const hour=3600000, initial=Date.UTC(2026,0,1,12,30);
test('hourly aggregates survive restart, flush once, and retain zero message contents',()=>{
  const db=database(); let now=initial;
  let d=createDiagnostics({now:()=>now}); assert.ok(d.start(db));
  d.recordDecoded({protocol:'FLEX',message:'SYNTHETIC PRIVATE PAYLOAD',capcode:'1234567'},'fixture','fixture-band','fixture-serial').increment('stored');
  d.recordDecoded({protocol:'FLEX',message:'<DEL>'},'fixture','fixture-band','fixture-serial').increment('deduped');
  d.recordDecoded({protocol:'POCSAG1200',message:''},'fixture','fixture-band','fixture-serial');
  d.recordFailure('fixture','fixture-band','fixture-serial',true);
  assert.equal(d.history().rows.length,0);
  assert.ok(d.flush());
  assert.ok(d.flush());
  const pre=d.history();
  assert.equal(pre.hourly[0].decoded,3);
  assert.equal(pre.hourly[0].stored,1);
  assert.equal(pre.hourly[0].suspected_corrupt,1);
  assert.equal(pre.hourly[0].empty,1);
  assert.equal(pre.hourly[0].deduped,1);
  assert.equal(pre.hourly[0].failures,1);
  assert.equal(pre.hourly[0].watchdogs,1);
  assert.equal(pre.rows.length,3);
  assert.doesNotMatch(JSON.stringify(pre),/PRIVATE PAYLOAD|1234567|<DEL>/);
  d.stop();
  now+=hour;
  d=createDiagnostics({now:()=>now}); assert.ok(d.start(db));
  assert.equal(d.snapshot().rows.length,0);
  assert.equal(d.history().hourly.reduce((sum,r)=>sum+r.decoded,0),3);
  d.recordDecoded({protocol:'FLEX',message:'test'},'fixture','fixture-band','fixture-serial').increment('stored');
  d.stop();
  const persisted=db.prepare('SELECT SUM(decoded) AS n,SUM(stored) AS stored FROM receiver_hourly').get();
  assert.equal(persisted.n,4); assert.equal(persisted.stored,2); db.close();
});
test('24-hour window and 7-day storage retention are separate; diagnostics do not delete messages',()=>{
  const db=database(); db.exec('CREATE TABLE messages (id INTEGER PRIMARY KEY); INSERT INTO messages VALUES (1)');
  let now=initial; const d=createDiagnostics({now:()=>now}); d.start(db);
  d.recordDecoded({protocol:'FLEX',message:'sample'},'fixture','band','serial');
  d.flush(); now+=25*hour; d.flush();
  assert.equal(d.history(24).rows.length,0);
  assert.equal(d.history(168).rows.length,1);
  now+=144*hour; d.flush();
  assert.equal(d.history(168).rows.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  d.stop();db.close();
});
test('unavailable storage does not interrupt receiver counts; retries do not double count',()=>{
  const db=database(); const d=createDiagnostics({now:()=>initial}); d.start(db);
  d.recordDecoded({protocol:'FLEX',message:'sample'},'fixture','band','serial').increment('stored');
  db.exec('BEGIN');
  assert.equal(d.flush(),false);
  assert.equal(d.snapshot().rows[0].decoded,1);
  db.exec('ROLLBACK');
  assert.ok(d.flush());
  assert.equal(d.history().rows[0].decoded,1);
  d.stop();db.close();
});
test('throttling parser distinguishes current and past status and unknown output',()=>{
  assert.deepEqual(parseThrottled('throttled=0x0\n'),{undervoltage:false,throttling:false,undervoltageSinceBoot:false,throttlingSinceBoot:false});
  assert.deepEqual(parseThrottled('throttled=0x50001'),{undervoltage:true,throttling:false,undervoltageSinceBoot:true,throttlingSinceBoot:true});
  assert.equal(parseThrottled('unavailable'),null);
});
test('dependency inventory parses cached APT versions without mistaking them for upstream versions',()=>{
  const {parsePolicy,parseMultimonHelp}=require('../../backend/src/services/dependencyInventory');
  const policy=parsePolicy('multimon-ng:\n  Installed: 1.2.0-1\n  Candidate: 1.3.0-1\n  Version table:\nrtl-sdr:arm64:\n  Installed: (none)\n  Candidate: 2.0.0-1\nother:\n  Installed: unrelated\n');
  assert.deepEqual(policy,{'multimon-ng':{installed:'1.2.0-1',candidate:'1.3.0-1'},'rtl-sdr':{installed:null,candidate:'2.0.0-1'}});
  assert.deepEqual(parseMultimonHelp('multimon-ng 1.3.1\nAvailable demodulators: POCSAG512 FLEX FLEX_NEXT\n'),{version:'1.3.1',flexNext:true});
  assert.deepEqual(parseMultimonHelp('multimon-ng 1.3.1\nAvailable demodulators: FLEX\n'),{version:'1.3.1',flexNext:false});
  assert.deepEqual(parseMultimonHelp('unavailable'),{version:null,flexNext:null});
});
