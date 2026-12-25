'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createMultipart} = require('../../backend/src/services/flexMultipart');
const {parseLocation} = require('../../backend/src/utils/parseLocation');
const {parseFenz} = require('../../backend/src/utils/nzFenzGeocode');
const {updateDecodedMessage} = require('../../backend/src/services/messageLocation');
const {recordDecoded,getReceiverDiagnostics} = require('../../backend/src/services/receiverDiagnostics');
// Mock config's storage dependencies rather than deploying a real DB.
const dbPath = require.resolve('../../backend/src/services/database');
const mem = new Map();
require.cache[dbPath] = {id:dbPath,filename:dbPath,loaded:true,exports:{
  getSetting:(k,d)=>mem.has(k)?mem.get(k):d,setSetting:(k,v)=>mem.set(k,v),
  normCapcode:c=>String(Number(c)),groupMatchesSelection:()=>false
}};
const dedup=require('../../backend/src/services/dedup');
const config=require('../../backend/src/services/config');
const a={protocol:'FLEX',funcbits:3,capcode:'12345'};
function page(text,frame='03.010.A',capcode='12345'){
 return {...a,capcode,message:text,raw:'FLEX_NEXT|1600/2|'+frame+'|00000'+capcode+'|SS|5|ALN|3.0.K|'+text};
}
test('dedup identity includes exact protocol and function and multipart status',()=>{
 dedup.clearCache();
 dedup.recordInsert('12345','TEST CONTENT',1,'FLEX',3);
 assert.equal(dedup.evaluate('12345','TEST CONTENT','FLEX',3).duplicate,true);
 assert.equal(dedup.evaluate('12345','TEST CONTENT','POCSAG1200',3).duplicate,false);
 assert.equal(dedup.evaluate('12345','TEST CONTENT','FLEX',1).duplicate,false);
 assert.equal(dedup.evaluate('12345','TEST CONTENT','FLEX',3,'partial').duplicate,false);
 assert.equal(dedup.evaluate('12345','TEST CONTENT 2','FLEX',3).duplicate,false);
 dedup.recordInsert('12345','ordinary dispatch message',2,'POCSAG1200',3);
 assert.equal(dedup.evaluate('12345','ordinary dispatch message','POCSAG512',3).duplicate,false);
});
test('multipart strict identifier and adjacent-frame opt-in, original raw preserved',()=>{
 let clock=0;
 const first=page('(TEST101) MIN 12 ALPHA RD EXAMPLE CITY. (Part 1 of 2)');
 const last=page('SYNTHETIC DESCRIPTION #F1234567 (Part 2 of 2)','03.011.A');
 let m=createMultipart({now:()=>clock});
 assert.equal(m.accept(first,'one','100.125M').multipart_status,'partial');
 clock=1800; assert.equal(m.accept(last,'one','100.125M').multipart_status,'partial');
 m=createMultipart({now:()=>clock,allowAdjacent:true});
 m.accept(first,'one','100.125M'); clock+=1800;
 const result=m.accept(last,'one','100.125M');
 assert.equal(result.multipart_status,'inferred');
 assert.equal(result.raw,first.raw+'\n'+last.raw);
 assert.match(result.message,/ALPHA RD.*DESCRIPTION/);
 assert.doesNotMatch(result.message,/Part [12] of 2/);
 const identified=page('(TEST101) MIN 12 ALPHA RD EXAMPLE CITY. #F1234567 (Part 1 of 2)');
 m=createMultipart({now:()=>clock});
 m.accept(identified,'one','100.125M');clock+=1800;
 assert.equal(m.accept(last,'one','100.125M').multipart_status,'verified');
});
test('multipart refuses cross-receiver, cross-frequency, conflicting ID, ambiguity, expiry and skipped frames for inferred pairing',()=>{
 const first=page('(TEST101) MIN 12 ALPHA RD EXAMPLE CITY. (Part 1 of 2)');
 const last=page('SYNTHETIC DESCRIPTION #F1234567 (Part 2 of 2)','03.011.A');
 let clock=0;
 function attempt(firstPage=first,lastPage=last,source='one',freq='100.125M',delta=1800,competing=false) {
  const m=createMultipart({now:()=>clock,allowAdjacent:true});
  m.accept(firstPage,'one','100.125M');
  if(competing)m.accept(firstPage,'one','100.125M');
  clock+=delta;
  return m.accept(lastPage,source,freq).multipart_status;
 }
 assert.equal(attempt(first,last,'two'),'partial');
 assert.equal(attempt(first,last,'one','100.225M'),'partial');
 assert.equal(attempt(page('(TEST101) MIN 12 ALPHA RD EXAMPLE CITY. #F8765432 (Part 1 of 2)')),'partial');
 assert.equal(attempt(first,last,'one','100.125M',6000),'partial');
 assert.equal(attempt(first,last,'one','100.125M',1800,true),'partial');
 assert.equal(attempt(first,page(last.message,'03.012.A')),'partial');
});
test('test filter is opt-in, whole-word, normalized and restricted to configured CAPCODEs',()=>{
 config.saveFeedFilter(1,{mode:'show_all',test_capcodes:['00012345']});
 const f=config.getFeedFilter(1);
 assert.deepEqual(f.test_capcodes,['12345']);
 assert.equal(config.passesFeedFilterWithConfig({...a,message:'Network TEST 123'},f),false);
 assert.equal(config.passesFeedFilterWithConfig({...a,message:'Contest notice'},f),true);
 assert.equal(config.passesFeedFilterWithConfig({...a,message:'Other message'},f),true);
 assert.equal(config.passesFeedFilterWithConfig({...a,capcode:'555',message:'Network TEST'},f),true);
 assert.equal(config.passesFeedFilterWithConfig({...a,message:'Network TEST'},config.getFeedFilter(2)),true);
});
test('new POCSAG road reference requires labelled road/locality and no house number',()=>{
 const ok=parseLocation('TEST ; Flat/Unit: /ALPHA RD EXAMPLE SUBURB','nz',null,'POCSAG1200');
 assert.equal(ok.candidates.nzPocsagRoad,true);
 assert.deepEqual([...ok.candidates],['ALPHA RD EXAMPLE SUBURB']);
 for(const text of ['TEST ; Flat/Unit: /12 ALPHA RD EXAMPLE SUBURB','TEST ; Flat/Unit: /ALPHA RD & BETA ST EXAMPLE SUBURB','TEST ; Flat/Unit: /STATE HIGHWAY 2 EXAMPLE SUBURB','TEST ; Flat/Unit: /ALPHA RD EXAMPLE SUBURB <DEL>']) {
  assert.notEqual(parseLocation(text,'nz',null,'POCSAG1200').candidates.nzPocsagRoad,true);
 }
 assert.notEqual(parseLocation('TEST ; Flat/Unit: /ALPHA RD EXAMPLE SUBURB','nz',null,'FLEX').candidates.nzPocsagRoad,true);
 assert.match(parseFenz('(TEST101) MIN 12 ALPHA CRT EXAMPLE CITY. (XStr BETA RD/GAMMA RD) #F1234567').addresses[0],/COURT/);
});
test('provenance guard rejects revision under incorrect protocol',()=>{
 let db;
 try { const DB = require(process.env.ALNZ_TEST_SQLITE_MODULE || '../../backend/node_modules/better-sqlite3'); db=new DB(':memory:'); }
 catch(e) { if(e.code!=='MODULE_NOT_FOUND') throw e; const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(':memory:'); }
 db.exec(`CREATE TABLE messages(id INTEGER PRIMARY KEY,protocol TEXT,funcbits INTEGER,message TEXT,raw TEXT,lat REAL,lng REAL,location_approximate INTEGER,client_id TEXT,receiver_serial TEXT,frequency TEXT,multipart_status TEXT);
 INSERT INTO messages VALUES(1,'FLEX',3,'old','raw',NULL,NULL,0,NULL,NULL,NULL,NULL)`);
 assert.equal(updateDecodedMessage(db,1,'wrong','new',{protocol:'POCSAG1200',funcbits:3}),undefined);
 assert.equal(db.prepare('SELECT message FROM messages').get().message,'old');
 assert.ok(updateDecodedMessage(db,1,'right','new',{protocol:'FLEX',funcbits:3,client_id:'synthetic',receiver_serial:'0123',frequency:'100.125M'}));
 assert.equal(db.prepare('SELECT frequency FROM messages').get().frequency,'100.125M');
 db.close();
});
test('receiver counters separate source and protocol; no payload stored',()=>{
 const x=recordDecoded({...a,message:'synthetic'},'one','100.125M','123');
 x.increment('stored');recordDecoded({...a,message:'<DEL>'},'one','100.125M','123');
 recordDecoded({...a,protocol:'POCSAG1200',message:''},'two','100.225M','456');
 const d=getReceiverDiagnostics();
 assert.equal(d.rows.length,2);assert.equal(d.rows[0].decoded,2);
 assert.equal(d.rows[0].suspected_corrupt,1);assert.equal(d.rows[1].empty,1);
 assert.equal(JSON.stringify(d).includes('synthetic'),false);
});

