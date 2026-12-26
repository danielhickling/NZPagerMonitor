import {useEffect,useRef,useState} from 'react';
import {adminFetchProtocolSupervision,adminSaveProtocolSupervision,adminPauseProtocolSupervision} from '../../utils/api.js';

const time=v=>v?new Date(v).toLocaleString():'—';
const statuses={
  disabled:['Disabled','var(--text-3)'],
  waiting:['Awaiting decode','var(--accent-amber)'],
  healthy:['Receiving','var(--accent-green)'],
  overdue:['Overdue','var(--accent-red)'],
  paused:['Paused','var(--accent-amber)'],
  waiting_pipeline:['Pipeline not ready','var(--text-3)']
};
const eventLabels={overdue:'Overdue',restored:'Restored',restart:'Restart requested',restart_skipped:'Restart skipped',restart_failed:'Restart unavailable'};
const rule=r=>({source_id:r.source_id,frequency:r.frequency,protocol:r.protocol,enabled:r.enabled,thresholdMinutes:r.thresholdMinutes,autoRestart:r.autoRestart});
const tableStyle={width:'100%',borderCollapse:'collapse',fontSize:'0.8rem'};
const cell={padding:'0.55rem 0.4rem',borderBottom:'1px solid var(--border)',textAlign:'left',verticalAlign:'middle'};
const small={fontSize:'0.78rem',color:'var(--text-3)',lineHeight:1.55};
export default function ProtocolSupervision(){
  const [data,setData]=useState(null),[drafts,setDrafts]=useState({}),[error,setError]=useState(''),
    [busy,setBusy]=useState(false),[pause,setPause]=useState(30),[feedback,setFeedback]=useState('');
  const pending=useRef(false), revision=useRef(0);
  useEffect(()=>{
    let disposed=false;
    async function reload(){
      if(pending.current)return;
      const version=revision.current;
      try{const result=await adminFetchProtocolSupervision();if(!disposed&&!pending.current&&version===revision.current){setData(result);setError('');}}
      catch(e){if(!disposed&&!pending.current&&version===revision.current)setError(e.message);}
    }
    reload();const timer=setInterval(reload,10000);
    return()=>{disposed=true;clearInterval(timer);};
  },[]);
  const rows=data?.rows||[];
  const keys=new Set(rows.map(r=>r.key));
  const stale=Object.keys(drafts).some(k=>!keys.has(k));
  const state=r=>({...rule(r),...drafts[r.key]});
  const edit=(r,patch)=>setDrafts(d=>({...d,[r.key]:{...d[r.key],...patch}}));
  const invalid=rows.some(r=>{const n=state(r).thresholdMinutes;return String(n).trim()===''||!Number.isInteger(Number(n))||Number(n)<5||Number(n)>10080;});
  async function act(fn,success,clearDrafts=false){
    if(pending.current)return;
    pending.current=true;revision.current++;setBusy(true);setError('');setFeedback('');
    try{
      const result=await fn();setData(result);if(clearDrafts)setDrafts({});setFeedback(success);
    }catch(e){setError(e.message);}
    finally{pending.current=false;setBusy(false);}
  }
  const groups=new Map();
  for(const r of rows){
    const k=JSON.stringify([r.source_id,r.frequency]);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(r);
  }
  const save=()=>act(()=>adminSaveProtocolSupervision(rows.map(r=>{
    const s=state(r);return {...s,thresholdMinutes:Number(s.thresholdMinutes),autoRestart:s.enabled&&r.restartable&&s.autoRestart};
  })),'Supervision settings saved.',true);
  return <div style={{display:'grid',gap:'1rem'}}>
    <section className="pm-card">
      <div className="pm-section-title">Protocol supervision</div>
      <p style={small}>Monitor expected traffic independently for each local receiver and protocol. A POCSAG page cannot reset the FLEX timer. The last decode is measured before feed filtering and duplicate suppression, including accepted empty or tone pages. This is not a signal-strength or bit-error measurement; silence may be normal.</p>
      {error&&<p role="alert" style={{color:'var(--accent-red)',fontSize:'0.8rem'}}>{error}</p>}
      {data?.persistenceError&&<p role="alert" style={{color:'var(--accent-red)',fontSize:'0.8rem'}}>{data.persistenceError}</p>}
      {feedback&&<p role="status" style={{color:'var(--accent-green)',fontSize:'0.8rem'}}>{feedback}</p>}
      {!data&&!error&&<p style={small}>Loading receiver configuration…</p>}
      {data&&!rows.length&&<p style={small}>No independently identifiable local decoder protocols are configured. Remote clients continue using the existing Dead Air settings.</p>}
      {stale&&<p role="alert" style={{color:'var(--accent-amber)',fontSize:'0.8rem'}}>Receiver configuration changed while editing. Discard changes and configure the current receivers.</p>}
      <fieldset disabled={busy||!!data?.persistenceError} style={{border:0,padding:0,margin:0,minWidth:0}}>
        {[...groups.entries()].map(([k,list])=><div key={k} style={{marginTop:'1rem'}}>
          <div style={{display:'flex',justifyContent:'space-between',flexWrap:'wrap',gap:'0.4rem',alignItems:'baseline'}}>
            <strong style={{fontSize:'0.9rem'}}>{list[0].label} · {list[0].frequency||'Unknown frequency'}</strong>
            <span style={{...small,color:list[0].running?'var(--accent-green)':'var(--text-3)'}}>{list[0].running?'Audio flowing':'Pipeline not ready'}</span>
          </div>
          <div style={{overflowX:'auto'}}>
            <table style={tableStyle}>
              <thead><tr>{['Protocol','Status','Last accepted decode','Enabled','Timeout (min)','Auto restart'].map(h=><th key={h} style={cell}>{h}</th>)}</tr></thead>
              <tbody>{list.map(r=>{
                const s=state(r),[label,color]=statuses[r.status]||['Unknown','var(--text-3)'];
                return <tr key={r.key}>
                  <td style={cell}><strong>{r.protocol}</strong></td>
                  <td style={{...cell,color}}>{label}{r.attempted&&r.status==='overdue'&&<div style={small}>Recovery considered</div>}</td>
                  <td style={{...cell,whiteSpace:'nowrap'}}>{time(r.lastAt)}</td>
                  <td style={cell}><input type="checkbox" aria-label={'Enable '+r.label+' '+r.protocol} checked={s.enabled} onChange={e=>edit(r,{enabled:e.target.checked,...(!e.target.checked?{autoRestart:false}:{})})}/></td>
                  <td style={cell}><input className="pm-input" style={{width:'6rem'}} type="number" min="5" max="10080" step="1" aria-label={'Timeout '+r.label+' '+r.protocol} value={s.thresholdMinutes} onChange={e=>edit(r,{thresholdMinutes:e.target.value})}/></td>
                  <td style={cell}><input type="checkbox" aria-label={'Auto restart '+r.label+' '+r.protocol} checked={r.restartable&&s.enabled&&s.autoRestart} disabled={!s.enabled||!r.restartable} onChange={e=>edit(r,{autoRestart:e.target.checked})}/>{!r.restartable&&<span style={small}> Not supported</span>}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </div>)}
        {!!rows.length&&<div style={{display:'flex',alignItems:'center',gap:'0.65rem',marginTop:'1rem',flexWrap:'wrap'}}>
          <button className="pm-btn pm-btn-primary" disabled={busy||invalid||stale||!Object.keys(drafts).length} onClick={save}>{busy?'Saving…':'Save settings'}</button>
          <button className="pm-btn" disabled={!Object.keys(drafts).length} onClick={()=>setDrafts({})}>Discard changes</button>
          {invalid&&<span style={{...small,color:'var(--accent-red)'}}>Use a whole number between 5 and 10,080 minutes.</span>}
        </div>}
      </fieldset>
      <p style={small}>All rules start disabled. Enable only protocols that normally carry traffic. Auto restart is optional for local rtl_fm receivers: one attempt per outage, at least 30 minutes between attempts, at most three per receiver per 24 hours. Voice/airband and remote clients are never restarted by this feature.</p>
    </section>
    <section className="pm-card">
      <div className="pm-section-title">Maintenance pause</div>
      <p style={small}>Web updates automatically suspend protocol supervision. For antenna work or planned maintenance, pause supervision temporarily; the receivers and feed stay running. Monitoring resumes with a fresh grace period, without forgetting earlier unresolved outages.</p>
      {data?.pauseUntil&&<p role="status" style={{color:'var(--accent-amber)',fontSize:'0.8rem'}}>Paused until {time(data.pauseUntil)}</p>}
      <div style={{display:'flex',gap:'0.5rem',alignItems:'center',flexWrap:'wrap'}}>
        <select className="pm-input" aria-label="Pause duration" value={pause} onChange={e=>setPause(Number(e.target.value))}>
          {[15,30,60,120,240].map(n=><option key={n} value={n}>{n} minutes</option>)}
        </select>
        <button className="pm-btn" disabled={busy||!data||!!data.persistenceError} onClick={()=>act(()=>adminPauseProtocolSupervision(pause),'Supervision paused.')}>Pause supervision</button>
        <button className="pm-btn" disabled={busy||!data?.pauseUntil||!!data?.persistenceError} onClick={()=>act(()=>adminPauseProtocolSupervision(0),'Supervision resumed.')}>Resume</button>
      </div>
    </section>
    <section className="pm-card">
      <div className="pm-section-title">Supervision history</div>
      <p style={small}>Most recent 200 events, retained for up to 30 days. Alerts and restoration notices also appear in the live status bar; browser sound requires the usual audio permissions.</p>
      {!data?.events?.length?<p style={small}>No supervision events recorded.</p>:<div style={{overflowX:'auto'}}>
        <table style={tableStyle}>
          <thead><tr>{['Time','Receiver / frequency','Protocol','Event','Details'].map(h=><th key={h} style={cell}>{h}</th>)}</tr></thead>
          <tbody>{data.events.map((e,i)=><tr key={e.at+e.source_id+e.protocol+e.type+i}>
            <td style={{...cell,whiteSpace:'nowrap'}}>{time(e.at)}</td><td style={cell}>{e.source_id} · {e.frequency}</td><td style={cell}>{e.protocol}</td>
            <td style={{...cell,color:e.type==='overdue'?'var(--accent-red)':e.type==='restored'?'var(--accent-green)':'var(--text-2)'}}>{eventLabels[e.type]||e.type}</td>
            <td style={cell}>{e.detail}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  </div>;
}
