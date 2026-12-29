'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createSupervision,catalogRows,protocolsFromArgs}=require('../../backend/src/services/protocolSupervision');
const MIN=60000, START=Date.UTC(2026,11,26,0);
const makeReceiver=(id,frequency,protocols=['FLEX_NEXT','POCSAG1200'])=>({source_id:id,label:id,frequency,protocols,running:true,startedAt:'epoch1',restartable:true});
function fixture(){
  let t=START, stored=null, paused=false, rejectSave=false;
  const rx=[makeReceiver('a','157.975M'),makeReceiver('b','157.950M')], requests=[], notifications=[];
  const create=()=>createSupervision({
    now:()=>t,list:()=>rx,load:()=>structuredClone(stored),
    save:v=>{if(rejectSave)throw Error('disk unavailable');stored=structuredClone(v);},
    maintenance:()=>paused,restart:r=>{requests.push({at:t,id:r.source_id,frequency:r.frequency});return true;},
    notify:v=>notifications.push(structuredClone(v))
  });
  let service=create();assert.equal(service.initialise(),true);service.tick();
  return {rx,requests,notifications,get service(){return service;},
    advance(minutes){t+=minutes*MIN;service.tick();},
    record(id,protocol){service.record(id,rx.find(r=>r.source_id===id).frequency,protocol);service.tick();},
    rules(configs){
      const rules=catalogRows(rx).filter(r=>configs.some(c=>c.id===r.source_id&&c.protocol===r.protocol)).map(r=>{
        const c=configs.find(c=>c.id===r.source_id&&c.protocol===r.protocol);
        return {source_id:r.source_id,frequency:r.frequency,protocol:r.protocol,enabled:c.enabled??true,thresholdMinutes:c.minutes??5,autoRestart:c.restart??false};
      });
      return service.setRules(rules);
    },
    row(id,protocol){return service.snapshot().rows.find(r=>r.source_id===id&&r.protocol===protocol);},
    event(type){return service.snapshot().events.filter(e=>e.type===type);},
    reload(){service.stop();service=create();assert.equal(service.initialise(),true);service.tick();},
    maintenance(value){paused=value;service.tick();},
    badDisk(value){rejectSave=value;},
    setStored(v){stored=v;service=create();return service.initialise();}
  };
}
test('FLEX_NEXT normalizes to FLEX; only actual configured decoder arguments count',()=>{
  assert.deepEqual(protocolsFromArgs(['-a','POCSAG1200','-a','FLEX','-a','FLEX_NEXT','-a','GSC','-t','raw']),['POCSAG1200','FLEX']);
  assert.equal(catalogRows([makeReceiver('x','157.9M'),makeReceiver('x','157.95M')]).length,0);
});
test('disabled by default; independent per source AND protocol; restore exactly once',()=>{
  const f=fixture();f.advance(100);
  assert.equal(f.row('a','FLEX').status,'disabled');assert.equal(f.event('overdue').length,0);
  f.rules([{id:'a',protocol:'FLEX'},{id:'a',protocol:'POCSAG1200'},{id:'b',protocol:'FLEX'}]);
  f.advance(4);f.record('a','POCSAG1200');f.record('b','FLEX_NEXT');f.advance(1);
  assert.equal(f.row('a','FLEX').status,'overdue');assert.equal(f.row('a','POCSAG1200').status,'healthy');
  assert.equal(f.row('b','FLEX').status,'healthy');assert.equal(f.service.alerts().length,1);
  f.record('b','FLEX');assert.equal(f.service.alerts().length,1);
  f.record('a','FLEX_NEXT');f.record('a','FLEX');
  assert.equal(f.row('a','FLEX').status,'healthy');assert.equal(f.event('restored').length,1);
  assert.equal(f.service.alerts().length,0);assert.equal(f.requests.length,0);
  assert.equal(f.notifications.flatMap(n=>n.transitions).filter(e=>e.type==='restored').length,1);
});
test('retune creates a new disabled identity; an old decode cannot affect the new frequency',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX'}]);f.record('a','FLEX_NEXT');
  f.rx[0].frequency='157.925M';f.service.tick();
  assert.equal(f.row('a','FLEX').enabled,false);assert.equal(f.row('a','FLEX').lastAt,null);
  f.service.record('a','157.975M','FLEX');f.service.tick();
  assert.equal(f.row('a','FLEX').lastAt,null);assert.equal(f.service.alerts().length,0);
});
test('startup, stopped receiver, web maintenance and timed pause provide a fresh grace period',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX',restart:true}]);f.advance(4);
  f.rx[0].running=false;f.service.tick();f.advance(60);
  assert.equal(f.row('a','FLEX').status,'waiting_pipeline');assert.equal(f.requests.length,0);
  f.rx[0].running=true;f.rx[0].startedAt='epoch2';f.service.tick();f.advance(4);
  f.maintenance(true);f.advance(60);assert.equal(f.row('a','FLEX').status,'paused');
  f.maintenance(false);f.advance(4);assert.equal(f.requests.length,0);
  f.service.setPause(15);f.advance(14);assert.equal(f.row('a','FLEX').status,'paused');
  f.advance(1);assert.equal(f.row('a','FLEX').status,'waiting');
  f.advance(4);assert.equal(f.requests.length,0);f.advance(1);assert.equal(f.requests.length,1);
});
test('restart attempts and outage history survive process restart; pause does not falsely restore',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX',restart:true}]);
  f.advance(5);assert.equal(f.requests.length,1);assert.equal(f.event('overdue').length,1);
  f.reload();f.advance(60);assert.equal(f.requests.length,1);assert.equal(f.event('overdue').length,1);
  f.service.setPause(15);assert.equal(f.service.alerts().length,0);assert.equal(f.event('restored').length,0);
  f.advance(15);assert.equal(f.row('a','FLEX').status,'overdue');assert.equal(f.requests.length,1);
  f.record('a','FLEX_NEXT');assert.equal(f.event('restored').length,1);
  f.reload();assert.equal(f.event('restored').length,1);
});
test('simultaneous protocol outages share one receiver restart; rate limits are durable',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX',restart:true},{id:'a',protocol:'POCSAG1200',restart:true}]);
  f.advance(5);assert.equal(f.requests.length,1);assert.equal(f.event('overdue').length,2);
  f.record('a','FLEX');f.record('a','POCSAG1200');f.advance(5);
  assert.equal(f.requests.length,1);assert.equal(f.event('restart_skipped').length,1);
  // New outages after the cooldown, including a reload; no more than 3/24h.
  for(let i=0;i<3;i++){
    f.advance(31);f.record('a','FLEX');f.record('a','POCSAG1200');f.reload();f.advance(5);
  }
  assert.equal(f.requests.length,3);assert.ok(f.event('restart_skipped').length>=2);
});
test('persistent storage failure blocks hardware action; validation rejects unsupported restart',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX',restart:true}]);f.badDisk(true);f.advance(5);
  assert.equal(f.requests.length,0);assert.match(f.service.snapshot().persistenceError,/blocked/);
  f.badDisk(false);f.advance(1);assert.equal(f.requests.length,0);
  f.rx[0].restartable=false;assert.throws(()=>f.rules([{id:'a',protocol:'FLEX',restart:true}]),/not supported/);
  assert.throws(()=>f.rules([{id:'a',protocol:'FLEX',minutes:1}]),/Invalid/);
  assert.throws(()=>f.service.setPause(1),/Invalid/);
  assert.equal(f.setStored({schema:123}),false);
  assert.ok(f.service.snapshot().persistenceError);
});
test('restoration during maintenance is recorded silently, no alert or restart while paused',()=>{
  const f=fixture();f.rules([{id:'a',protocol:'FLEX'}]);f.advance(5);
  f.maintenance(true);f.record('a','FLEX');assert.equal(f.event('restored').length,1);
  assert.equal(f.notifications.flatMap(n=>n.transitions).filter(e=>e.type==='restored').length,0);
  f.maintenance(false);assert.equal(f.row('a','FLEX').alertAt,null);
});
test('integration: decode observation precedes dedup and storage; platform-only controls and stale child guard',()=>{
  const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
  const s=read('backend/src/services/sdr.js');
  const line=s.slice(s.indexOf('function handleLine('),s.indexOf('function spawnDonglePipeline('));
  assert.ok(line.indexOf('protocolSupervision.record(')>line.indexOf('if (!parsed) return'));
  assert.ok(line.indexOf('protocolSupervision.record(')<line.indexOf('dedup.evaluate('));
  assert.match(s,/retired=true; clearTimeout\(perDongleTimer\)/);
  assert.match(s,/matchesP\.length===1&&matchesP\[0\]\.requestRestart\(\)/);
  assert.match(s,/const restartGen = \+\+generation;[\s\S]*if \(generation !== restartGen\) return;/);
  const routes=read('backend/src/routes/admin.js');
  for(const method of ['get','put'])assert.ok(routes.includes(`router.${method}('/sdr/protocol-supervision', platformOnly`));
  assert.ok(routes.includes("router.post('/sdr/protocol-supervision/pause', platformOnly"));
});

