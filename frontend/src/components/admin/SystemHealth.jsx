import {useEffect,useRef,useState} from 'react';
import {Activity,RefreshCw,ShieldCheck,Bell,AlertTriangle} from 'lucide-react';
import {adminFetchSystemHealth,adminSaveSystemHealth,adminTestSystemHealth,adminCheckSystemIntegrity,adminFetchUpdateStatus} from '../../utils/api.js';

const CATEGORIES={receiver:'Local receiver failure',protocol:'Protocol silence',corruption:'Suspected decoder corruption',restarts:'Repeated automatic receiver respawns',
  temperature:'High CPU temperature',disk:'Low free disk space',power:'Pi undervoltage / throttling',integrity:'SQLite integrity error',update:'Failed or rolled-back update'};
const THRESHOLDS={receiverMinutes:['Receiver grace (minutes)',1,60],corruptionPercent:['Suspected corruption (%)',5,100],minimumDecodes:['Minimum decoder records (15 min)',10,10000],
  restartCount:['Automatic respawns (15 min)',2,100],temperatureC:['CPU temperature (°C)',50,100],diskFreePercent:['Free disk space (%)',1,50]};
const num=v=>Number.isFinite(v)?v.toLocaleString():'—';
const pct=v=>Number.isFinite(v)?v.toFixed(1)+'%':'—';
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString():'—';
const size=v=>Number.isFinite(v)?(v/1e9).toFixed(1)+' GB':'—';
const uptime=v=>Number.isFinite(v)?Math.floor(v/86400)+'d '+Math.floor(v%86400/3600)+'h '+Math.floor(v%3600/60)+'m':'—';
const small={fontSize:'0.78rem',lineHeight:1.5,color:'var(--text-3)'};
const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,260px),1fr))',gap:'0.85rem'};
const rowStyle={display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'0.7rem',padding:'0.38rem 0',borderBottom:'1px solid var(--border-soft)',fontSize:'0.8rem'};
const cell={textAlign:'left',padding:'0.55rem 0.45rem',borderBottom:'1px solid var(--border-soft)',verticalAlign:'middle'};
const colors={ok:'var(--accent-green)',bad:'var(--accent-red)',warning:'var(--accent-amber)',neutral:'var(--text-3)'};
function Value({label,value,kind='neutral'}){return <div style={rowStyle}><span style={{color:'var(--text-2)'}}>{label}</span><span style={{color:kind==='neutral'?'var(--text-1)':colors[kind],textAlign:'right',overflowWrap:'anywhere'}}>{value??'—'}</span></div>;}
function Card({title,children}){return <section className="pm-card" style={{minWidth:0}}><div className="pm-section-title">{title}</div>{children}</section>;}
function Table({headers,children}){return <div style={{overflowX:'auto'}}><table style={{borderCollapse:'collapse',width:'100%',fontSize:'0.8rem'}}><thead><tr>{headers.map(h=><th style={cell} key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;}
function Td({children,kind='neutral'}){return <td style={{...cell,color:kind==='neutral'?'var(--text-1)':colors[kind],overflowWrap:'anywhere'}}>{children}</td>;}
function Disk({label,disk}){return <><Value label={label} value={disk?.total>0?pct(100*disk.avail/disk.total)+' free':'Unavailable'}/><Value label="Available / total" value={disk?size(disk.avail)+' / '+size(disk.total):'—'}/></>;}
function Quality({data}){
  const rows=data?.quality||[],d=data?.decoder,t=d?.totals;
  return <Card title="Decoder quality">
    <div style={grid}>
      <div><Value label="Accepted (24h buckets)" value={num(t?.decoded)}/><Value label="Suspected corrupt" value={num(t?.suspected_corrupt)}/>
      <Value label="Empty / tone" value={num(t?.empty)}/><Value label="Deduplicated" value={num(t?.deduped)}/></div>
      <div><Value label="Stored" value={num(t?.stored)}/><Value label="Pipeline failure events" value={num(t?.failures)}/>
      <Value label="Watchdog events" value={num(t?.watchdogs)}/><Value label="Last diagnostic flush" value={date(d?.lastFlush)}/></div>
    </div>
    {d?.persistenceError&&<p style={{...small,color:colors.warning}}>{d.persistenceError}</p>}
    <p style={small}>Recent parser output by receiver, approximate rolling 15-minute window. Suspected corruption is a text heuristic, not measured BER or signal strength.</p>
    {rows.length?<Table headers={['Source / frequency','Protocol','Accepted','Suspected corrupt','Rate']}>{rows.slice(0,256).map((r,i)=><tr key={r.source_id+'|'+r.frequency+'|'+r.protocol+'|'+i}><Td>{r.source_id} · {r.frequency||'—'}</Td><Td>{r.protocol}</Td><Td>{num(r.decoded)}</Td><Td>{num(r.corrupt)}</Td><Td>{pct(r.percent)}</Td></tr>)}</Table>:<p style={small}>Awaiting new decoder samples.</p>}
  </Card>;
}
function Receivers({sample}){
  const rx=sample?.local||[],remote=sample?.remote||[],protocols=sample?.protocols?.rows||[];
  const status={disabled:'Disabled',paused:'Paused',waiting:'Awaiting decode',waiting_pipeline:'Pipeline not ready',healthy:'Receiving',overdue:'Overdue'};
  return <Card title="Receivers and protocol supervision">
    {sample?.maintenance&&<p style={{...small,color:colors.warning}}>Web maintenance is active; health alert transitions are paused.</p>}
    {sample?.expectedRunning===false&&<p style={small}>Local reception is disabled or intentionally stopped.</p>}
    {!rx.length&&!remote.length&&<p style={small}>No configured receivers reported.</p>}
    {rx.length>0&&<Table headers={['Local receiver','Tuning','Pipeline','Auto respawns (15 min / since start)','Last message']}>
      {rx.map((r,i)=>{const n=sample.metrics?.restarts?.find(x=>x.source_id===r.source_id);return <tr key={r.source_id+i}>
        <Td>{r.label||r.source_id}</Td><Td>{r.frequency||'—'}{r.gain!=null&&<div style={small}>{r.gain} dB · {r.ppm??'—'} ppm</div>}</Td>
        <Td kind={r.running?'ok':sample.expectedRunning?'warning':'neutral'}>{r.running?'Running':!sample.expectedRunning?'Stopped':r.failed?'Error':'Not ready'}</Td>
        <Td>{num(n?.recent??0)} / {num(n?.total??0)}</Td><Td>{date(r.lastMessage)}</Td>
      </tr>;})}
    </Table>}
    {protocols.length>0&&<div style={{marginTop:'0.9rem'}}><Table headers={['Receiver','Protocol','Status','Last accepted output']}>{protocols.map(r=><tr key={r.key}>
      <Td>{r.label} · {r.frequency}</Td><Td>{r.protocol}</Td><Td kind={r.status==='overdue'?'bad':r.status==='healthy'?'ok':r.enabled?'warning':'neutral'}>{status[r.status]||'Unknown'}</Td><Td>{date(r.lastAt)}</Td>
    </tr>)}</Table></div>}
    {sample?.protocols?.persistenceError&&<p style={{...small,color:colors.warning}}>{sample.protocols.persistenceError}</p>}
    {remote.length>0&&<div style={{marginTop:'0.9rem'}}><div style={small}>Remote client status (read-only; local health alerts do not restart or supervise remote clients)</div>
      <Table headers={['Client','Frequency','Connection','Last message']}>{remote.map(r=><tr key={r.source_id}><Td>{r.label}</Td><Td>{r.frequency||'—'}</Td>
      <Td kind={r.online&&r.running!==false?'ok':'warning'}>{r.online?r.running===false?'Online · stopped':'Online':'Offline'}</Td><Td>{date(r.lastMessage)}</Td></tr>)}</Table></div>}
  </Card>;
}
export default function SystemHealth(){
  const [data,setData]=useState(null),[draft,setDraft]=useState(null),[error,setError]=useState(''),[feedback,setFeedback]=useState(''),
    [busy,setBusy]=useState(false),[appCheck,setAppCheck]=useState(null),[checking,setChecking]=useState(false);
  const pending=useRef(false),revision=useRef(0),mounted=useRef(true);
  async function reload(){
    if(pending.current)return;const v=revision.current;
    try{const result=await adminFetchSystemHealth();if(mounted.current&&v===revision.current&&!pending.current){setData(result);setError('');}}
    catch(e){if(mounted.current&&v===revision.current&&!pending.current)setError(e.message);}
  }
  useEffect(()=>{mounted.current=true;reload();const timer=setInterval(reload,10000);return()=>{mounted.current=false;clearInterval(timer);};},[]);
  async function act(fn,success,{clear=false,replace=false}={}){
    if(pending.current)return;pending.current=true;revision.current++;setBusy(true);setError('');setFeedback('');
    try{const r=await fn();if(mounted.current){if(replace)setData(r);if(clear)setDraft(null);setFeedback(typeof success==='function'?success(r):success);}}
    catch(e){if(mounted.current)setError(e.message);}
    finally{pending.current=false;if(mounted.current){setBusy(false);if(!replace)void reload();}}
  }
  const c=draft||data?.config,d=data?.destinations,sample=data?.sample,h=sample?.host,g=sample?.metrics?.geocoding,integrity=data?.integrity,inv=data?.inventory;
  const sameOwner=!!c?.owner&&c.owner.userId===d?.owner?.userId&&c.owner.orgId===d?.owner?.orgId;
  const change=patch=>setDraft({...c,...patch});
  const channel=(k,v)=>change({channels:{...c.channels,[k]:v}});
  const threshold=(k,v)=>change({thresholds:{...c.thresholds,[k]:v}});
  const invalid=c&&Object.entries(THRESHOLDS).some(([k,[,min,max]])=>String(c.thresholds[k]).trim()===''||!Number.isInteger(Number(c.thresholds[k]))||Number(c.thresholds[k])<min||Number(c.thresholds[k])>max);
  const hasDestination=c&&Object.values(c.channels).some(Boolean);
  const save=()=>{
    const adopt=!!c.owner&&!sameOwner;
    if(adopt&&!window.confirm('Reassign system alerts to your account and organisation? Existing destinations will be replaced.'))return;
    const thresholds=Object.fromEntries(Object.entries(c.thresholds).map(([k,v])=>[k,Number(v)]));
    act(()=>adminSaveSystemHealth({...c,thresholds,adopt}),'System health settings saved.',{clear:true,replace:true});
  };
  const checkUpdate=async()=>{setChecking(true);try{const r=await adminFetchUpdateStatus();setAppCheck(r);}catch(e){setAppCheck({remoteError:e.message});}finally{setChecking(false);}};
  const paused=sample?.maintenance===true,active=data?.active||[],stale=sample&&Date.now()-Date.parse(sample.sampledAt)>120000;
  return <div style={{display:'grid',gap:'0.85rem'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'0.5rem',flexWrap:'wrap'}}>
      <div><h2 style={{display:'flex',alignItems:'center',gap:'0.4rem',fontSize:'1rem',margin:0}}><Activity size={17}/> System Health</h2><div style={small}>Last sampled {date(sample?.sampledAt)} · background checks every minute</div></div>
      <button className="pm-btn" disabled={busy} onClick={reload}><RefreshCw size={13}/> Refresh</button>
    </div>
    {error&&<div role="alert" style={{color:colors.bad,fontSize:'0.83rem'}}>{error}</div>}
    {feedback&&<div role="status" style={{color:'var(--text-1)',fontSize:'0.83rem'}}>{feedback}</div>}
    {(data?.error||data?.persistenceError||stale)&&<p role="alert" style={{...small,color:colors.warning}}>{data?.error||data?.persistenceError||'Measurements are stale. Check service status.'}</p>}
    {!data&&!error&&<p style={small}>Loading system health…</p>}
    {data&&<Card title="Current conditions">
      <div style={{display:'flex',gap:'0.5rem',alignItems:'center',color:paused||stale||!sample||data?.error||data?.persistenceError?colors.warning:active.length?colors.bad:colors.ok,fontWeight:600,fontSize:'0.9rem'}}>
        {active.length?<AlertTriangle size={16}/>:<ShieldCheck size={16}/>}
        {paused?'Maintenance in progress':stale?'Measurements stale':data?.error||data?.persistenceError?'Health monitoring degraded':active.length?active.length+' recorded open condition(s)':!sample?'Awaiting first sample':'No open monitored conditions'}
      </div>
      <p style={small}>Unknown or unavailable measurements do not prove recovery. An open condition may remain recorded during maintenance, lack of traffic, or unavailable samples.</p>
      {active.length>0&&<Table headers={['Condition','Details at onset','Opened']}>{active.map(a=><tr key={a.key}><Td kind="bad">{a.label}</Td><Td>{a.detail}</Td><Td>{date(a.at)}</Td></tr>)}</Table>}
    </Card>}
    {sample&&<>
      <div style={grid}>
        <Card title="Application">
          <Value label="NZ build" value={sample.app?.nzBuild}/><Value label="Version" value={sample.app?.version}/>
          <Value label="Git revision" value={sample.app?.gitHash?.slice(0,12)}/><Value label="Node.js" value={sample.app?.node}/>
          <Value label="Application uptime" value={uptime(sample.app?.uptime)}/><Value label="Host uptime" value={uptime(h?.uptime)}/>
          <Value label="Latest update" value={sample.update?.phase||'No recorded job'} kind={['failed','rolled-back','unavailable'].includes(sample.update?.phase)?'warning':'neutral'}/>
          <Value label="Update time" value={date(sample.update?.updatedAt)}/>
          <button className="pm-btn" disabled={checking||paused} onClick={checkUpdate}>{checking?'Checking…':'Check application update'}</button>
          {appCheck&&<p style={small}>{appCheck.remoteError||(!appCheck.updateEnv?.supported?appCheck.updateEnv?.reason:appCheck.updateAvailable?'Application update available in System → Update':'Application is current')}</p>}
        </Card>
        <Card title="Host resources">
          <Value label="CPU utilisation" value={pct(h?.cpuPercent)}/><Value label="CPU temperature" value={Number.isFinite(h?.temperatureC)?h.temperatureC.toFixed(1)+' °C':'Unavailable'} kind={h?.temperatureC>=c?.thresholds.temperatureC?'warning':'neutral'}/>
          <Value label="Load (1 / 5 / 15 min)" value={h?.load?.map(n=>n.toFixed(2)).join(' / ')}/>
          <Value label="RAM used / total" value={h?size(h.memoryTotal-h.memoryFree)+' / '+size(h.memoryTotal):'—'}/>
          <Value label="Undervoltage" value={h?.power?h.power.undervoltage?'Detected now':h.power.undervoltageSinceBoot?'Earlier since boot':'Not detected':'Unavailable'} kind={h?.power?.undervoltage?'bad':'neutral'}/>
          <Value label="Throttling" value={h?.power?h.power.throttling?'Detected now':h.power.throttlingSinceBoot?'Earlier since boot':'Not detected':'Unavailable'} kind={h?.power?.throttling?'warning':'neutral'}/>
        </Card>
        <Card title="Storage and SQLite">
          <Disk label="Root filesystem" disk={h?.disk}/>
          {!h?.databaseDisk?.sameAsRoot&&<Disk label="Database filesystem" disk={h?.databaseDisk}/>}
          {h?.databaseDisk?.sameAsRoot&&<p style={small}>Database on root filesystem.</p>}
          <Value label="Last read-only quick check" value={date(integrity?.checkedAt)}/>
          {['live','archive'].map(name=>{const r=integrity?.checks?.find(x=>x.database===name);return <Value key={name} label={name==='live'?'Live database':'Archive database'} value={r?.status?.replaceAll('_',' ')||'Not checked'} kind={r?.status==='ok'?'ok':r?.status==='corrupt'?'bad':'warning'}/>;})}
          <button className="pm-btn" disabled={busy||paused||data.integrityRunning} onClick={()=>act(adminCheckSystemIntegrity,'Read-only integrity check started.')}>{data.integrityRunning?'Checking…':'Run quick check'}</button>
          <p style={small}>Daily SQLite quick check, not a full FTS consistency check or repair.</p>
        </Card>
        <Card title="Geocoding">
          <Value label="Resolved lookups" value={num(g?.resolved)}/><Value label="Approximate references" value={num(g?.approximate)}/>
          <Value label="Unresolved lookups" value={num(g?.unresolved)}/><Value label="Lookup exceptions" value={num(g?.errors)}/>
          <p style={small}>Since service start. Includes manual and repeated lookups; excludes coordinates found directly in message text. Unresolved may mean no location was available.</p>
        </Card>
      </div>
      <Receivers sample={sample}/>
      <Quality data={sample}/>
    </>}
    {data&&<Card title="Receiver dependencies">
      <Value label="Active runtime" value={inv?.runtime?.id||'Awaiting inventory'}/><Value label="Inventory checked" value={date(inv?.checkedAt)}/>
      {inv?.binaries?.length>0&&<Table headers={['Executable','Version','Source']}>{inv.binaries.map(b=><tr key={b.name}><Td>{b.name}</Td><Td>{b.version||(b.available?'Not reported':'Unavailable')}{b.flexNext===true?' · FLEX_NEXT':''}</Td><Td>{b.managed?'Managed runtime':'System'}</Td></tr>)}</Table>}
      {inv?.packages?.length>0&&<div style={{marginTop:'0.7rem'}}><Table headers={['APT package','Installed','Cached candidate']}>{inv.packages.map(p=><tr key={p.name}><Td>{p.name}</Td><Td>{p.installed||'—'}</Td><Td kind={p.installed&&p.candidate&&p.installed!==p.candidate?'warning':'neutral'}>{p.candidate||'—'}</Td></tr>)}</Table></div>}
      <p style={small}>Cached distribution candidates are not a live upstream version check. Use System → Update for authenticated candidate refresh and application.</p>
    </Card>}
    {data&&!d&&<Card title="System notification settings"><p style={small}>Notification destinations unavailable. An active platform administrator account with an organisation is required to configure delivery.</p></Card>}
    {c&&d&&<Card title="System notification settings">
      <p style={small}>External alerts contain aggregate health conditions only. Pager-message settings and CAPCODE filters are unchanged. Destinations belong to the saving platform administrator and their organisation.</p>
      {c.owner&&!sameOwner&&<p role="alert" style={{...small,color:colors.warning}}>Saved destinations belong to another platform administrator. Saving requires confirmation to adopt your own account's destinations.</p>}
      <fieldset disabled={busy||paused||!!data.persistenceError} style={{border:0,padding:0,margin:0,minWidth:0}}>
        <label style={{display:'flex',alignItems:'center',gap:'0.45rem',fontWeight:600,fontSize:'0.88rem'}}><input type="checkbox" checked={c.enabled} onChange={e=>change({enabled:e.target.checked})}/> Enable external system health alerts</label>
        <label style={{display:'flex',alignItems:'center',gap:'0.45rem',marginTop:'0.6rem',fontSize:'0.8rem'}}><input type="checkbox" checked={c.recoveries} onChange={e=>change({recoveries:e.target.checked})}/> Send restoration notices for conditions with a previous alert attempt</label>
        <div style={{...grid,marginTop:'1rem'}}>
          <div><div style={{fontWeight:600,fontSize:'0.85rem',marginBottom:'0.45rem'}}>Event categories</div>{Object.entries(CATEGORIES).map(([k,label])=><label key={k} style={{display:'flex',alignItems:'center',gap:'0.4rem',fontSize:'0.8rem',padding:'0.23rem 0'}}><input type="checkbox" checked={c.categories.includes(k)} onChange={e=>change({categories:e.target.checked?[...c.categories,k]:c.categories.filter(x=>x!==k)})}/>{label}</label>)}</div>
          <div><div style={{fontWeight:600,fontSize:'0.85rem',marginBottom:'0.45rem'}}>Destinations for {d.username}</div>
            {[['email','Account email (SMTP)',d.emailReady],['discord','Organisation Discord service',d.discordReady],['push','Your registered browser / Android devices ('+d.pushDevices+')',d.pushDevices>0]].map(([k,label,ready])=><label key={k} style={{display:'flex',alignItems:'center',gap:'0.4rem',fontSize:'0.8rem',padding:'0.4rem 0'}}><input type="checkbox" checked={c.channels[k]} disabled={!ready&&!c.channels[k]} onChange={e=>channel(k,e.target.checked)}/>{label}{!ready?' — unavailable':''}</label>)}
            <label style={{display:'grid',gap:'0.35rem',fontSize:'0.8rem',marginTop:'0.45rem'}}>Existing organisation webhook
              <select className="pm-input" value={c.channels.webhookId??''} onChange={e=>channel('webhookId',e.target.value?Number(e.target.value):null)}>
                <option value="">None</option>
                {c.channels.webhookId&&!d.webhooks.some(h=>h.id===c.channels.webhookId)&&<option value={c.channels.webhookId}>Saved webhook unavailable</option>}
                {d.webhooks.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div style={{fontWeight:600,fontSize:'0.85rem',margin:'1rem 0 0.45rem'}}>Health thresholds</div>
        <div style={grid}>{Object.entries(THRESHOLDS).map(([k,[label,min,max]])=><label key={k} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'0.5rem',fontSize:'0.8rem'}}>{label}<input className="pm-input" style={{width:'5rem'}} aria-label={label} type="number" min={min} max={max} step="1" value={c.thresholds[k]} onChange={e=>threshold(k,e.target.value)}/></label>)}</div>
        <div style={{display:'flex',gap:'0.5rem',flexWrap:'wrap',marginTop:'1rem'}}>
          <button className="pm-btn pm-btn-primary" disabled={invalid||(c.enabled&&(!hasDestination||!c.categories.length))} onClick={save}>Save settings / approve destinations</button>
          <button className="pm-btn" disabled={!draft} onClick={()=>setDraft(null)}>Discard edits</button>
          <button className="pm-btn" disabled={!!draft||!sameOwner||!hasDestination||data.delivering} onClick={()=>act(adminTestSystemHealth,r=>'Test result: '+r.result)}><Bell size={13}/> Send test notification</button>
        </div>
        {invalid&&<p style={{...small,color:colors.bad}}>Enter whole numbers within the displayed threshold limits.</p>}
      </fieldset>
      <p style={small}>Notifications are transition-based, batched at most once per minute and limited to 12 automatic batches per hour. No retries or replay after enabling alerts. Changing settings starts a new notification revision. Destination changes require reapproval. Test sends to the saved destinations even when automatic alerts are off.</p>
    </Card>}
    {data&&<Card title="Health event history">
      {!data.history?.length?<p style={small}>No recorded health transitions yet.</p>:<Table headers={['Time','Condition','Event','Details','Delivery result']}>{data.history.map((r,i)=><tr key={r.key+r.type+r.at+i}><Td>{date(r.at)}</Td><Td>{r.label}</Td>
        <Td kind={r.type==='alert'?'bad':r.type==='restored'?'ok':'neutral'}>{r.type}</Td><Td>{r.detail}</Td><Td>{r.delivery}</Td></tr>)}</Table>}
      <p style={small}>Up to 200 events over 30 days. Accepted means the configured service accepted the notification; delivery to a person is not guaranteed.</p>
    </Card>}
  </div>;
}
