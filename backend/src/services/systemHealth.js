'use strict';
const os=require('node:os');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const {createMonitor,MINUTE,DAY,clean}=require('./systemHealthModel');
const {createQualityWindow,buildConditions}=require('./healthConditions');
const delivery=require('./systemHealthDelivery');
const db=()=>require('./database');
const metrics=require('./healthMetrics');
const state=createMonitor({load:()=>db().getSetting('nz_system_health',null),
  save:value=>db().setSetting('nz_system_health',value)});
const qualityWindow=createQualityWindow();
let alive=false,timer=null,sampling=false,delivering=false,integrityRunning=false,inventoryRunning=false,
  nextInventory=0,lastIntegrityAttempt=0,integrity=null,inventory=null,error=null,latest=null,lastCpu=null;
const UPDATE_INTERVAL=15*MINUTE;
const DB_PATH=path.resolve(process.env.DB_PATH||'./data/pagermonitor.db');
const ARCHIVE_PATH=path.resolve(process.env.ARCHIVE_PATH||path.join(path.dirname(DB_PATH),'archive.db'));
const maintenance=()=>{try{return require('./webUpdateJob').busy();}catch(_){return true;}};
function cpuUsage(){
  const times=os.cpus().reduce((acc,c)=>{
    acc.total+=Object.values(c.times).reduce((a,b)=>a+b,0);acc.idle+=c.times.idle;return acc;
  },{total:0,idle:0});
  const prior=lastCpu;lastCpu=times;
  if(!prior||times.total<=prior.total||times.idle<prior.idle)return null;
  return Math.min(100,Math.max(0,100*(1-(times.idle-prior.idle)/(times.total-prior.total))));
}
async function dbDisk(){
  try{
    const dir=path.dirname(DB_PATH);
    const [v,root,data]=await Promise.all([fs.statfs(dir),fs.stat('/'),fs.stat(dir)]);
    return {total:v.blocks*v.bsize,avail:v.bavail*v.bsize,used:(v.blocks-v.bfree)*v.bsize,sameAsRoot:root.dev===data.dev};
  }catch(_){return null;}
}
function sanitizedIntegrity(value){
  if(!value||!Number.isFinite(Date.parse(value.checkedAt))||!Array.isArray(value.checks)||value.checks.length!==2)return null;
  if(!['live','archive'].every(name=>value.checks.filter(c=>c?.database===name&&['ok','corrupt','unavailable','not_present'].includes(c.status)).length===1))return null;
  return {checkedAt:value.checkedAt,checks:value.checks.map(c=>({database:c.database,status:c.status}))};
}
async function runIntegrity(){
  if(integrityRunning||!alive||maintenance())return false;
  integrityRunning=true;lastIntegrityAttempt=Date.now();
  try{
    const {stdout}=await exec(process.execPath,[path.resolve(__dirname,'../../scripts/healthIntegrity.js'),DB_PATH,ARCHIVE_PATH],
      {timeout:30000,maxBuffer:4096,windowsHide:true});
    if(!alive)return false;
    integrity=sanitizedIntegrity({...JSON.parse(stdout),checkedAt:new Date().toISOString()});
    if(!integrity)throw Error('invalid result');
  }catch(_){
    if(!alive)return false;
    integrity={checkedAt:new Date().toISOString(),checks:['live','archive'].map(database=>({database,status:'unavailable'}))};
  }finally{integrityRunning=false;}
  if(alive)try{db().setSetting('nz_health_integrity',integrity);}catch(_){}
  return true;
}
function requestIntegrity(){
  if(!alive||maintenance())throw new Error('Health check unavailable during system maintenance');
  if(integrityRunning)throw new Error('Integrity check already running');
  if(Date.now()-lastIntegrityAttempt<5*MINUTE)throw new Error('Wait five minutes between integrity checks');
  void runIntegrity();
}
async function refreshInventory(){
  if(inventoryRunning||!alive||maintenance())return;
  inventoryRunning=true;nextInventory=Date.now()+UPDATE_INTERVAL;
  try{
    const i=await require('./dependencyInventory').getDependencyInventory();
    // Do not disclose filesystem paths, environment or command output, even to an external channel.
    if(alive)inventory={checkedAt:i.checkedAt,node:i.node,aptCacheAvailable:i.aptCacheAvailable,
      packages:i.packages.map(p=>({name:p.name,installed:p.installed,candidate:p.candidate})),
      binaries:i.binaries.map(b=>({name:b.name,version:b.version,managed:!!b.managed,flexNext:b.flexNext,available:!!b.path})),
      runtime:{id:i.runtime?.id,mode:i.runtime?.mode,version:i.runtime?.version}};
  }catch(_){if(alive)inventory=null;}
  finally{inventoryRunning=false;}
}
function updateSummary(){
  try{
    const j=require('./webUpdateJob').status();
    return j?{phase:j.phase,action:j.action,updatedAt:new Date(j.updatedAt).toISOString()}:null;
  }catch(_){return {phase:'unavailable',action:null,updatedAt:null};}
}
function localSummary(){
  const sdr=require('./sdr'),status=sdr.getStatus();
  if(process.env.DISABLE_SDR==='true')return {expectedRunning:false,local:[],restarting:false};
  return {expectedRunning:status.expectedRunning===true,local:sdr.getReceiverHealth().map(r=>({
    source_id:r.source_id,label:clean(r.label),frequency:r.frequency,running:r.running,active:r.active,failed:r.failed,diagnostic:r.diagnostic,
    startedAt:r.startedAt,lastMessage:r.lastMessage,protocols:r.protocols,gain:r.gain,ppm:r.ppm
  })).slice(0,128),globalRestartRequests:status.restarts||0};
}
async function dispatch(batch){
  if(!batch)return null;
  if(delivering||maintenance()||!alive){state.outcome(batch,'Skipped: maintenance or delivery already in progress');return 'Skipped';}
  delivering=true;
  let result;
  try{result=await delivery.send(batch);}catch(_){result='Delivery failed';}
  finally{delivering=false;}
  if(alive)state.outcome(batch,result);
  return result;
}
async function tick(){
  if(!alive||sampling)return;
  sampling=true;
  try{
    const [host,storage]=await Promise.all([require('./hostDiagnostics').getHostDiagnostics(),dbDisk()]);
    if(!alive)return;
    const local=localSummary(),diag=require('./receiverDiagnostics');
    const current=diag.getReceiverDiagnostics(),history=diag.getReceiverHistory(24);
    const totals=history.hourly.reduce((a,r)=>{
      for(const k of ['decoded','suspected_corrupt','empty','stored','deduped','failures','watchdogs'])a[k]+=(r[k]||0);
      return a;
    },{decoded:0,suspected_corrupt:0,empty:0,stored:0,deduped:0,failures:0,watchdogs:0});
    const protocols=require('./protocolSupervision').snapshot();
    const paused=maintenance();
    latest={sampledAt:new Date().toISOString(),maintenance:paused,...local,
      host:{...host,databaseDisk:storage,cpuPercent:cpuUsage()},protocols:{rows:protocols.rows,persistenceError:protocols.persistenceError,pauseUntil:protocols.pauseUntil},
      decoder:{totals,lastFlush:history.lastFlush,persistenceError:history.persistenceError},
      quality:qualityWindow(current),metrics:metrics.snapshot(),update:updateSummary(),
      app:{...require('./nzUpdate').installed,version:require('../../package.json').version,node:process.version,uptime:process.uptime()},
      remote:require('./clientTracker').getClients().slice(0,128).map(c=>({label:clean(c.displayName||c.id),source_id:c.id,
        online:c.online,running:c.sdrRunning,frequency:c.freq,lastMessage:c.lastMessageTs}))};
    error=null;
    const {conditions,completeCategories}=buildConditions({...latest,integrity},state.config());
    const batch=state.scan(conditions,{paused,completeCategories});
    if(batch)void dispatch(batch);
    if(!paused&&Date.now()>=nextInventory)void refreshInventory();
    if(!paused&&process.uptime()>60&&(!integrity||Date.now()-Date.parse(integrity.checkedAt)>=DAY)&&Date.now()-lastIntegrityAttempt>=5*MINUTE)
      void runIntegrity();
  }catch(_){error='Health measurements temporarily unavailable; reception continues.';}
  finally{sampling=false;}
}
function start(){
  if(alive)return;
  alive=true;state.initialize();
  try{integrity=sanitizedIntegrity(db().getSetting('nz_health_integrity',null));}catch(_){}
  void tick();timer=setInterval(()=>void tick(),MINUTE);timer.unref?.();
}
function stop(){alive=false;clearInterval(timer);timer=null;}
function snapshot(session){
  const monitor=state.snapshot();
  let destinations;try{destinations=delivery.optionsFor(session);}catch(_){destinations=null;}
  return {sample:latest,integrity,integrityRunning,inventory,inventoryRunning,error,delivering,...monitor,
    destinations};
}
function configure(input,session){
  if(maintenance())throw new Error('Wait until system maintenance is complete');
  const options=delivery.optionsFor(session),owner=options.owner,previous=state.config().owner;
  if(previous&&(previous.userId!==owner.userId||previous.orgId!==owner.orgId)&&input?.adopt!==true)
    throw new Error('Confirm that the saved destinations will be reassigned to your account');
  const c=input?.channels;
  if(c?.email&&!options.emailReady||c?.discord&&!options.discordReady||c?.push&&!options.pushDevices||
    c?.webhookId&&!options.webhooks.some(h=>h.id===c.webhookId))throw new Error('A selected destination is unavailable; configure it first or deselect it');
  state.configure(input,owner,delivery.destinationBindings(owner,c));
  return snapshot(session);
}
async function test(session){
  if(maintenance()||delivering)throw new Error('Wait until maintenance or the current notification finishes');
  const owner=state.config().owner;
  if(!owner||owner.userId!==session.userId||owner.orgId!==session.orgId)throw new Error('Save destinations for your own account before testing');
  const batch=state.reserveTest();
  const result=await dispatch(batch);
  return {result};
}
module.exports={start,stop,snapshot,configure,test,requestIntegrity};
