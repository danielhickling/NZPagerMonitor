'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const M=require('../../backend/src/services/rfDiagnosticModel');
const {createCoordinator}=require('../../backend/src/services/rfDiagnostics');
const hz=157925000;
function csv(i,margin=20,broad=false){
  const low=hz-100000,high=hz+200000,step=500;
  const bins=Array.from({length:600},(_,j)=>{
    const dist=Math.abs(low+j*step-hz);
    const on=i%3===0;
    return -45+(on?(broad?margin:dist<=7500?margin:0):0);
  });
  return ['2026-01-01','12:00:00',low,high,step,100,...bins,bins[0]].join(',');
}
const rows=(margin,broad)=>Array.from({length:60},(_,i)=>M.parsePowerRow(csv(i,margin,broad)));
test('parse FFT rows, trim repeated endpoint, reject bad geometry and corrupt rows',()=>{
  assert.equal(M.parsePowerRow(csv(0)).values.length,600);
  assert.equal(M.parsePowerRow('bad'),null);
  assert.equal(M.parsePowerRow(csv(0).replace(',-45,',',NaN,')),null);
  assert.throws(()=>M.analyzeRows(rows(20).slice(0,4),hz,60),/Incomplete/);
  assert.throws(()=>M.analyzeRows(rows(20),hz+500000,60),/geometry/);
});
test('channel margin rejects broadband rise, quiet channels withhold recommendation',()=>{
  const good=M.analyzeRows(rows(20),hz,60),broad=M.analyzeRows(rows(20,true),hz,60);
  assert.equal(good.noise,-45);assert.equal(good.margin,20);
  assert.ok(good.activeRecords>=5);assert.equal(good.activeMargin,20);
  assert.equal(broad.margin,0);assert.equal(broad.activeRecords,0);assert.equal(broad.activeMargin,null);
  assert.ok(good.spectrum.length<=256&&good.waterfall.length<=96);
  assert.equal(M.recommend([{gain:14.4,activeRecords:10,activeMargin:20},{gain:20.7,activeRecords:9,activeMargin:20.5},{gain:32.8,activeRecords:4,activeMargin:null}]),null);
  assert.equal(M.recommend([{gain:14.4,activeRecords:10,activeMargin:20},{gain:20.7,activeRecords:9,activeMargin:20.5},{gain:32.8,activeRecords:9,activeMargin:7}]),14.4);
});
test('clock parsing requires repeated estimates and does not make up absent loss data',()=>{
  assert.deepEqual(M.parseClock('current PPM: 1 cumulative PPM: -3\ncurrent PPM: 0 cumulative PPM: -2\ncurrent PPM: 0 cumulative PPM: -1\nSamples per million lost (minimum): 0\nlost at least 72 bytes'),{measurements:3,cumulativePpm:-1,minSamplesPerMillionLost:0,reportedBytesLost:72});
  assert.equal(M.parseClock('cumulative PPM: -5').cumulativePpm,null);
  assert.equal(M.parseClock('').reportedBytesLost,null);
});
function fixture({fail=false,restore=true,hold=false,maintenance=false}={}){
  let reserved=0,released=0,child,tools=[];
  const coord=createCoordinator({maintenance:()=>maintenance,
    sdr:{reserveDiagnostic:(source,attached)=>{assert.equal(source,'fixture');assert.deepEqual(attached,[]);reserved++;return {candidate:{source,serial:'fixture-serial',frequency:'157.925M',frequencyHz:hz,ppm:'0',gain:'20.7'}};},
      waitDiagnosticRelease:async()=>{},diagnosticDevice:async()=>3,releaseDiagnostic:async()=>{released++;return restore;}},
    spawnReceiver:(name,args)=>{
      tools.push({name,args});child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
      child.kill=()=>{setImmediate(()=>child.emit('close',0,'SIGINT'));};
      const p=child;
      if(!hold)setImmediate(()=>{
        if(fail){p.emit('close',1,null);return;}
        for(let i=0;i<60;i++)p.stdout.write(csv(i,20)+'\n');
        p.emit('close',0,null);
      });
      return p;
    }});
  return {coord,tools,get reserved(){return reserved;},get released(){return released;}};
}
const body={source:'fixture',kind:'spectrum',seconds:60,confirm:true};
async function done(c){
  for(let i=0;i<200;i++){
    if(!c.busy())return c.status();
    await new Promise(r=>setTimeout(r,5));
  }
  throw Error('job timed out');
}
test('three bounded stages, restore original reception and keep measurements without browser',async()=>{
  const f=fixture();const j=f.coord.start(body,[]);assert.equal(j.phase,'reserving');
  assert.throws(()=>f.coord.start(body,[]),/Another/);
  const result=await done(f.coord);
  assert.equal(result.phase,'done');assert.equal(result.restored,true);assert.equal(result.stages.length,3);
  assert.equal(result.recommendedGain,14.4);assert.equal(f.released,1);
  assert.deepEqual(f.tools.map(t=>t.args[t.args.indexOf('-g')+1]),['14.4','20.7','32.8']);
  assert.ok(f.tools.every(t=>t.name==='rtl_power'&&t.args.at(-1)==='-'&&t.args.includes('60s')));
});
test('tool failure and cancellation restore the reserved receiver; failed restore never recommends a gain',async()=>{
  const failed=fixture({fail:true});failed.coord.start(body,[]);
  assert.equal((await done(failed.coord)).phase,'failed');assert.equal(failed.released,1);
  const cancelled=fixture({hold:true});cancelled.coord.start(body,[]);
  while(!cancelled.tools.length)await new Promise(r=>setTimeout(r,1));
  cancelled.coord.cancel();
  assert.equal((await done(cancelled.coord)).phase,'cancelled');assert.equal(cancelled.released,1);
  const noRestore=fixture({restore:false});noRestore.coord.start(body,[]);
  const result=await done(noRestore.coord);
  assert.equal(result.phase,'failed');assert.equal(result.restored,false);assert.equal(result.recommendedGain,null);
});
test('reject maintenance, invalid duration, missing confirmation and commands before reservation',()=>{
  for(const x of [{...body,confirm:false},{...body,seconds:1},{...body,kind:'shell'}]){
    const f=fixture();assert.throws(()=>f.coord.start(x,[]),/Choose/);assert.equal(f.reserved,0);
  }
  const f=fixture({maintenance:true});assert.throws(()=>f.coord.start(body,[]),/maintenance/);assert.equal(f.reserved,0);
});

