'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createMonitor,defaultConfig,MINUTE}=require('../../backend/src/services/systemHealthModel');
const {createQualityWindow,buildConditions}=require('../../backend/src/services/healthConditions');
const {createMetrics}=require('../../backend/src/services/healthMetrics');
const {createDelivery,fingerprint,payloadFor,url}=require('../../backend/src/services/systemHealthDelivery');
const {checkDatabase}=require('../../backend/scripts/healthIntegrity');
const BASE=Date.UTC(2026,11,26);
const owner={orgId:1,userId:3};
function fixture(){
  let clock=BASE,saved=null,fail=false;
  const create=()=>createMonitor({now:()=>clock,load:()=>structuredClone(saved),save:v=>{if(fail)throw Error('DB blocked');saved=structuredClone(v);}});
  let m=create();assert.ok(m.initialize());
  return {get m(){return m;},advance(n){clock+=n*MINUTE;},reload(){m=create();assert.ok(m.initialize());},block(v){fail=v;},config(enabled=true){const c=defaultConfig();c.enabled=enabled;c.channels.email=true;m.configure(c,owner);}};
}
const condition=(state,extra={})=>({key:'receiver:a',category:'receiver',label:'Synthetic receiver',detail:'Aggregate pipeline observation',state,...extra});
test('opt-in external notifications, one outage/recovery, persisted state and unknown measurements',()=>{
  const f=fixture();
  assert.equal(f.m.scan([condition('bad')]),null);
  assert.equal(f.m.snapshot().active.length,1);
  f.m.scan([condition('ok')]);assert.equal(f.m.snapshot().active.length,0);
  f.config();
  let batch=f.m.scan([condition('bad')]);assert.equal(batch.events.length,1);
  assert.equal(batch.events[0].type,'alert');f.m.outcome(batch,'Email accepted');
  f.advance(1);f.reload();
  assert.equal(f.m.scan([condition('bad')]),null);
  assert.equal(f.m.scan([condition('unknown')]),null);assert.equal(f.m.snapshot().active.length,1);
  assert.equal(f.m.scan([condition('ok')],{paused:true}),null);
  assert.equal(f.m.snapshot().active.length,1);
  batch=f.m.scan([condition('ok')]);assert.equal(batch.events[0].type,'restored');
  assert.equal(f.m.scan([condition('ok')]),null);assert.equal(f.m.snapshot().active.length,0);
});
test('debounce, deliberate disable/retune clears without false recovery; no retroactive notifications',()=>{
  const f=fixture();f.config();
  assert.equal(f.m.scan([condition('bad',{delayMs:2*MINUTE})]),null);
  f.advance(1);f.m.scan([condition('ok')]);f.advance(1);
  assert.equal(f.m.scan([condition('bad',{delayMs:2*MINUTE})]),null);
  f.advance(2);assert.equal(f.m.scan([condition('bad',{delayMs:2*MINUTE})]).events.length,1);
  assert.equal(f.m.scan([condition('inactive')]),null);assert.equal(f.m.snapshot().history[0].type,'cleared');
  f.m.scan([condition('bad')]);f.config(false);f.config(true);
  assert.equal(f.m.scan([condition('ok')]),null);
  f.m.scan([condition('bad')]);assert.equal(f.m.scan([],{completeCategories:['receiver']}),null);
  assert.equal(f.m.snapshot().history[0].type,'cleared');
});
test('durable rate limit, batch cap and test cooldown, fail-closed storage',()=>{
  const f=fixture();f.config();
  for(let i=0;i<12;i++){assert.ok(f.m.scan([condition('bad',{key:'rx'+i})]));f.advance(1);}
  f.reload();
  assert.equal(f.m.scan([condition('bad',{key:'rate'})]),null);assert.equal(f.m.snapshot().history[0].delivery,'rate limited');
  f.advance(61);
  const batch=f.m.scan(Array.from({length:30},(_,i)=>condition('bad',{key:'batch'+i})));
  assert.equal(batch.events.length,12);assert.equal(batch.omitted,18);
  assert.equal(f.m.reserveTest().events[0].type,'test');assert.throws(()=>f.m.reserveTest(),/one minute/);
  f.advance(2);f.block(true);assert.equal(f.m.scan([condition('bad',{key:'diskblock'})]),null);
  assert.match(f.m.snapshot().persistenceError,/blocked/);assert.throws(()=>f.m.reserveTest(),/blocked/);
  f.block(false);f.advance(2);assert.ok(f.m.scan([condition('bad',{key:'diskblock'})]));
});
test('invalid settings, destination fingerprints and stale owner data are rejected or hidden',()=>{
  const f=fixture(),c=defaultConfig();c.enabled=true;
  assert.throws(()=>f.m.configure(c,owner),/destination/);
  c.channels.discord=true;assert.throws(()=>f.m.configure(c,owner),/Approve/);
  const fp='a'.repeat(64);f.m.configure(c,owner,{discord:fp,webhook:null});
  assert.equal(f.m.snapshot().config.bindings,undefined);
  c.thresholds.diskFreePercent=0;assert.throws(()=>f.m.configure(c,owner,{discord:fp,webhook:null}),/threshold/);
  assert.equal(createMonitor({load:()=>({schema:9})}).initialize(),false);
});
test('quality window deltas use decoder epoch, age out and require a minimum sample size',()=>{
  let t=BASE;const sample=createQualityWindow(()=>t),v=(since,n,c)=>({since,rows:[{source_id:'a',frequency:'157.9M',protocol:'FLEX',decoded:n,suspected_corrupt:c}]});
  assert.equal(sample(v('epoch',100,30))[0].decoded,0);
  t+=MINUTE;const q=sample(v('epoch',200,70))[0];assert.equal(q.decoded,100);assert.equal(q.percent,40);
  t+=MINUTE;assert.equal(sample(v('new',5000,1000))[0].decoded,0);
  t+=MINUTE;assert.equal(sample(v('new',5010,1000))[0].decoded,10);
  for(let i=0;i<16;i++){t+=MINUTE;sample(v('new',5010,1000));}
  assert.equal(sample(v('new',5010,1000))[0].decoded,0);
  const cfg=defaultConfig();
  const s={expectedRunning:true,local:[{source_id:'a',label:'A',frequency:'157.9M',protocols:['FLEX'],running:true}],quality:[q],
    metrics:{since:new Date(BASE).toISOString(),restarts:[{source_id:'a',recent:3}]},
    host:{temperatureC:90,disk:{total:100,avail:5},databaseDisk:{total:100,avail:5,sameAsRoot:true},power:{undervoltage:true,throttling:false}},
    protocols:{rows:[{key:'a-FLEX',source_id:'a',protocol:'FLEX',enabled:true,status:'overdue',thresholdMinutes:30}]},
    integrity:{checkedAt:new Date(t).toISOString(),checks:[{database:'live',status:'corrupt'}]},update:{phase:'rolled-back'}};
  const a=buildConditions(s,cfg,t).conditions;
  for(const category of ['corruption','restarts','temperature','disk','power','protocol','integrity','update'])assert.ok(a.some(x=>x.category===category&&x.state==='bad'),category);
  assert.equal(a.filter(x=>x.category==='disk'&&x.state==='bad').length,1);
  s.expectedRunning=false;s.quality=[];assert.ok(buildConditions(s,cfg,t).conditions.filter(x=>x.category==='receiver'||x.category==='corruption').every(x=>x.state==='inactive'));
  s.expectedRunning=true;s.quality=[{...q,decoded:10}];
  assert.equal(buildConditions(s,cfg,t).conditions.find(x=>x.category==='corruption').state,'unknown');
});
test('aggregate lookup and restart counters are bounded and exclude input text',()=>{
  let t=BASE;const m=createMetrics(()=>t);
  m.recordGeocode({lat:1,lng:2,query:'PRIVATE ADDRESS'});
  m.recordGeocode({lat:1,lng:2,provider:'linz_road_reference'});m.recordGeocode(null);m.recordGeocode(null,true);
  m.recordRestart('a');m.recordRestart('a');assert.equal(m.snapshot().restarts[0].recent,2);
  t+=16*MINUTE;assert.deepEqual(m.snapshot().restarts[0],{source_id:'a',recent:0,total:2});
  assert.deepEqual(m.snapshot().geocoding,{resolved:1,approximate:1,unresolved:1,errors:1});
  assert.doesNotMatch(JSON.stringify(m.snapshot()),/PRIVATE ADDRESS/);
});
test('explicit destination routing, signed webhook, no redirects or pager payload; changed destination and revoked administrator block',async()=>{
  const calls=[],discord='https://discord.com/api/webhooks/123/fixture',hook='https://example.invalid/health',secret='fixture-key';
  let user={id:3,org_id:1,is_platform_admin:1,role:'admin',email:'fixture@example.invalid'},hookURL=hook,discordURL=discord;
  const d=createDelivery({getUser:()=>user,getEmail:()=>({enabled:true,host:'fixture',user:'fixture'}),
    getDiscord:id=>{assert.equal(id,1);return {enabled:true,url:discordURL};},
    getHooks:id=>{assert.equal(id,1);return [{id:8,url:hookURL,secret,enabled:1},{id:9,url:'https://other.invalid/',enabled:1}];},
    sendEmail:async(_smtp,p)=>calls.push(['email',p]),
    sendWebPush:async(id,p)=>{assert.equal(id,3);calls.push(['push',p]);return {accepted:1,total:1};},
    sendNativePush:async()=>({accepted:0,total:0}),
    fetcher:async(target,o)=>{calls.push(['fetch',target,o]);return {ok:true};},timeout:fn=>fn()});
  const cfg={...defaultConfig(),owner,channels:{email:true,discord:true,push:true,webhookId:8},
    bindings:{discord:fingerprint(discord),webhook:fingerprint(hook,secret)}};
  const batch={config:cfg,omitted:0,events:[{...condition('bad'),type:'alert',at:BASE,capcode:'PRIVATE',message:'PRIVATE'}]};
  const result=await d.send(batch);assert.match(result,/Email accepted/);assert.match(result,/Push 1\/1 accepted/);
  assert.equal(calls.length,4);
  const w=calls.find(x=>x[1]===hook)[2],body=JSON.parse(w.body);
  assert.equal(w.redirect,'error');assert.equal(body.type,'system_health');
  assert.equal(w.headers['X-PagerMonitor-Signature'],'sha256='+crypto.createHmac('sha256',secret).update(w.body).digest('hex'));
  assert.doesNotMatch(JSON.stringify(payloadFor(batch)),/PRIVATE|capcode/);
  assert.equal(JSON.parse(calls.find(x=>x[1]===discord)[2].body).allowed_mentions.parse.length,0);
  calls.length=0;hookURL='https://different.invalid/';discordURL='https://discord.com/api/webhooks/123/changed';
  assert.match(await d.send(batch),/reapprove/);assert.equal(calls.filter(x=>x[0]==='fetch').length,0);
  calls.length=0;user={...user,is_platform_admin:0};assert.match(await d.send(batch),/Blocked/);assert.equal(calls.length,0);
  assert.equal(url('https://user:password@discord.com/api/webhooks/1/token',true),null);
  assert.equal(url('https://example.invalid/api/webhooks/1/token',true),null);
});
test('read-only SQLite checker: successful, explicit corruption, missing archive, unavailable, no content leakage',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nz-health-')),fixture=path.join(dir,'fixture.db');fs.writeFileSync(fixture,'synthetic');
  try{
    class Healthy{constructor(_file,opts){assert.equal(opts.readonly,true);assert.equal(opts.fileMustExist,true);}pragma(sql){assert.equal(sql,'query_only = ON');}prepare(sql){assert.equal(sql,'PRAGMA quick_check(1)');return {all:()=>[{quick_check:'ok'}]};}close(){}}
    class Corrupt extends Healthy{prepare(){return {all:()=>[{quick_check:'PRIVATE ERROR'}]};}}
    class Busy{constructor(){throw Object.assign(Error('private detail'),{code:'SQLITE_BUSY'});}}
    assert.deepEqual(checkDatabase(fixture,'live',Healthy),{database:'live',status:'ok'});
    assert.deepEqual(checkDatabase(fixture,'live',Corrupt),{database:'live',status:'corrupt'});
    assert.deepEqual(checkDatabase(fixture,'live',Busy),{database:'live',status:'unavailable'});
    assert.deepEqual(checkDatabase(path.join(dir,'absent'),'archive',Healthy),{database:'archive',status:'not_present'});
    assert.equal(fs.readFileSync(fixture,'utf8'),'synthetic');
  }finally{fs.rmSync(dir,{recursive:true});}
});
test('health routes require platform administration; read-only worker and service start/stop',()=>{
  const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
  const routes=read('backend/src/routes/admin.js');
  for(const [method,url] of [['get',''],['put','/config'],['post','/test'],['post','/integrity']])
    assert.ok(routes.includes(`router.${method}('/system/health${url}',platformOnly`));
  const index=read('backend/src/index.js');assert.match(index,/systemHealth\.start\(\)/);assert.match(index,/systemHealth\.stop\(\)/);
  assert.match(read('backend/src/utils/parseLocation.js'),/metrics\.recordGeocode\(result\)/);
  assert.match(read('backend/src/services/sdr.js'),/expectedRunning=false/);
});
test('actual SQLite fixture remains unchanged after a read-only quick check', t=>{
  let Native;
  try{Native=require('../../backend/node_modules/better-sqlite3');}
  catch(_){
    try{
      const {DatabaseSync}=require('node:sqlite');
      Native=class{
        constructor(file,opts={}){this.db=new DatabaseSync(file,{readOnly:!!opts.readonly});}
        exec(s){this.db.exec(s);}
        pragma(s){this.db.exec('PRAGMA '+s);}
        prepare(s){return this.db.prepare(s);}
        close(){this.db.close();}
      };
    }catch(_){t.skip('No SQLite native adapter available');return;}
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nz-health-real-')),file=path.join(dir,'fixture.db');
  try{
    const db=new Native(file);db.exec("CREATE TABLE sample (value TEXT); INSERT INTO sample VALUES ('synthetic');");db.close();
    const before=fs.readFileSync(file);
    assert.deepEqual(checkDatabase(file,'live',Native),{database:'live',status:'ok'});
    assert.deepEqual(fs.readFileSync(file),before);
    const verify=new Native(file,{readonly:true});assert.equal(verify.prepare('SELECT value FROM sample').get().value,'synthetic');verify.close();
  }finally{fs.rmSync(dir,{recursive:true});}
});
