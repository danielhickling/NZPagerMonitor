import {useEffect,useRef,useState} from 'react';
import {Activity} from 'lucide-react';
import {adminFetchRfDiagnostics,adminStartRfDiagnostics,adminCancelRfDiagnostics} from '../../utils/api.js';

const active = job => ['reserving','testing','restoring','cancelling'].includes(job?.phase);
const num = v => Number.isFinite(v) ? v.toFixed(1) : '—';
function Spectrum({stage,frequency}){
  const spec=useRef(null),water=useRef(null);
  useEffect(()=>{
    if(!stage.spectrum?.length||!spec.current||!water.current)return;
    const draw=spec.current.getContext('2d'),w=spec.current.width,h=spec.current.height;
    const first=stage.spectrum[0].hz,last=stage.spectrum.at(-1).hz;
    const left=42,right=w-12,top=10,bottom=h-25;
    const x=hz=>left+(right-left)*(hz-first)/(last-first);
    const y=db=>bottom-(bottom-top)*Math.max(0,Math.min(40,db))/40;
    draw.fillStyle='#101b29';draw.fillRect(0,0,w,h);
    draw.fillStyle='#273a50';draw.fillRect(x(frequency-7500),top,x(frequency+7500)-x(frequency-7500),bottom-top);
    draw.font='11px sans-serif';draw.fillStyle='#c2cfdf';draw.strokeStyle='#34445a';
    for(const d of [0,10,20,30,40]){
      draw.beginPath();draw.moveTo(left,y(d));draw.lineTo(right,y(d));draw.stroke();
      draw.fillText(String(d)+' dB',3,y(d)+4);
    }
    draw.fillText((first/1e6).toFixed(3),left,bottom+16);
    draw.textAlign='right';draw.fillText((last/1e6).toFixed(3)+' MHz',right,bottom+16);draw.textAlign='left';
    draw.strokeStyle='#75d5f7';draw.lineWidth=1.5;draw.beginPath();
    stage.spectrum.forEach((p,i)=>{if(i)draw.lineTo(x(p.hz),y(p.excess));else draw.moveTo(x(p.hz),y(p.excess));});draw.stroke();
    const ctx=water.current.getContext('2d'),ww=water.current.width,hh=water.current.height;
    ctx.fillStyle='#101b29';ctx.fillRect(0,0,ww,hh);
    const rows=stage.waterfall||[],cols=stage.spectrum.length;
    if(rows.length){
      const width=ww/cols,height=hh/rows.length;
      rows.forEach((row,j)=>row.forEach((v,i)=>{
        const t=Math.min(1,v/35);
        ctx.fillStyle=`rgb(${Math.round(15+240*t)},${Math.round(20+185*t*t)},${Math.round(40+35*t)})`;
        ctx.fillRect(Math.floor(i*width),Math.floor(j*height),Math.ceil(width)+1,Math.ceil(height)+1);
      }));
      ctx.strokeStyle='#fff';ctx.setLineDash([3,3]);ctx.beginPath();
      const centre=ww*(frequency-first)/(last-first);ctx.moveTo(centre,0);ctx.lineTo(centre,hh);ctx.stroke();ctx.setLineDash([]);
    }
  },[stage,frequency]);
  return <div style={{minWidth:0}}>
    <canvas ref={spec} width={640} height={156} style={{width:'100%',display:'block',borderRadius:'4px'}} aria-label={`95th percentile spectral excess at ${stage.gain} dB gain, shaded assigned channel`} role="img"/>
    <canvas ref={water} width={640} height={130} style={{width:'100%',display:'block',borderRadius:'4px',marginTop:8}} aria-label="Captured spectrum waterfall, relative excess 0 to 35 dB; time runs top to bottom" role="img"/>
    <div style={{fontSize:'0.7rem',color:'var(--text-3)',marginTop:4}}>Spectrum above quiet baseline; waterfall: dark = quiet, bright = stronger power (0–35 dB). Dashed line = assigned channel.</div>
  </div>;
}
function Summary({job}){
  const save=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(job,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='nz-rf-diagnostic-'+job.id+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return <div className="pm-card" style={{marginTop:'1rem'}}>
    <div className="pm-section-title">Diagnostic result — {job.frequency} · {job.serial}</div>
    <p style={{fontSize:'0.8rem'}}>Status: <strong>{job.phase}</strong> · Original gain {job.configuredGain} dB · PPM {job.configuredPpm}</p>
    {job.restored!==null&&<p role="status" style={{color:job.restored?'var(--accent-green)':'var(--accent-red)'}}>{job.restored?'Original reception restored and audio verified.':'Reception not verified. Check SDR Control.'}</p>}
    {job.error&&<p role="alert" style={{color:'var(--accent-red)'}}>{job.error}</p>}
    {job.kind==='clock'&&job.clock&&<div>
      <p>Cumulative sample-clock estimate: <strong>{job.clock.cumulativePpm??'—'} PPM</strong> ({job.clock.measurements} measurements)</p>
      <p>Minimum samples lost per million: {job.clock.minSamplesPerMillionLost??'Not reported'} · Reported lost bytes: {job.clock.reportedBytesLost??'Not reported'}</p>
      <p style={{fontSize:'0.78rem',color:'var(--text-3)'}}>This is a sample-clock estimate, not calibrated RF tuning. Do not enter it as a PPM correction without verifying a known carrier.</p>
    </div>}
    {!!job.stages?.length&&<>
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',textAlign:'left',fontSize:'0.8rem',borderCollapse:'collapse'}}>
          <thead><tr>{['Gain','Quiet power¹','95th margin','Active margin²','Active / records'].map(t=><th key={t} style={{padding:'0.45rem'}}>{t}</th>)}</tr></thead>
          <tbody>{job.stages.map(s=><tr key={s.gain} style={{borderTop:'1px solid var(--border-soft)'}}>{[s.gain+' dB',num(s.noise)+' dB',num(s.margin)+' dB',s.activeMargin===null?'—':num(s.activeMargin)+' dB',s.activeRecords+' / '+s.records].map((v,i)=><td key={i} style={{padding:'0.45rem'}}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {job.phase==='done'&&<p>{job.recommendedGain==null?<strong>No reliable gain recommendation: insufficient identifiable activity in one or more windows. Repeat with longer captures.</strong>:<strong>Suggested starting gain: {job.recommendedGain} dB. Set manually in SDR Control and verify decoder quality.</strong>}</p>}
      <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>¹ Relative FFT power, not calibrated dBm. ² Median margin among one-second records at least 6 dB above adjacent spectrum; at least five required per gain. Sequential tests may contain different traffic. No RF error rate or actual decoder accuracy is measured.</p>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,300px),1fr))',gap:'0.8rem',marginTop:'1rem'}}>
        {job.stages.map(s=><div key={s.gain}><div style={{fontWeight:600,marginBottom:5}}>{s.gain} dB gain · {s.binHz.toFixed(1)} Hz bins</div><Spectrum stage={s} frequency={job.frequencyHz}/></div>)}
      </div>
    </>}
    {!active(job)&&<button className="pm-btn" onClick={save} style={{marginTop:'0.8rem'}}>Export result JSON</button>}
  </div>;
}
export default function RfDiagnostics(){
  const [data,setData]=useState(null),[error,setError]=useState(null),[formError,setFormError]=useState(null);
  const [source,setSource]=useState(''),[kind,setKind]=useState('spectrum'),[seconds,setSeconds]=useState(300),[confirm,setConfirm]=useState(false),[sending,setSending]=useState(false);
  const busy=active(data?.job);
  const poll=useRef(0);
  useEffect(()=>{
    let alive=true,timer;
    const fetchStatus=async()=>{
      const id=++poll.current;
      try{const v=await adminFetchRfDiagnostics();if(alive&&id===poll.current){setData(v);setError(null);}}
      catch(e){if(alive&&id===poll.current)setError(e.message);}
      finally{if(alive)timer=setTimeout(fetchStatus,4000);}
    };
    fetchStatus();return()=>{alive=false;clearTimeout(timer);};
  },[]);
  const selected=data?.candidates?.find(r=>r.source===source);
  const minutes=(kind==='spectrum'?3:1)*seconds/60;
  const action=async(cancel)=>{
    setSending(true);setFormError(null);
    try{
      const r=cancel?await adminCancelRfDiagnostics():await adminStartRfDiagnostics({source,kind,seconds,confirm});
      ++poll.current;setData(prev=>({...prev,job:r.job,candidates:[]}));setConfirm(false);
    }catch(e){setFormError(e.message);}
    finally{setSending(false);}
  };
  const job=data?.job;
  return <div style={{maxWidth:1050}}>
    <h2 style={{display:'flex',alignItems:'center',gap:'0.5rem',fontSize:'1rem',margin:'0 0 1rem'}}><Activity size={16}/> RF Diagnostics</h2>
    {error&&<p role="alert" style={{color:'var(--accent-red)'}}>{error}</p>}
    <div className="pm-card">
      <div className="pm-section-title">Receiver commissioning</div>
      <p style={{fontSize:'0.8rem'}}>Test one local, serial-identified FM receiver while the other receivers continue reception. No message contents or RF recordings are stored. Only the last result is retained in memory until the service restarts.</p>
      {!busy&&<div style={{display:'grid',gap:'0.65rem'}}>
        <label>Receiver<select className="pm-input" style={{display:'block',width:'100%'}} value={source} onChange={e=>{setSource(e.target.value);setConfirm(false);}}>
          <option value="">Select a running receiver</option>
          {(data?.candidates||[]).map(r=><option key={r.source} value={r.source}>{r.frequency} — {r.serial} (gain {r.gain} dB)</option>)}
        </select></label>
        {!data?.candidates?.length&&<p style={{fontSize:'0.78rem',color:'var(--text-3)'}}>Requires at least two stable local receivers with unique USB serials. Remote, single legacy, airband and special bias/direct-sampling configurations are not supported.</p>}
        <label>Test<select className="pm-input" style={{display:'block',width:'100%'}} value={kind} onChange={e=>{setKind(e.target.value);setConfirm(false);}}>
          <option value="spectrum">Gain sweep — 14.4, 20.7, 32.8 dB</option><option value="clock">USB stability / sample-clock PPM estimate</option>
        </select></label>
        <label>Duration per stage<select className="pm-input" style={{display:'block',width:'100%'}} value={seconds} onChange={e=>{setSeconds(Number(e.target.value));setConfirm(false);}}>
          <option value={60}>1 minute (quick)</option><option value={300}>5 minutes (recommended)</option><option value={600}>10 minutes (quiet channel)</option>
        </select></label>
        <div role="note" style={{padding:'0.7rem',border:'1px solid var(--accent-amber)',borderRadius:5,fontSize:'0.8rem'}}>
          Reception on {selected?.frequency||'the selected frequency'} is interrupted for approximately {minutes} minutes plus restoration time. Pages sent during that interval can be missed. Keep antennas unchanged; do not unplug or update the service during testing.
          <label style={{display:'flex',gap:6,marginTop:8,alignItems:'center'}}><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> I accept this temporary interruption.</label>
        </div>
        <button className="pm-btn pm-btn-primary" disabled={!selected||!confirm||sending||data?.maintenance||!!error} onClick={()=>action(false)}>Start diagnostic</button>
      </div>}
      {busy&&<div role="status">
        <p><strong>{job.frequency}</strong> · {job.phase} {job.kind==='spectrum'&&job.stage>0?`· stage ${job.stage}/3 · ${job.gain} dB`:''}</p>
        {job.phase==='testing'&&<progress max={job.seconds} value={Math.max(0,Math.min(job.seconds,(Date.now()-Date.parse(job.stageStartedAt||job.startedAt))/1000))} style={{width:'100%'}}/>}
        <p style={{fontSize:'0.8rem',color:'var(--text-3)'}}>The job continues even if you navigate away. The server attempts to restore and verify the original receiver configuration at completion or cancellation. Protocol supervision is paused during this diagnostic.</p>
        <button className="pm-btn" disabled={sending||['restoring','cancelling'].includes(job.phase)} onClick={()=>action(true)}>Cancel and restore reception</button>
      </div>}
      {data?.maintenance&&<p role="status">System maintenance is active.</p>}
      {formError&&<p role="alert" style={{color:'var(--accent-red)'}}>{formError}</p>}
    </div>
    {job&&<Summary job={job}/>}
  </div>;
}
