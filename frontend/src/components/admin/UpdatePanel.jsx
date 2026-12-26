import { useState, useEffect, useRef } from 'react';
import { RefreshCw, CheckCircle, AlertCircle, GitCommit, Loader, List } from 'lucide-react';
import { adminFetchUpdateStatus, adminFetchUpdateJob, adminStartUpdateJob, adminRetryUpdateRestart } from '../../utils/api.js';
import DependencyInventory from './DependencyInventory.jsx';

const TERMINAL = ['done','failed','rolled-back'];
const isActive = job => !!job && !TERMINAL.includes(job.phase);
const labels = {
  'app-staging':'Preparing application update',
  'app-restart':'Restarting application service',
  queued:'Preparing maintenance',
  staging:'Downloading, building and testing receiver dependencies',
  activating:'Activating candidate and verifying receiver health',
  'rolling-back':'Restoring previous runtime',
  done:'Update complete',
  failed:'Update failed',
  'rolled-back':'Candidate rejected; previous runtime restored',
};
const col = v => `var(--accent-${v})`;

// Render committed notes as plain text, never as remote HTML or executable Markdown.
function ReleaseChanges({release}){
  if(!release)return null;
  return <div style={{padding:'0.65rem 0',borderBottom:'1px solid var(--border-soft)'}}>
    <div style={{fontWeight:700,fontSize:'0.82rem'}}>NZ Build {release.build}</div>
    <ul style={{fontSize:'0.8rem',lineHeight:1.55,paddingLeft:'1.15rem',margin:'0.35rem 0 0'}}>
      {release.changes.map((line,i)=><li key={i} style={{marginBottom:'0.3rem',overflowWrap:'anywhere'}}>{line}</li>)}
    </ul>
    {release.truncated&&<div style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Additional details in the full changelog.</div>}
  </div>;
}
function Changelog({info}){
  const log=info?.changelog;
  if(!log)return null;
  const sha=info.remoteInfo?.sha||info.localCommits;
  const link=/^[a-f0-9]{40}$/.test(sha||'')?'https://github.com/danielhickling/NZPagerMonitor/blob/'+sha+'/docs/alnz/CHANGELOG_ALNZ.md':null;
  return <div className="pm-card" style={{padding:'1rem',marginBottom:'1rem'}}>
    <h3 style={{fontSize:'0.92rem',display:'flex',alignItems:'center',gap:'0.45rem',margin:'0 0 0.45rem'}}><List size={16}/> Changelog</h3>
    {log.status==='available'&&<div style={{fontSize:'0.8rem',color:'var(--text-2)'}}>Changes since NZ Build {info.nzBuild} · newest release first</div>}
    {log.status==='baseline_unknown'&&<p style={{fontSize:'0.8rem',color:col('amber')}}>Installed build is not listed in the candidate's changelog. Showing the latest release only; intervening changes may be missing.</p>}
    {log.status==='same_build'&&<p style={{fontSize:'0.8rem',color:'var(--text-2)'}}>The commit differs, but there are no newer numbered release notes.</p>}
    {log.status==='current'&&<p style={{fontSize:'0.8rem',color:col('green')}}>You have the latest numbered build.</p>}
    {log.status==='unavailable'&&<p style={{fontSize:'0.8rem',color:col('amber')}}>Candidate changelog unavailable. This does not prevent the normal update checks.</p>}
    {log.releases?.length>0&&<div style={{maxHeight:'340px',overflowY:'auto'}}>{log.releases.map(r=><ReleaseChanges key={r.build} release={r}/>)}</div>}
    {log.truncated&&<p style={{fontSize:'0.75rem',color:col('amber')}}>Preview limited; see the full changelog below.</p>}
    {log.installed&&<details open={log.status==='current'} style={{marginTop:'0.65rem',fontSize:'0.8rem'}}><summary style={{cursor:'pointer',fontWeight:600}}>Installed release notes · {log.installed.build}</summary><ReleaseChanges release={log.installed}/></details>}
    {link&&<p style={{fontSize:'0.76rem',marginBottom:0}}><a href={link} target="_blank" rel="noopener noreferrer">View full changelog on GitHub</a></p>}
  </div>;
}
export default function UpdatePanel() {
  const [info,setInfo]=useState(null), [loading,setLoading]=useState(true);
  const [state,setState]=useState(null), [connected,setConnected]=useState(false);
  const [error,setError]=useState(null), [submitting,setSubmitting]=useState(false);
  const [include,setInclude]=useState(true);
  const scrollRef=useRef(null);
  const initialSha=useRef(null), pendingRefresh=useRef(false), seenJob=useRef(null);
  const job=state?.job, busy=isActive(job), runtime=state?.runtime;
  const fetchInfo=async()=>{
    setLoading(true);
    try{setInfo(await adminFetchUpdateStatus(true));}
    catch(e){setError(e.message);}
    finally{setLoading(false);}
  };
  useEffect(()=>{fetchInfo();},[]);
  useEffect(()=>{
    let disposed=false,timer;
    const poll=async()=>{
      try{
        const next=await adminFetchUpdateJob();
        if(disposed)return;
        setState(next);setConnected(true);
        if(initialSha.current===null)initialSha.current=next.runningSha;
        else if(next.runningSha!==initialSha.current)pendingRefresh.current=true;
        const current=next.job;
        if(current&&!isActive(current)&&seenJob.current!==current.id){
          seenJob.current=current.id;
          if(pendingRefresh.current){window.location.reload();return;}
          fetchInfo();
        }
      }catch(_){if(!disposed)setConnected(false);}
      if(!disposed)timer=setTimeout(poll,2000);
    };
    poll();
    return()=>{disposed=true;clearTimeout(timer);};
  },[]);
  useEffect(()=>{if(scrollRef.current)scrollRef.current.scrollTop=scrollRef.current.scrollHeight;},[job?.updatedAt]);
  async function start(action){
    if(!connected||busy||submitting)return;
    const message=action==='application'
      ? 'Install the latest NZ Pager Monitor application'+(include&&deps?' and update receiver dependencies':'')+'? Reception may briefly pause.'
      : action==='dependencies'
        ? 'Refresh, build and test receiver dependencies privately? Reception continues during preparation, then local receivers briefly restart.'
        : 'Restore the previous receiver runtime? Local receiver pipelines will briefly restart.';
    if(!confirm(message))return;
    setSubmitting(true);setError(null);
    try{
      const response=await adminStartUpdateJob(action==='application'?{action,sha:info.remoteInfo.sha,withDependencies:include&&deps}:{action});
      setState(s=>({...s,job:response.job}));
    }catch(e){setError(e.message);}
    finally{setSubmitting(false);}
  }
  async function retryRestart(){
    if(!connected||busy||submitting||!info?.restartRetryAvailable)return;
    if(!confirm('Restart the staged NZ Pager Monitor application? Reception may briefly pause.'))return;
    setSubmitting(true);setError(null);
    try{const r=await adminRetryUpdateRestart();setState(s=>({...s,job:r.job}));}
    catch(e){setError(e.message);}finally{setSubmitting(false);}
  }
  const remote=info?.remoteInfo, env=info?.updateEnv;
  const appUpdate=!!(env?.supported&&info?.updateAvailable&&remote?.sha);
  const disabled=busy||submitting||!connected;
  const deps=!!(state?.dependencySupported&&info?.ready&&!info?.pendingRestart);
  return <div style={{maxWidth:'720px'}}>
    <h2 style={{fontSize:'1rem',fontWeight:700,color:'var(--text-1)',marginBottom:'1rem'}}>NZ Pager Monitor — System Update</h2>
    <p style={{fontSize:'0.78rem',color:'var(--text-2)'}}>Source: <a href="https://github.com/danielhickling/NZPagerMonitor" target="_blank" rel="noopener noreferrer">danielhickling/NZPagerMonitor</a> · main</p>
    <div className="pm-card" style={{padding:'1rem',marginBottom:'1rem'}}>
      {loading?<div style={{color:'var(--text-3)'}}>Checking versions…</div>:info&&<>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem'}}>
          <div><div style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Installed application</div>
            <div><GitCommit size={13}/> <code>{info.localHash||'—'}</code></div>
            <div style={{fontSize:'0.78rem'}}>{info.nzBuild?`NZ Build ${info.nzBuild}`:`v${info.version}`}</div>
          </div>
          <div><div style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Latest NZ commit</div><GitCommit size={13}/> <code>{remote?.sha?.slice(0,7)||'Unavailable'}</code>{info.changelog?.latestBuild&&<div style={{fontSize:'0.78rem'}}>NZ Build {info.changelog.latestBuild}</div>}</div>
        </div>
        <p style={{fontSize:'0.8rem',color:col(appUpdate?'amber':'green')}}>
          {appUpdate?<><RefreshCw size={13}/> Application update available</>:remote&&!info.pendingRestart&&info.localCommits===remote.sha?<><CheckCircle size={13}/> Application up to date</>:null}
        </p>
        {info.remoteError&&<p style={{fontSize:'0.78rem'}}>{info.remoteError}</p>}
        {!env?.supported&&<p style={{fontSize:'0.78rem',color:col('amber')}}>{env?.reason}</p>}
      </>}
      <label style={{display:'flex',alignItems:'center',gap:'0.5rem',fontSize:'0.8rem',margin:'0.6rem 0'}}>
        <input type="checkbox" checked={include&&deps} disabled={disabled||!deps} onChange={e=>setInclude(e.target.checked)}/>
        Include receiver dependency updates
      </label>
      {!state?.dependencySupported&&connected&&<p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Receiver dependency updates are available for enabled local SDR on native Debian-family arm64/amd64 installations.</p>}
      <div style={{display:'flex',flexWrap:'wrap',gap:'0.6rem',marginTop:'0.7rem'}}>
        {info?.restartRetryAvailable&&<button className="pm-btn pm-btn-primary" disabled={disabled||loading} onClick={retryRestart}><RefreshCw size={14}/> Retry staged restart</button>}
        <button className="pm-btn pm-btn-primary" disabled={disabled||loading||!appUpdate} onClick={()=>start('application')}><RefreshCw size={14}/> Update Now</button>
        <button className="pm-btn" disabled={disabled||loading||!deps||runtime?.pending} onClick={()=>start('dependencies')}>Update dependencies</button>
        <button className="pm-btn" disabled={disabled||loading||!deps||!runtime?.previous} onClick={()=>start('rollback')}>Restore previous runtime</button>
        <button className="pm-btn" disabled={loading||busy} onClick={fetchInfo}><RefreshCw size={12}/> Refresh</button>
      </div>
      <p style={{fontSize:'0.75rem',color:'var(--text-3)',marginBottom:0}}>Receiver updates use a private runtime; no operating system packages are installed. You may close this page during maintenance.</p>
    </div>
    <Changelog info={info}/>
    {error&&<p role="alert" style={{color:col('red')}}>{error}</p>}
    {!connected&&<p role="status" style={{fontSize:'0.8rem',color:col('amber')}}>Reconnecting to update service…</p>}
    {job&&<div className="pm-card" style={{marginBottom:'1rem',padding:'1rem'}}>
      <div role="status" style={{display:'flex',alignItems:'center',gap:'0.5rem',fontSize:'0.84rem',color:col(busy?'blue':job.phase==='done'?'green':'amber')}}>
        {busy?<Loader size={14} style={{animation:'spin 1s linear infinite'}}/>:job.phase==='done'?<CheckCircle size={14}/>:<AlertCircle size={14}/>}
        {labels[job.phase]||job.phase}
      </div>
      <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Started {new Date(job.createdAt).toLocaleString()} · {job.action==='application'?'Application':job.action==='rollback'?'Receiver rollback':'Receiver dependencies'}</p>
      <div ref={scrollRef} style={{background:'var(--bg-0)',border:'1px solid var(--border)',borderRadius:'0.5rem',padding:'0.65rem',maxHeight:'320px',overflowY:'auto',overflowWrap:'anywhere',fontFamily:'monospace',fontSize:'0.73rem',lineHeight:1.5}}>
        {job.logs.map((line,i)=><div key={i}>{line}</div>)}
      </div>
    </div>}
    <DependencyInventory key={job?.phase||'initial'}/>
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
  </div>;
}