test('timestamped FLEX multipart matching uses frame mode, not wall-clock timestamp',()=>{
 const modernPage=(text,frame,ts,flags='K.0/3.N1.R0.K+.SIG+')=>({...a,message:text,raw:'FLEX_NEXT|'+ts+'|1600/2|'+frame+'|0000012345|S|ALN|'+flags+'|'+text});
 const first=modernPage('(TEST101) MIN 12 ALPHA RD EXAMPLE CITY. #F1234567 (Part 1 of 2)','03.010.A','2026-01-01 12:00:00+13:00');
 const final=modernPage('SYNTHETIC DESCRIPTION #F1234567 (Part 2 of 2)','03.011.A','2026-01-01 12:00:02+13:00');
 let clock=0;
 let m=createMultipart({now:()=>clock});
 assert.equal(m.accept(first,'fixture','fixture-band').multipart_status,'partial');
 clock=1800;
 assert.equal(m.accept(final,'fixture','fixture-band').multipart_status,'verified');
 m=createMultipart({now:()=>clock});
 const incomplete=modernPage(final.message,'03.011.A','2026-01-01 12:00:02+13:00','PARTIAL.N1.K+');
 m.accept(first,'fixture','fixture-band');clock+=1800;
 assert.equal(m.accept({...incomplete,multipart_status:'partial'},'fixture','fixture-band').multipart_status,'partial');
});
