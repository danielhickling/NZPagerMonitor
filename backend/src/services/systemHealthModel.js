'use strict';

// Pure state machine. Conditions are aggregate infrastructure observations only.
// Missing/unknown measurements do not imply recovery. No system actions here.
const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR;
const CATEGORIES=['receiver','protocol','corruption','restarts','temperature','disk','power','integrity','update'];
const MAX_ACTIVE=512,MAX_HISTORY=200,MAX_BATCHES=12;
const limits={receiverMinutes:[1,60,2],corruptionPercent:[5,100,25],minimumDecodes:[10,10000,50],
  restartCount:[2,100,3],temperatureC:[50,100,80],diskFreePercent:[1,50,10]};
const defaultConfig=()=>({enabled:false,recoveries:true,categories:[...CATEGORIES],
  thresholds:Object.fromEntries(Object.entries(limits).map(([k,v])=>[k,v[2]])),
  channels:{email:false,discord:false,push:false,webhookId:null},bindings:{discord:null,webhook:null},owner:null,revision:0});
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8.64e15;
const id=n=>Number.isSafeInteger(n)&&n>0;
const clean=(v,n=160)=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,n);
const validOwner=o=>o===null||o&&id(o.userId)&&id(o.orgId);
function validateConfig(input,owner,revision,bindings={discord:null,webhook:null}){
  if(!input||typeof input.enabled!=='boolean'||typeof input.recoveries!=='boolean'||
    !Array.isArray(input.categories)||input.categories.length>CATEGORIES.length||
    new Set(input.categories).size!==input.categories.length||!input.categories.every(c=>CATEGORIES.includes(c))||
    !validOwner(owner)||!Number.isSafeInteger(revision)||revision<0)throw new Error('Invalid health notification settings');
  const thresholds={};
  for(const [key,[min,max]] of Object.entries(limits)){
    const v=input.thresholds?.[key];
    if(!Number.isInteger(v)||v<min||v>max)throw new Error('Invalid threshold: '+key);
    thresholds[key]=v;
  }
  const c=input.channels;
  if(!c||!['email','discord','push'].every(k=>typeof c[k]==='boolean')||!(c.webhookId===null||id(c.webhookId)))
    throw new Error('Invalid notification destinations');
  if(input.enabled&&(!owner||!input.categories.length||!(c.email||c.discord||c.push||c.webhookId)))
    throw new Error('Select at least one event category and destination');
  const hash=v=>v===null||typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  if(!bindings||!hash(bindings.discord)||!hash(bindings.webhook)||
    (input.enabled&&((c.discord&&!bindings.discord)||(c.webhookId&&!bindings.webhook))))throw new Error('Approve current Discord/webhook destination');
  return {enabled:input.enabled,recoveries:input.recoveries,categories:[...input.categories],
    thresholds,channels:{email:c.email,discord:c.discord,push:c.push,webhookId:c.webhookId},bindings:{discord:bindings.discord,webhook:bindings.webhook},owner,revision};
}
const blank=()=>({schema:1,config:defaultConfig(),active:[],history:[],batches:[],lastTest:0});
const validKey=k=>typeof k==='string'&&k.length>0&&k.length<=512;
const validEvent=e=>e&&validKey(e.key)&&CATEGORIES.includes(e.category)&&
  ['alert','restored','cleared','test'].includes(e.type)&&time(e.at)&&typeof e.label==='string'&&e.label.length<=160&&
  typeof e.detail==='string'&&e.detail.length<=300&&typeof e.delivery==='string'&&e.delivery.length<=120;