test('mocked SDR pipeline: optional restart retires only target; cancelled recovery does not kill children',async()=>{
  const {EventEmitter}=require('node:events');
  const {PassThrough}=require('node:stream');
  const {createRequire}=require('node:module');
  const vm=require('node:vm');
  const filename=path.resolve(__dirname,'../../backend/src/services/sdr.js');
  const actualRequire=createRequire(filename);
  const config=[{serial:'1',device:'0',freq:'157.975M',protocols:'FLEX_NEXT POCSAG1200'},
    {serial:'2',device:'1',freq:'157.950M',protocols:'POCSAG1200'}];
  const children=[], observations=[];
  let allowed=true, maintenance=false;
  const quiet=()=>{}, logs={info:quiet,error:quiet,warn:quiet,debug:quiet};
  const mocks={
    'iconv-lite':{decode:b=>b.toString()},
    './database':{normCapcode:c=>c},
    './websocket':{broadcast:quiet},
    './fanout':{},
    './deadair':{registerSource:quiet,unregisterSource:quiet,recordMessage:quiet},
    '../utils/parseLocation':{},'../utils/aliasPlace':{},
    './config':{loadSdrConfigIntoEnv:quiet,getDongleConfigs:()=>config,getMessageNormalizations:()=>[]},
    './rtlDevices':{listAttachedDongles:async()=>config.map(d=>({serial:d.serial,index:Number(d.device)}))},
    '../utils/logger':logs,
    './protocolSupervision':{...actualRequire('./protocolSupervision'),alerts:()=>[],canRestart:()=>allowed,record:(...a)=>observations.push(a)},
    './receiverDiagnostics':{recordFailure:quiet,recordDecoded:()=>({increment:quiet})},
    './flexMultipart':{createMultipart:()=>({clear:quiet,accept:p=>p})},
    './dedup':{evaluate:()=>({duplicate:true})},
    './webUpdateJob':{busy:()=>maintenance},
    './dependencyRuntime':{spawnReceiver(name,args){
      const p=new EventEmitter();
      Object.assign(p,{name,args,stdout:new PassThrough(),stdin:new PassThrough(),stderr:new PassThrough(),pid:children.length+1,exitCode:null,signalCode:null,kills:0});
      p.kill=()=>{p.kills++;p.signalCode='SIGTERM';p.emit('exit',null,'SIGTERM');};
      children.push(p);return p;
    }}
  };
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'),{
    module,exports:module.exports,require:name=>Object.hasOwn(mocks,name)?mocks[name]:actualRequire(name),
    process:{env:{}},Buffer,Date,console,setTimeout:fn=>setImmediate(fn),clearTimeout:clearImmediate,
    setInterval:()=>({}),clearInterval:quiet
  },{filename});
  const sdr=module.exports;
  const drain=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));};
  await sdr.startSdrPipeline();
  assert.equal(children.length,4);
  children[0].stdout.write(Buffer.alloc(64));children[2].stdout.write(Buffer.alloc(64));
  assert.equal(sdr.getReceiverHealth().filter(r=>r.running).length,2);
  // Incoming duplicate accepted by parser, regardless of dedup.
  children[1].stdout.write('FLEX: 12345 [3] ALN SYNTHETIC\n');
  assert.deepEqual(observations[0],['dongle-1','157.975M','FLEX']);
  maintenance=true;
  assert.equal(sdr.restartSupervisedReceiver('dongle-1','157.975M'),false);
  maintenance=false;
  assert.equal(sdr.restartSupervisedReceiver('dongle-1','157.975M'),true);
  allowed=false;await drain();
  assert.equal(children.length,4);assert.equal(children[0].kills,0);
  allowed=true;
  assert.equal(sdr.restartSupervisedReceiver('dongle-1','157.975M'),true);
  await drain();
  assert.equal(children.length,6);
  assert.equal(children[0].kills,1);assert.equal(children[1].kills,1);
  assert.equal(children[2].kills,0);assert.equal(children[3].kills,0);
  // Old child's delayed stdout must neither decode nor trigger another restart.
  children[1].stdout.write('FLEX: 12345 [3] ALN STALE\n');
  await drain();assert.equal(observations.length,1);assert.equal(children.length,6);
  children[4].stdout.write(Buffer.alloc(64));assert.equal(sdr.getReceiverHealth().filter(r=>r.running).length,2);
  sdr.stopSdrPipeline();await drain();
  assert.equal(children.length,6);
});
