'use strict';
const {MINUTE,clean}=require('./systemHealthModel');
const WINDOW=15*MINUTE;
const ident=(...parts)=>JSON.stringify(parts);
const known=v=>typeof v==='number'&&Number.isFinite(v);
const state=(v,bad,good)=>!known(v)?'unknown':bad(v)?'bad':good(v)?'ok':'unknown';
function createQualityWindow(now=Date.now){
  let previous=new Map(),buckets=new Map(),since=null,lastAt=null;
  return function sample(diagnostics){
    const t=now(),stamp=diagnostics?.since;
    if(!stamp||!Array.isArray(diagnostics.rows))return [];
    const reset=stamp!==since||lastAt===null||t<lastAt||t-lastAt>5*MINUTE;
    if(reset){previous.clear();buckets.clear();}
    since=stamp;lastAt=t;
    const next=new Map();
    for(const r of diagnostics.rows.slice(0,256)){
      if(!r||r.protocol==='PIPELINE'||!known(r.decoded)||!known(r.suspected_corrupt))continue;
      const k=ident(r.source_id,r.frequency||'',r.protocol);
      const prior=previous.get(k), bins=buckets.get(k)||[];
      const n=prior?r.decoded-prior.decoded:0,c=prior?r.suspected_corrupt-prior.suspected_corrupt:0;
      const valid=prior&&n>=0&&c>=0&&c<=n;
      const recent=valid?bins.filter(b=>t-b.at<WINDOW):[];
      if(valid&&n)recent.push({at:t,n,c});
      buckets.set(k,recent.slice(-30));next.set(k,r);
    }
    for(const k of buckets.keys())if(!next.has(k))buckets.delete(k);
    previous=next;
    return [...next].map(([key,r])=>{
      const bins=buckets.get(key)||[];
      const decoded=bins.reduce((n,b)=>n+b.n,0),corrupt=bins.reduce((n,b)=>n+b.c,0);
      return {source_id:r.source_id,frequency:r.frequency||null,protocol:r.protocol,decoded,corrupt,
        percent:decoded?100*corrupt/decoded:null,lastAt:r.last_at||null};
    });
  };
}
function buildConditions(sample,cfg,now=Date.now()){
  const out=[],complete=[];
  const add=(category,key,label,detail,status,delayMs=0)=>out.push({key:ident(category,key),category,label:clean(label),detail:clean(detail,300),state:status,delayMs});
  const th=cfg.thresholds,host=sample.host;
  if(Array.isArray(sample.local)){
    complete.push('receiver','corruption','restarts');
    const ids=new Map();
    for(const r of sample.local)ids.set(r.source_id,(ids.get(r.source_id)||0)+1);
    for(const r of sample.local.slice(0,128)){
      if(ids.get(r.source_id)!==1)continue;
      const label=r.label||r.source_id,info=[label,r.frequency].filter(Boolean).join(' · ');
      const expected=sample.expectedRunning===true, disabled=sample.expectedRunning===false;
      add('receiver',r.source_id,info, r.diagnostic?'RF diagnostic in progress':r.running?'Receiver audio pipeline is running':'Expected receiver pipeline is not ready',
        disabled?'inactive':!expected||r.diagnostic?'unknown':r.running?'ok':'bad',th.receiverMinutes*MINUTE);
      const restarts=sample.metrics?.restarts?.find(x=>x.source_id===r.source_id);
      const recent=restarts?.recent??0,age=now-Date.parse(sample.metrics?.since||'');
      add('restarts',r.source_id,info,`${recent} automatic pipeline respawns in the last 15 minutes`,
        disabled?'inactive':!expected||r.diagnostic||!known(age)?'unknown':recent>=th.restartCount?'bad':age>=WINDOW?'ok':'unknown');
      for(const protocol of (r.protocols||[]).slice(0,4)){
        const q=sample.quality?.find(q=>q.source_id===r.source_id&&q.protocol===protocol&&
          (q.frequency===r.frequency||(!q.frequency&&String(r.frequency).includes(':'))));
        const detail=q&&q.decoded?`${q.corrupt}/${q.decoded} parser records suspected corrupt (${q.percent.toFixed(1)}%) in 15 minutes`:'Not enough recent decoder records';
        const usable=expected&&r.running&&q&&q.decoded>=th.minimumDecodes;
        add('corruption',ident(r.source_id,r.frequency,protocol),info+' · '+protocol,detail,
          disabled?'inactive':!usable?'unknown':q.percent>=th.corruptionPercent?'bad':q.percent<=Math.max(0,th.corruptionPercent-5)?'ok':'unknown');
      }
    }
  }
  if(sample.protocols&&!sample.protocols.persistenceError&&Array.isArray(sample.protocols.rows)){
    complete.push('protocol');
    for(const r of sample.protocols.rows.slice(0,256)){
      const info=[r.label||r.source_id,r.frequency,r.protocol].filter(Boolean).join(' · ');
      const decodedAt=Date.parse(r.lastAt||'');
      add('protocol',r.key,info,r.status==='overdue'?`No accepted output within ${r.thresholdMinutes} minutes`:'Accepted decoder output resumed',
        !r.enabled||sample.expectedRunning===false?'inactive':r.status==='overdue'?'bad':(r.status==='healthy'||(r.status==='waiting'&&r.alertAt===null&&known(decodedAt)))?'ok':'unknown');
      if(out.at(-1).state==='ok'&&r.status==='waiting')out.at(-1).evidenceAt=known(decodedAt)?decodedAt:null;
    }
  }
  if(host){
    const deg=host.temperatureC;
    add('temperature','cpu','CPU temperature',known(deg)?deg.toFixed(1)+' °C':'Temperature unavailable',
      state(deg,v=>v>=th.temperatureC,v=>v<=th.temperatureC-3),MINUTE);
    for(const [name,usage] of [['root',host.disk],['database',host.databaseDisk]]){
      const percent=usage?.total>0?100*usage.avail/usage.total:null;
      add('disk',name,name==='root'?'Root filesystem':'Database filesystem',
        known(percent)?percent.toFixed(1)+'% available':'Disk measurement unavailable',
        name==='database'&&usage?.sameAsRoot?'inactive':state(percent,v=>v<=th.diskFreePercent,v=>v>=th.diskFreePercent+2),MINUTE);
    }
    for(const [key,label] of [['undervoltage','Raspberry Pi undervoltage'],['throttling','Raspberry Pi throttling']]){
      const v=host.power?.[key];
      add('power',key,label,v===true?'Currently detected':v===false?'Not currently detected':'Measurement unavailable',v===true?'bad':v===false?'ok':'unknown',MINUTE);
    }
  }
  for(const r of sample.integrity?.checks||[]){
    if(!['live','archive'].includes(r.database))continue;
    // An old successful check doesn't prove the current file is healthy.
    const fresh=now-Date.parse(sample.integrity.checkedAt)<=26*60*MINUTE;
    add('integrity',r.database,r.database==='live'?'Live database quick check':'Archive database quick check',
      r.status==='corrupt'?'SQLite reported integrity errors':r.status==='ok'?'SQLite quick_check passed':'Integrity not established',
      r.status==='corrupt'?'bad':r.status==='ok'&&fresh?'ok':r.status==='not_present'?'inactive':'unknown');
  }
  if(sample.update){
    const job=sample.update;
    add('update','job','System maintenance',job.phase==='done'?'Latest update completed':job.phase==='rolled-back'?'Latest update rolled back':'Latest update failed',
      ['failed','rolled-back'].includes(job.phase)?'bad':job.phase==='done'?'ok':'unknown');
  }
  return {conditions:out,completeCategories:complete};
}
module.exports={createQualityWindow,buildConditions,WINDOW};