function validateState(value){
  if(value===null||value===undefined)return blank();
  if(value.schema!==1||!Array.isArray(value.active)||value.active.length>MAX_ACTIVE||
    !Array.isArray(value.history)||value.history.length>MAX_HISTORY||!value.history.every(validEvent)||
    !Array.isArray(value.batches)||value.batches.length>MAX_BATCHES||!value.batches.every(time)||!time(value.lastTest))
    throw new Error('Invalid health history');
  for(const a of value.active){
    if(!a||!validKey(a.key)||!CATEGORIES.includes(a.category)||!time(a.at)||
      typeof a.label!=='string'||a.label.length>160||typeof a.detail!=='string'||a.detail.length>300||
      !(a.notificationRevision===null||Number.isSafeInteger(a.notificationRevision)))throw new Error('Invalid health condition');
  }
  if(new Set(value.active.map(a=>a.key)).size!==value.active.length)throw new Error('Duplicate health condition');
  return {...value,config:validateConfig(value.config,value.config?.owner,value.config?.revision,value.config?.bindings)};
}
const eventKey=e=>JSON.stringify([e.key,e.type,e.at]);
function createMonitor({now=Date.now,load=()=>null,save=()=>{}}={}){
  let data=blank(),initialized=false,error=null, pending=new Map();
  function initialize(){
    try{data=validateState(load());initialized=true;error=null;return true;}
    catch(_){initialized=false;error='Saved health settings or history unavailable. External alerts are blocked.';return false;}
  }
  function commit(next){
    try{save(next);data=next;error=null;return true;}
    catch(_){error='Health history could not be saved. External alerts are blocked until storage recovers.';return false;}
  }
  function config(){return structuredClone(data.config);}
  function snapshot(){const {bindings,...publicConfig}=config();return {config:publicConfig,active:structuredClone(data.active),history:structuredClone(data.history).reverse(),persistenceError:error};}
  function configure(input,owner,bindings){
    if(!initialized)throw new Error(error);
    const revision=data.config.revision+1;
    const next=validateConfig(input,owner,revision,bindings);
    if(!commit({...data,config:next}))throw new Error(error);
    pending.clear();
    return config();
  }
  function scan(conditions,{paused=false,completeCategories=[]}={}){
    if(!initialized)return null;
    const t=now(),cfg=data.config;
    if(paused){pending.clear();return null;}
    const active=new Map(data.active.map(a=>[a.key,{...a}])),events=[],seen=new Set();
    for(const c of conditions.slice(0,MAX_ACTIVE)){
      if(!c||!validKey(c.key)||!CATEGORIES.includes(c.category)||seen.has(c.key))continue;
      seen.add(c.key);
      const row={key:c.key,category:c.category,label:clean(c.label),detail:clean(c.detail,300)};
      const old=active.get(c.key);
      if(c.state==='bad'){
        if(old){pending.delete(c.key);continue;}
        if(!pending.has(c.key)||pending.get(c.key)>t)pending.set(c.key,t);
        if(t-pending.get(c.key)<(c.delayMs||0)||active.size>=MAX_ACTIVE)continue;
        const eligible=cfg.enabled&&cfg.categories.includes(c.category);
        active.set(c.key,{...row,at:t,notificationRevision:eligible?cfg.revision:null});
        events.push({...row,type:'alert',at:t,delivery:eligible?'reserved':'not selected'});
        pending.delete(c.key);
      }else{
        pending.delete(c.key);
        if(old&&(c.state==='inactive'||(c.state==='ok'&&(c.evidenceAt==null||c.evidenceAt>=old.at)))){
          const eligible=c.state==='ok'&&cfg.enabled&&cfg.recoveries&&cfg.categories.includes(c.category)&&old.notificationRevision===cfg.revision;
          events.push({...row,detail:c.state==='inactive'?'Check no longer enabled/configured':row.detail,
            type:c.state==='ok'?'restored':'cleared',at:t,delivery:eligible?'reserved':'not selected'});
          active.delete(c.key);
        }
      }
    }
    for(const [k,a] of active)if(conditions.length<=MAX_ACTIVE&&!seen.has(k)&&completeCategories.includes(a.category)){
      active.delete(k);events.push({key:a.key,category:a.category,label:a.label,detail:'Check no longer configured',type:'cleared',at:t,delivery:'not selected'});
    }
    for(const k of pending.keys())if(!seen.has(k))pending.delete(k);
    const batches=data.batches.filter(x=>t-x<HOUR);
    const delivery=events.filter(e=>e.delivery==='reserved');
    let batch=null;
    if(delivery.length){
      if(batches.length>=MAX_BATCHES){
        for(const e of delivery){
          e.delivery='rate limited';if(e.type==='alert'&&active.has(e.key))active.get(e.key).notificationRevision=null;
        }
      }else{
        batches.push(t);
        // One bounded digest per scan. Every event remains visible in history.
        batch={events:delivery.slice(0,12),omitted:Math.max(0,delivery.length-12),config:structuredClone(cfg)};
        for(const e of delivery.slice(12)){e.delivery='included in digest count';if(e.type==='alert'&&active.has(e.key))active.get(e.key).notificationRevision=null;}
      }
    }
    const history=[...data.history.filter(e=>t-e.at<30*DAY),...events].slice(-MAX_HISTORY);
    if(!events.length&&history.length===data.history.length&&batches.length===data.batches.length&&!error)return null;
    // Persist the notification reservation before external side effects.
    if(!commit({...data,active:[...active.values()],history,batches}))return null;
    return batch;
  }
  function reserveTest(){
    if(!initialized||error)throw new Error(error||'Health service unavailable');
    const t=now();
    if(data.lastTest&&t-data.lastTest<MINUTE)throw new Error('Wait one minute before another test');
    const cfg=data.config;
    if(!cfg.owner||!Object.values(cfg.channels).some(Boolean))throw new Error('Save at least one destination first');
    const e={key:'test',category:'receiver',label:'System health notification test',detail:'Test only — no monitored fault',type:'test',at:t,delivery:'reserved'};
    if(!commit({...data,lastTest:t,history:[...data.history,e].slice(-MAX_HISTORY)}))throw new Error(error);
    return {events:[e],omitted:0,config:structuredClone(cfg)};
  }
  function outcome(batch,result){
    if(!initialized)return false;
    const keys=new Set(batch.events.map(eventKey)),summary=clean(result,120);
    return commit({...data,history:data.history.map(e=>keys.has(eventKey(e))?{...e,delivery:summary}:e)});
  }
  return {initialize,config,snapshot,configure,scan,reserveTest,outcome};
}
module.exports={createMonitor,defaultConfig,validateConfig,CATEGORIES,limits,clean,MINUTE,DAY};