test('actual SDR coordinator reserves only selected pipeline, verifies identity and restores prior settings',async()=>{
  const Module=require('node:module'),sdrPath=require.resolve('../../backend/src/services/sdr');
  const cfgs=[{serial:'fixture-A',device:'0',freq:'157.925M',gain:'20.7',protocols:'FLEX'},
    {serial:'fixture-B',device:'1',freq:'157.950M',gain:'14.4',protocols:'FLEX'}];
  let attached=cfgs.map(c=>({index:Number(c.device),serial:c.serial})),children=[],registered=new Set();
  const spawnReceiver=(name,args)=>{
    const proc=new EventEmitter();
    Object.assign(proc,{name,args,pid:children.length+100,exitCode:null,signalCode:null,stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough()});
    proc.kill=signal=>{proc.signalCode=signal;proc.emit('exit',null,signal);};
    children.push(proc);
    if(name==='rtl_fm')setTimeout(()=>{if(!proc.signalCode)proc.stdout.write(Buffer.from([0,0]));},10);
    return proc;
  };
  const noop=()=>{},logger={info:noop,warn:noop,error:noop,debug:noop};
  const mocks={'iconv-lite':{},'./database':{},'./websocket':{broadcast:noop},'./fanout':{},
    './deadair':{registerSource:id=>registered.add(id),unregisterSource:id=>registered.delete(id)},
    '../utils/parseLocation':{},'../utils/aliasPlace':{},'./config':{getDongleConfigs:()=>cfgs,loadSdrConfigIntoEnv:noop},
    './rtlDevices':{resolveDeviceIndex:async s=>attached.find(d=>d.serial===s)?.index??null,listAttachedDongles:async()=>attached},
    '../utils/logger':logger,'./protocolSupervision':{protocolsFromArgs:()=>['FLEX'],normalizeProtocols:()=>['FLEX'],alerts:()=>[]},
    './healthMetrics':{recordRestart:noop},'./receiverDiagnostics':{recordFailure:noop},
    './flexMultipart':{createMultipart:()=>({clear:noop})},'../utils/decoderLine':{createLineParser:()=>()=>null},
    './dependencyRuntime':{spawnReceiver},'./dedup':{},'./webUpdateJob':{busy:()=>false}};
  const original=Module._load;
  Module._load=function(request,parent,...rest){
    if(parent?.filename===sdrPath&&Object.hasOwn(mocks,request))return mocks[request];
    return original.call(this,request,parent,...rest);
  };
  const sdr=require(sdrPath);
  try{
    await sdr.startSdrPipeline();
    await new Promise(r=>setTimeout(r,40));
    assert.equal(sdr.diagnosticCandidates().length,2);
    assert.throws(()=>sdr.reserveDiagnostic('dongle-fixture-A',[]),/unique detected/);
    const lease=sdr.reserveDiagnostic('dongle-fixture-A',attached);
    assert.equal(sdr.getReceiverHealth().find(r=>r.serial==='fixture-A').diagnostic,true);
    assert.equal(children[0].signalCode,'SIGTERM');assert.equal(children[1].signalCode,'SIGTERM');
    assert.equal(children[2].signalCode,null);assert.equal(children[3].signalCode,null);
    assert.equal(registered.has('dongle-fixture-A'),false);assert.equal(registered.has('dongle-fixture-B'),true);
    assert.equal(await sdr.diagnosticDevice(lease),0);
    attached=[{serial:'fixture-A',index:1},{serial:'fixture-B',index:0}];
    await assert.rejects(sdr.diagnosticDevice(lease),/identity\/order changed/);
    attached=cfgs.map(c=>({index:Number(c.device),serial:c.serial}));
    assert.equal(await sdr.releaseDiagnostic(lease),true);
    assert.equal(children.length,6);
    assert.deepEqual(children[4].args,children[0].args);
    assert.equal(children[2].signalCode,null);
    assert.equal(sdr.getReceiverHealth().every(r=>r.running),true);
    // Unplug fixture A before starting: B must receive, A must never start
    // on B's index, and reconnecting A must restore only that receiver.
    sdr.stopSdrPipeline();
    const before=children.length;
    attached=[{serial:'fixture-B',index:0}];
    await sdr.startSdrPipeline();
    await new Promise(r=>setTimeout(r,40));
    assert.equal(children.length,before+2);
    assert.equal(children[before].args[children[before].args.indexOf('-f')+1],'157.950M');
    assert.match(sdr.getStatus().dongleStatuses.find(r=>r.serial==='fixture-A').error,/not detected/);
    assert.equal(sdr.getReceiverHealth().find(r=>r.serial==='fixture-B').running,true);
    attached=[{serial:'fixture-B',index:0},{serial:'fixture-A',index:1}];
    for(let i=0;i<130&&!sdr.getReceiverHealth().find(r=>r.serial==='fixture-A').running;i++)await new Promise(r=>setTimeout(r,100));
    assert.equal(children.length,before+4);
    assert.equal(children[before].signalCode,null);
    assert.equal(children[before+2].args[children[before+2].args.indexOf('-d')+1],'1');
    assert.equal(sdr.getReceiverHealth().every(r=>r.running),true);
  }finally{
    sdr.stopSdrPipeline();Module._load=original;delete require.cache[sdrPath];
  }
});
