'use strict';
// Local parser-output supervision, independent of feed filters and deduplication.
// Never stores messages, CAPCODEs, raw decoder lines or RF samples.
const PROTOCOLS=['POCSAG512','POCSAG1200','POCSAG2400','FLEX'];
const MAX_ROWS=256, MAX_EVENTS=200, MINUTE=60000, DAY=24*60*MINUTE;
const DEFAULT_MINUTES=60;
const normalProtocol=value=>{
  const p=String(value||'').trim().toUpperCase();
  return p==='FLEX_NEXT'?'FLEX':PROTOCOLS.includes(p)?p:null;
};
function protocolsFromArgs(args){
  if(!Array.isArray(args))return [];
  return [...new Set(args.flatMap((v,i)=>v==='-a'&&normalProtocol(args[i+1])?[normalProtocol(args[i+1])]:[]))];
}
function normalizeProtocols(value){return [...new Set(String(value||'').split(/\s+/).map(normalProtocol).filter(Boolean))];}
const keyOf=(source,frequency,protocol)=>JSON.stringify([source,String(frequency||'').trim(),protocol]);
const validIdentity=(source,frequency)=>typeof source==='string'&&source.length>0&&source.length<=128&&typeof frequency==='string'&&frequency.length<=128;
const validTime=n=>Number.isSafeInteger(n)&&n>=0&&n<=8.64e15;
const defaults=()=>({enabled:false,thresholdMinutes:DEFAULT_MINUTES,autoRestart:false});
const blank=()=>({schema:1,rules:[],observations:[],events:[],attempts:[],pauseUntil:0});
const iso=n=>validTime(n)?new Date(n).toISOString():null;
const validRule=r=>r&&validIdentity(r.source_id,r.frequency)&&PROTOCOLS.includes(r.protocol)&&
  typeof r.enabled==='boolean'&&typeof r.autoRestart==='boolean'&&Number.isInteger(r.thresholdMinutes)&&
  r.thresholdMinutes>=5&&r.thresholdMinutes<=10080&&(!r.autoRestart||r.enabled);
