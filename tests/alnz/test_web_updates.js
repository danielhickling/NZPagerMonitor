'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const R=require('../../backend/src/services/dependencyRuntime');
const S=require('../../backend/src/services/updateJobState');
const {createCoordinator}=require('../../backend/src/services/webUpdateJob');
const M=require('../../tools/nz/dependency-maintenance');
const sha='a'.repeat(40), id='stack-'+'b'.repeat(24), id2='stack-'+'c'.repeat(24);
const later=()=>new Promise(r=>setImmediate(r));
function fixture(t,options={}){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'nzpm-job-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const store=S.createStore(base);
  let running='system', app=sha, order=[], checks=0;
  const set=(value)=>R.writeSelection(base,value);
  const read=()=>R.readSelection(base);
  const config={
    store,readSelection:read,writeSelection:set,load:n=>assert.ok(n==='system'||R.STACK_ID.test(n)),
    select:n=>{running=n;order.push(n);},
    restart:async()=>{order.push('receiver-restart');},
    health:()=>({ok:true,gitHash:app,dependencyStack:running,dependencyMode:running==='system'?'system':'managed',sdr:{configured:2,ready:2}}),
    verify:async(commit,n,count)=>{checks++;assert.equal(commit,sha);assert.equal(n,running);assert.equal(count,2);return true;},
    stage:async(j,log)=>{assert.equal(store.read().phase,'staging');log('Synthetic checks passed');return {candidate:id,before:read(),configured:2};},
    appStage:async(j,log)=>{log('Application staged');order.push('application-stage');},
    appRestart:async()=>{order.push('service-restart');},
    identity:()=>app,checkout:async()=>true,lock:async()=>()=>{},localEnabled:()=>true,
    ...options
  };
  const coordinator=createCoordinator(config);
  const wait=async phase=>{
    for(let i=0;i<100;i++){const j=store.read();if(j?.phase===phase)return j;await later();}
    assert.fail('Expected '+phase+'; got '+JSON.stringify(store.read()));
  };
  return {base,store,config,coordinator,read,set,wait,order,checks:()=>checks,setApp:v=>{app=v;},setRunning:v=>{running=v;}};
}
test('dependency-only job survives browser disconnect and verifies before finalizing',async t=>{
  const f=fixture(t);
  f.config.verify=async(_sha,n,count)=>{
    assert.equal(f.read().pending,true);assert.equal(f.read().webJob,f.store.read().id);
    assert.equal(n,id);assert.equal(count,2);return true;
  };
  const c=createCoordinator(f.config);
  c.start('dependencies',sha,false);
  assert.throws(()=>c.start('dependencies',sha,false),/already running/);
  const j=await f.wait('done');
  assert.deepEqual(f.read(),{active:id,previous:'system',pending:false});
  assert.deepEqual(f.order,[id,'receiver-restart']);
  assert.ok(j.logs.includes('Synthetic checks passed'));
});
test('failed candidate activation restores previous receiver runtime automatically',async t=>{
  const f=fixture(t,{verify:async(_sha,n)=>n==='system'});
  f.coordinator.start('dependencies',sha,false);
  await f.wait('rolled-back');
  assert.deepEqual(f.read(),R.systemSelection());
  assert.deepEqual(f.order,[id,'receiver-restart','system','receiver-restart']);
});
test('successful app update resumes dependency work on the new service, without a browser',async t=>{
  const f=fixture(t);
  f.coordinator.start('application',sha,true);
  await f.wait('app-restart');
  assert.deepEqual(f.order,['application-stage','service-restart']);
  const fresh=createCoordinator({...f.config,store:S.createStore(f.base)});
  await fresh.resume();
  await f.wait('done');
  assert.deepEqual(f.order,['application-stage','service-restart',id,'receiver-restart']);
});
test('app-only update does not start dependency work after restart',async t=>{
  const f=fixture(t);
  f.coordinator.start('application',sha,false);
  await f.wait('app-restart');
  await createCoordinator(f.config).resume();
  await f.wait('done');
  assert.deepEqual(f.order,['application-stage','service-restart']);
});
test('interrupted activation boots previous selection and rolls back instead of retrying candidate',async t=>{
  const f=fixture(t);
  const j=f.store.create('dependencies',sha,false);
  f.store.change(j.id,{phase:'activating',before:R.systemSelection(),candidate:id,configured:2});
  f.set({active:id,previous:'system',pending:true,webJob:j.id});
  assert.equal(R.startupRuntime(f.base).id,'system');
  assert.equal(R.startupRuntime(f.base).mode,'system'); // even if the candidate files never survive
  await f.coordinator.resume();
  await f.wait('rolled-back');
  assert.deepEqual(f.read(),R.systemSelection());
});
test('failed or interrupted preparation leaves active runtime unchanged',async t=>{
  const f=fixture(t,{stage:async()=>{throw Error('compiler failure');}});
  f.coordinator.start('dependencies',sha,false);
  await f.wait('failed');
  assert.deepEqual(f.read(),R.systemSelection());
  assert.deepEqual(f.order,[]);
  const j=f.store.create('dependencies',sha,false);
  f.store.change(j.id,{phase:'staging'});
  await f.coordinator.resume();
  await f.wait('failed');
  assert.deepEqual(f.order,[]);
});
test('already current stages do not restart local receivers',async t=>{
  const f=fixture(t,{stage:async()=>({candidate:null,before:R.systemSelection(),configured:2})});
  f.coordinator.start('dependencies',sha,false);
  await f.wait('done');assert.deepEqual(f.order,[]);
});
test('operator can restore retained runtime without application restart',async t=>{
  const f=fixture(t);
  f.set({active:id,previous:'system',pending:false});f.setRunning(id);
  f.coordinator.start('rollback',sha,false);
  await f.wait('done');
  assert.deepEqual(f.read(),{active:'system',previous:id,pending:false});
  assert.deepEqual(f.order,['system','receiver-restart']);
});
test('old service commit cannot confirm an application restart',async t=>{
  const f=fixture(t);
  f.coordinator.start('application',sha,true);
  await f.wait('app-restart');
  f.setApp('d'.repeat(40));
  await f.coordinator.resume();
  await f.wait('failed');
  assert.deepEqual(f.order,['application-stage','service-restart']);
});
test('malformed job journal blocks new maintenance; logs bounded and tokenized URL redacted',t=>{
  const f=fixture(t);
  const j=f.store.create('dependencies',sha,false);
  f.store.change(j.id,{},Array(170).fill('https://user:token@example.invalid/'+ 'x'.repeat(600)));
  assert.equal(f.store.read().logs.length,150);
  assert.ok(f.store.read().logs.every(l=>l.length<=500&&!l.includes('token')));
  fs.writeFileSync(path.join(f.base,'web-job.json'),'corrupt');
  assert.throws(()=>f.store.create('dependencies',sha,false));
});
test('private APT configuration confines writes, clears hooks and retains authentication',t=>{
  const f=fixture(t), conf=M.prepareApt(f.base);
  const config=fs.readFileSync(conf,'utf8');
  for(const entry of ['Dir::State::lists','Dir::Cache::archives','Dir::Log','Dir::State::extended_states'])assert.ok(config.includes(entry+' "'+f.base+'/'));
  for(const hook of ['APT::Update::Pre-Invoke','APT::Update::Post-Invoke','APT::Update::Post-Invoke-Success','DPkg::Post-Invoke'])assert.ok(config.includes('#clear '+hook+';'));
  assert.match(config,/APT::Get::AllowUnauthenticated "false"/);
  assert.match(config,/APT::Update::Error-Mode "any"/);
  if(fs.existsSync('/usr/bin/apt-config')){
    const actual=execFileSync('/usr/bin/apt-config',['-c',conf,'dump'],{encoding:'utf8'});
    assert.ok(actual.includes('Dir::State::lists "'+f.base+'/lists"'));
    assert.ok(actual.includes('Dir::State::status "/var/lib/dpkg/status"'));
    assert.ok(!actual.split('\n').some(l=>/^APT::Update::(?:Pre-Invoke|Post-Invoke(?:-Success)?)::/.test(l)));
  }
});
test('maintenance shell lock refuses another CLI session while web job is reserved',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'nzpm-home-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const store=S.createStore(path.join(home,'.local/state/nz-pager-monitor/dependencies'));
  const job=store.create('dependencies',sha,false);
  const common=path.resolve(__dirname,'../../tools/nz/update-common.sh');
  const shell=env=>spawnSync('bash',['-c','source "$1"; lock_updates','test',common],{env:{...process.env,HOME:home,NZ_WEB_JOB_ID:'',...env},encoding:'utf8'});
  assert.notEqual(shell({}).status,0);
  assert.equal(shell({NZ_WEB_JOB_ID:job.id}).status,0);
  store.change(job.id,{phase:'done'});
  assert.equal(shell({}).status,0);
});
