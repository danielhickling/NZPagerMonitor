import { useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { adminFetchReceiverHealth } from '../../utils/api.js';
import { useAdminFetch } from '../../hooks/useAdminFetch.js';

const fmt = n => Number.isFinite(n) ? n.toLocaleString() : '—';
const time = v => v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString() : '—';
const gb = n => Number.isFinite(n) ? (n / 1e9).toFixed(1)+' GB' : '—';
const ratio = (n,d) => d ? (100*n/d).toFixed(1)+'%' : '—';
const duration = (start,now) => {
  const n = Math.max(0,Date.parse(now)-Date.parse(start));
  return start && Number.isFinite(n) ? `${Math.floor(n/3600000)}h ${Math.floor(n/60000)%60}m` : '—';
};

function Field({label,value}) {
  return <div style={{display:'flex',justifyContent:'space-between',gap:'0.6rem',padding:'0.25rem 0',fontSize:'0.8rem'}}>
    <span style={{color:'var(--text-3)'}}>{label}</span>
    <span style={{color:'var(--text-1)',textAlign:'right',overflowWrap:'anywhere'}}>{value ?? '—'}</span>
  </div>;
}

function ReceiverCard({receiver:r,now,remote=false}) {
  const label = remote ? (!r.online ? 'Client offline' : r.running===true ? 'Client online · SDR running' : r.running===false ? 'Client online · SDR stopped' : 'Client online · SDR unknown')
    : r.diagnostic ? 'RF diagnostic — intentionally paused' : r.running ? 'Audio flowing' : r.failed ? 'Pipeline error' : r.active ? 'Waiting for audio' : 'Stopped';
  const color = remote ? (!r.online || r.running===false ? 'var(--accent-amber)' : 'var(--accent-green)') : r.running ? 'var(--accent-green)' : r.failed ? 'var(--accent-red)' : 'var(--text-3)';
  return <div className="pm-card" style={{minWidth:0}}>
    <div className="pm-section-title" style={{overflowWrap:'anywhere'}}>{r.label}</div>
    <div style={{fontSize:'0.8rem',fontWeight:600,color,marginBottom:'0.5rem'}}>{label}</div>
    <Field label="Source" value={r.source_id}/>
    {!remote && <Field label="Configured serial" value={r.serial || 'Not configured'}/>}
    <Field label="Frequency" value={r.frequency || '—'}/>
    {!remote && <>
      <Field label="Device index" value={r.device}/>
      <Field label="Gain setting" value={r.gain==null ? '—' : r.gain==='0' ? 'Automatic (0)' : r.gain+' dB'}/>
      <Field label="PPM setting" value={r.ppm}/>
      <Field label="Pipeline age" value={duration(r.startedAt,now)}/>
    </>}
    <Field label="Last reported message" value={time(r.lastMessage)}/>
  </div>;
}

function Host({host:h}) {
  if (!h) return null;
  return <div className="pm-card">
    <div className="pm-section-title">Host health</div>
    <Field label="Temperature" value={h.temperatureC==null?'Unavailable':h.temperatureC.toFixed(1)+' °C'}/>
    <Field label="RAM used / total" value={gb(h.memoryTotal-h.memoryFree)+' / '+gb(h.memoryTotal)}/>
    <Field label="Root disk used / total" value={h.disk ? gb(h.disk.used)+' / '+gb(h.disk.total) : 'Unavailable'}/>
    <Field label="1 / 5 / 15-minute load" value={h.load?.map(n=>n.toFixed(2)).join(' / ')}/>
    <Field label="Undervoltage" value={h.power ? h.power.undervoltage?'Detected now':h.power.undervoltageSinceBoot?'Detected since boot':'Not reported' : 'Unavailable'}/>
    <Field label="Throttling" value={h.power ? h.power.throttling?'Active now':h.power.throttlingSinceBoot?'Occurred since boot':'Not reported' : 'Unavailable'}/>
  </div>;
}

function History({history:h}) {
  const rows=h?.rows || [], hourly=h?.hourly || [];
  const count=key=>hourly.reduce((s,r)=>s+(r[key]||0),0);
  const hours=Math.min(168,h?.hours||24);
  const byHour=new Map(hourly.map(r=>[Date.parse(r.hour),r]));
  const bins=Array.from({length:hours},(_,i)=>{
    const ms=Date.parse(h.start)+i*3600000;
    return {ms,entry:byHour.get(ms)};
  });
  const peak=Math.max(1,...hourly.map(r=>r.decoded||0));
  return <div className="pm-card">
    <div className="pm-section-title">Persisted hourly decoder history</div>
    <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginBottom:'0.75rem'}}>
      Last saved {time(h.lastFlush)}. Current partial hour included. Bars show recorded decoder output; missing hours may mean no traffic or no monitoring.
    </div>
    {h.persistenceError && <p role="alert" style={{color:'var(--accent-amber)'}}>{h.persistenceError}</p>}
    {h.dropped>0 && <p role="alert">Some diagnostic buckets were dropped while the pending queue was full.</p>}
    {h.truncated && <p role="alert">Source table limited to 256 groups. Hourly totals include all retained groups.</p>}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:'0.6rem',marginBottom:'1rem'}}>
      {[['Decoded',count('decoded')],['Suspect / decoded',ratio(count('suspected_corrupt'),count('decoded'))],['Empty',count('empty')],['Duplicates',count('deduped')],['Stored',count('stored')],['Pipeline failures',count('failures')],['Watchdog events',count('watchdogs')]].map(([label,n])=>
        <div key={label} style={{padding:'0.65rem',background:'var(--bg-3)',borderRadius:'0.4rem'}}>
          <div style={{fontSize:'0.72rem',color:'var(--text-3)'}}>{label}</div>
          <div style={{fontSize:'1.15rem',fontWeight:700,color:'var(--text-1)'}}>{typeof n==='number'?fmt(n):n}</div>
        </div>)}
    </div>
    <div role="img" aria-label="Hourly decoder output; detailed counts are available in the source table below" style={{height:'100px',display:'flex',alignItems:'end',gap:hours===168?'1px':'3px',borderBottom:'1px solid var(--border-soft)',marginBottom:'0.4rem'}}>
      {bins.map(({ms,entry})=><div key={ms} title={`${time(new Date(ms).toISOString())}: ${entry?fmt(entry.decoded)+' decodes':'no recorded data'}`}
        style={{flex:'1 1 0',minWidth:0,height:entry?Math.max(2,100*entry.decoded/peak)+'%':'2px',background:entry?'var(--accent-blue)':'var(--border-soft)'}}/>)}
    </div>
    <div style={{display:'flex',justifyContent:'space-between',fontSize:'0.7rem',color:'var(--text-3)',marginBottom:'1rem'}}><span>{time(h.start)}</span><span>Current hour</span></div>
    {!rows.length ? <p style={{color:'var(--text-3)'}}>No persisted receiver activity in this window yet.</p> :
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',fontSize:'0.75rem',textAlign:'left',borderCollapse:'collapse'}}>
          <thead><tr>{['Receiver / frequency','Protocol','Decoded','Empty','Suspect %','Duplicate','Stored','Failures','Watchdog','Last decode'].map(t=><th key={t} style={{padding:'0.5rem 0.3rem'}}>{t}</th>)}</tr></thead>
          <tbody>{rows.map(r=><tr key={JSON.stringify([r.source_id,r.frequency,r.serial,r.protocol])} style={{borderTop:'1px solid var(--border-soft)'}}>
            {[r.source_id+' / '+(r.frequency||'—'),r.protocol,fmt(r.decoded),fmt(r.empty),ratio(r.suspected_corrupt,r.decoded),fmt(r.deduped),fmt(r.stored),fmt(r.failures),fmt(r.watchdogs),time(r.last_at)].map((v,i)=><td key={i} style={{padding:'0.45rem 0.3rem',overflowWrap:'anywhere'}}>{v}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Counts are pre-deduplication decoder output, not RF signal power or bit error rate. Empty tone pages may be valid. Pipeline failures can include multiple events per restart.</p>
  </div>;
}

export default function ReceiverHealth() {
  const [hours,setHours]=useState(24);
  const {data,loading,error,reload}=useAdminFetch(()=>adminFetchReceiverHealth(hours),null,[hours]);
  useEffect(()=>{
    const timer=setInterval(reload,30000);
    return ()=>clearInterval(timer);
  },[reload]);
  // Ignore an old window's response if a request completes out of order.
  const current=data?.history?.hours===hours ? data : null;
  return <div style={{maxWidth:'1050px'}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'0.75rem',flexWrap:'wrap',marginBottom:'1rem'}}>
      <h2 style={{display:'flex',alignItems:'center',gap:'0.5rem',margin:0,fontSize:'1rem',fontWeight:700}}><Activity size={16}/> Receiver Health</h2>
      <div style={{display:'flex',gap:'0.5rem',alignItems:'center'}}>
        <select className="pm-input" aria-label="History window" value={hours} onChange={e=>setHours(Number(e.target.value))}>
          <option value={24}>24 hourly buckets</option><option value={168}>7 days</option>
        </select>
        <button className="pm-btn" onClick={reload} disabled={loading}><RefreshCw size={12}/> {loading?'Refreshing…':'Refresh'}</button>
      </div>
    </div>
    {error && <p role="alert" style={{color:'var(--accent-red)'}}>{error}</p>}
    {!current ? <p>{loading?'Loading diagnostics…':'No current diagnostics available.'}</p> : <>
      <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Refreshes every 30 seconds. A quiet paging channel is not a receiver fault.</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,250px),1fr))',gap:'0.75rem',marginBottom:'1rem'}}>
        {current.local?.map((r,i)=><ReceiverCard key={r.source_id+':'+i} receiver={r} now={current.now}/>)}
        {current.remote?.map(r=><ReceiverCard key={'remote:'+r.source_id} receiver={r} remote now={current.now}/>)}
        <Host host={current.host}/>
      </div>
      <History history={current.history}/>
    </>}
  </div>;
}