function catalogRows(receivers){
  const list=Array.isArray(receivers)?receivers:[];
  const counts=new Map();
  for(const r of list)counts.set(r.source_id,(counts.get(r.source_id)||0)+1);
  const rows=[];
  for(const r of list){
    const source=r.source_id, frequency=String(r.frequency||'').trim();
    // Duplicate serials/IDs cannot be supervised independently.
    if(counts.get(source)!==1||!validIdentity(source,frequency))continue;
    for(const protocol of normalizeProtocols(Array.isArray(r.protocols)?r.protocols.join(' '):r.protocols)){
      if(rows.length>=MAX_ROWS)return rows;
      rows.push({key:keyOf(source,frequency,protocol),source_id:source,frequency,protocol,
        label:String(r.label||source).slice(0,128),running:r.running===true,
        epoch:String(r.startedAt||''),restartable:r.restartable===true});
    }
  }
  return rows;
}
function createSupervision({now=Date.now,list=()=>[],load=()=>null,save=()=>{},maintenance=()=>false,restart=()=>false,notify=()=>{},report=()=>{}}={}){
  let data=blank(), initialized=false, dirty=false, persistenceError=null, timer=null;
  let observations=new Map(), rules=new Map(), readySince=new Map(), current=[], activeAlerts=[], lastSignature='';
  const ruleKey=r=>keyOf(r.source_id,r.frequency,r.protocol);
  function flush(){
    if(!initialized)return false;
    if(!dirty&&!persistenceError)return true;
    try{
      save({...data,rules:[...rules.values()],observations:[...observations.values()]});
      dirty=false;persistenceError=null;return true;
    }catch(_){persistenceError='Supervision history could not be saved. Automatic restart is blocked until storage recovers.';return false;}
  }
  function initialise(){
    try{
      const saved=load()??blank();
      if(saved.schema!==1||!Array.isArray(saved.rules)||saved.rules.length>MAX_ROWS||!saved.rules.every(validRule)||
         !Array.isArray(saved.observations)||saved.observations.length>MAX_ROWS||!Array.isArray(saved.attempts)||
         saved.attempts.length>MAX_ROWS||!Array.isArray(saved.events)||saved.events.length>MAX_EVENTS||!validTime(saved.pauseUntil))
        throw Error('Invalid stored supervision settings');
      for(const r of saved.observations){
        if(!validIdentity(r?.source_id,r?.frequency)||!PROTOCOLS.includes(r.protocol)||
           (r.lastAt!==null&&!validTime(r.lastAt))||(r.alertAt!==null&&!validTime(r.alertAt))||typeof r.attempted!=='boolean')
          throw Error('Invalid stored observation');
      }
      for(const a of saved.attempts)if(!a||typeof a.source_id!=='string'||a.source_id.length>128||
         !Array.isArray(a.times)||a.times.length>3||!a.times.every(validTime))throw Error('Invalid restart history');
      for(const e of saved.events)if(!e||!validIdentity(e.source_id,e.frequency)||!PROTOCOLS.includes(e.protocol)||
         !validTime(e.at)||!['overdue','restored','restart','restart_skipped','restart_failed'].includes(e.type)||
         typeof e.detail!=='string'||e.detail.length>200)throw Error('Invalid event history');
      data={...saved};
      rules=new Map(saved.rules.map(r=>[ruleKey(r),{...r}]));
      observations=new Map(saved.observations.map(r=>[ruleKey(r),{...r}]));
      initialized=true;persistenceError=null;return true;
    }catch(_){initialized=false;persistenceError='Stored protocol supervision data is unavailable or invalid. Monitoring and automatic restart are disabled.';return false;}
  }
  function ensure(row){
    let r=observations.get(row.key);
    if(!r){
      if(observations.size>=MAX_ROWS){
        const protectedKeys=new Set(current.map(x=>x.key));
        const victim=[...observations.keys()].find(k=>!protectedKeys.has(k));
        if(!victim)return null;
        observations.delete(victim);
      }
      r={source_id:row.source_id,frequency:row.frequency,protocol:row.protocol,lastAt:null,alertAt:null,attempted:false};
      observations.set(row.key,r);dirty=true;
    }
    return r;
  }
  function record(source,frequency,protocol){
    if(!initialized)return;
    protocol=normalProtocol(protocol);frequency=String(frequency||'').trim();
    if(!protocol||!validIdentity(source,frequency))return;
    const r=ensure({key:keyOf(source,frequency,protocol),source_id:source,frequency,protocol});
    if(r){r.lastAt=now();dirty=true;}
  }
  function event(type,row,detail,t,transitions=null){
    const e={type,source_id:row.source_id,frequency:row.frequency,protocol:row.protocol,at:t,detail};
    data.events.push(e);data.events=data.events.slice(-MAX_EVENTS);dirty=true;
    if(transitions)transitions.push({...e,label:row.label});
    report(e);
  }
  function attemptFor(source,t){
    let a=data.attempts.find(a=>a.source_id===source);
    if(!a){
      if(data.attempts.length>=MAX_ROWS)return null;
      a={source_id:source,times:[]};data.attempts.push(a);dirty=true;
    }
    // Future timestamps are retained conservatively if the host clock stepped back.
    a.times=a.times.filter(x=>t-x<DAY);
    return a;
  }
  function tick(){
    if(!initialized)return;
    const t=now(), transitions=[];
    let paused;
    try{paused=!!maintenance()||data.pauseUntil>t;}catch(_){paused=true;}
    let rx;
    try{rx=catalogRows(list());}catch(_){return;}
    // Do not apply old rules to a retuned receiver or ambiguous identity.
    const configured=new Set(rx.map(r=>r.key));
    for(const k of readySince.keys())if(!configured.has(k))readySince.delete(k);
    const output=[], candidates=new Map();
    // Protect current catalog during bounded record allocation.
    current=rx;
    for(const row of rx){
      const r=ensure(row);if(!r)continue;
      const cfg=rules.get(row.key)||defaults();
      const available=row.running&&!paused;
      let start=readySince.get(row.key);
      if(!available||!cfg.enabled){readySince.delete(row.key);start=null;}
      else if(!start||start.epoch!==row.epoch||t<start.at){
        start={at:t,epoch:row.epoch};readySince.set(row.key,start);
      }
      if(cfg.enabled&&r.alertAt!==null&&r.lastAt!==null&&r.lastAt>=r.alertAt){
        r.alertAt=null;r.attempted=false;dirty=true;
        event('restored',row,'Parser-accepted output resumed',t,paused?null:transitions);
      }
      const elapsed=start?Math.max(0,t-Math.max(start.at,r.lastAt??0)):null;
      if(cfg.enabled&&available&&r.alertAt===null&&elapsed>=cfg.thresholdMinutes*MINUTE){
        r.alertAt=t;r.attempted=false;dirty=true;
        event('overdue',row,'No parser-accepted output within configured timeout',t,transitions);
      }
      const status=!cfg.enabled?'disabled':paused?'paused':!row.running?'waiting_pipeline':
        r.alertAt!==null?'overdue':r.lastAt===null||r.lastAt<(start?.at??t)?'waiting':'healthy';
      // Active alerts remain recorded across a pause or stopped pipeline, but
      // are not displayed as live protocol silence while the receiver is paused.
      output.push({...row,...cfg,status,lastAt:r.lastAt,alertAt:r.alertAt,
        monitoredSince:start?.at??null,silentMs:elapsed,attempted:r.attempted});
      if(status==='overdue'&&elapsed>=cfg.thresholdMinutes*MINUTE&&cfg.autoRestart&&!r.attempted&&row.restartable&&!candidates.has(row.source_id))
        candidates.set(row.source_id,{row,r});
    }
    current=output;
    for(const [source,{row,r}] of candidates){
      // One attempt per outage, shared across protocols on this receiver.
      for(const other of output.filter(o=>o.source_id===source&&o.status==='overdue')){
        const obs=observations.get(other.key);obs.attempted=true;other.attempted=true;
      }
      dirty=true;
      const a=attemptFor(source,t);
      if(!a||a.times.length>=3||a.times.some(x=>t-x<30*MINUTE)){
        event('restart_skipped',row,'Restart limit: once per 30 minutes and at most three per 24 hours',t);
        continue;
      }
      // Persist the reservation before issuing any hardware action.
      a.times.push(t);
      if(!flush()){
        event('restart_skipped',row,'Persistence unavailable; no automatic restart issued',t);
        continue;
      }
      let accepted=false;
      try{accepted=restart(row)===true;}catch(_){}
      event(accepted?'restart':'restart_failed',row,accepted?'Requested one local receiver restart':'Receiver restart unavailable or no longer safe',t);
    }
    // Bound historical state and make pruning durable.
    const previousCount=data.events.length;
    data.events=data.events.filter(e=>t-e.at<30*DAY);
    if(data.events.length!==previousCount)dirty=true;
    const oldAttempts=data.attempts.length;
    data.attempts=data.attempts.filter(a=>a.times.some(x=>t-x<DAY));
    if(data.attempts.length!==oldAttempts)dirty=true;
    activeAlerts=output.filter(o=>o.status==='overdue').map(o=>({id:o.source_id,label:o.label,frequency:o.frequency,protocol:o.protocol,since:iso(o.alertAt),lastMessage:iso(o.lastAt)}));
    const signature=JSON.stringify(activeAlerts);
    if(signature!==lastSignature||transitions.length){
      lastSignature=signature;notify({activeAlerts,transitions});
    }
    flush();
  }
  function start(intervalMs=10000){
    if(timer)return true;
    if(!initialise())return false;
    const safeTick=()=>{try{tick();}catch(_){persistenceError='Protocol supervision check failed; monitoring will retry.';}};
    safeTick();timer=setInterval(safeTick,intervalMs);timer.unref?.();return true;
  }
  function stop(){if(timer)clearInterval(timer);timer=null;flush();}
  function setRules(input){
    if(!initialized)throw Error(persistenceError||'Supervision unavailable');
    if(!Array.isArray(input)||input.length>MAX_ROWS||!input.every(validRule))throw Error('Invalid supervision rules (timeout 5–10080 minutes)');
    const allowed=new Map(catalogRows(list()).map(r=>[r.key,r]));
    const next=new Map();
    for(const r of input){
      const k=ruleKey(r), row=allowed.get(k);
      if(!row||next.has(k)||(r.autoRestart&&!row.restartable))throw Error('Receiver configuration changed or restart not supported; refresh');
      next.set(k,{source_id:r.source_id,frequency:r.frequency,protocol:r.protocol,enabled:r.enabled,thresholdMinutes:r.thresholdMinutes,autoRestart:r.autoRestart});
    }
    // Save settings and changed state as one blob; reset grace only for altered rules.
    const priorRules=rules, priorObservations=observations;
    observations=new Map([...observations].map(([k,v])=>[k,{...v}]));
    for(const k of new Set([...rules.keys(),...next.keys()])){
      if(JSON.stringify(rules.get(k))!==JSON.stringify(next.get(k))){
        const r=observations.get(k);if(r){
          // Changing a timeout or auto-restart option must not rearm a recovery
          // action already attempted during the same active outage.
          if(!next.get(k)?.enabled||!rules.get(k)?.enabled){r.alertAt=null;r.attempted=false;}
        }
        readySince.delete(k);
      }
    }
    rules=next;dirty=true;
    if(!flush()){rules=priorRules;observations=priorObservations;dirty=true;throw Error(persistenceError);}
    tick();return snapshot();
  }
  function setPause(minutes){
    if(!initialized)throw Error(persistenceError||'Supervision unavailable');
    if(![0,15,30,60,120,240].includes(minutes))throw Error('Invalid pause duration');
    const old=data.pauseUntil;data.pauseUntil=minutes?now()+minutes*MINUTE:0;dirty=true;
    if(!flush()){data.pauseUntil=old;dirty=true;throw Error(persistenceError);}
    readySince.clear();tick();return snapshot();
  }
  // Re-check before an asynchronously scheduled USB restart: traffic, a
  // manual pause or a settings change may have arrived in the meantime.
  function canRestart(source,frequency){
    if(!initialized||persistenceError||data.pauseUntil>now())return false;
    try{if(maintenance())return false;}catch(_){return false;}
    return [...rules.entries()].some(([k,cfg])=>{
      const r=observations.get(k);
      return cfg.source_id===source&&cfg.frequency===frequency&&cfg.enabled&&cfg.autoRestart&&
        r?.alertAt!=null&&(r.lastAt==null||r.lastAt<r.alertAt);
    });
  }
  function snapshot(){return {now:iso(now()),pauseUntil:data.pauseUntil>now()?iso(data.pauseUntil):null,persistenceError,
    rows:current.map(r=>({...r,lastAt:iso(r.lastAt),alertAt:iso(r.alertAt),monitoredSince:iso(r.monitoredSince)})),
    events:data.events.slice().reverse().map(e=>({...e,at:iso(e.at)}))};}
  return {initialise,start,stop,tick,record,flush,setRules,setPause,canRestart,snapshot,alerts:()=>activeAlerts.map(a=>({...a}))};
}
const service=createSupervision({
  list:()=>process.env.DISABLE_SDR==='true'?[]:require('./sdr').getReceiverHealth(),
  load:()=>require('./database').getSetting('nz_protocol_supervision',null),
  save:value=>require('./database').setSetting('nz_protocol_supervision',value),
  maintenance:()=>require('./webUpdateJob').busy()||require('./rfDiagnostics').busy(),
  restart:row=>require('./sdr').restartSupervisedReceiver(row.source_id,row.frequency),
  notify:payload=>require('./websocket').broadcast({type:'protocol_supervision',...payload}),
  report:e=>require('../utils/logger')[e.type==='overdue'?'warn':'info']('Protocol supervision: '+e.source_id+' '+e.frequency+' '+e.protocol+' — '+e.detail),
});
module.exports={...service,createSupervision,normalProtocol,normalizeProtocols,protocolsFromArgs,catalogRows,keyOf};
