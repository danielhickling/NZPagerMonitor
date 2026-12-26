import { useEffect, useState } from 'react';
import { Brain, RefreshCw, Save, Play } from 'lucide-react';

const endpoint='/admin/ai-geocode/nz-local';
const hint={fontSize:'0.78rem',color:'var(--text-3)',lineHeight:1.6};
const testMessages={
  test_passed:'Synthetic format repair passed. No real address was looked up or saved.',
  busy:'A local AI request is already running. Try again shortly.',
  resource_limit:'Skipped during maintenance or due to host load/memory limits.',
  rate_limit:'Rate limit or cooldown active. Wait a minute and retry.',
  rejected:'The model did not return an evidence-preserving address. No result accepted.',
  unavailable:'Local model unavailable, timed out, or failed. Check Ollama and the installed model.',
  disabled_or_ineligible:'This configuration or geocoding country is not eligible.'
};
export default function NzLocalAiConfig({api}){
  const [data,setData]=useState(null);
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(null);
  const [result,setResult]=useState(null);
  async function refresh(){
    setBusy(true);setNotice(null);
    try{const r=await api('GET',endpoint);setData(r);setDraft(r.config);}
    catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  useEffect(()=>{refresh();},[]);
  async function save(){
    setBusy(true);setNotice(null);setResult(null);
    try{
      const r=await api('PUT',endpoint,draft);
      setData(d=>({...d,config:r.config}));setDraft(r.config);
      setNotice({ok:true,text:'Local AI settings saved.'});
    }catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  async function runTest(){
    setBusy(true);setResult(null);setNotice(null);
    try{const r=await api('POST',endpoint+'/test');setResult(r);}
    catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  const installed=data?.status?.installed||[];
  const changed=data&&draft&&(draft.enabled!==data.config.enabled||draft.model!==data.config.model);
  return <div style={{maxWidth:'640px'}}>
    <h2 style={{fontSize:'1rem',display:'flex',gap:'.5rem',alignItems:'center'}}><Brain size={16}/> NZ local AI address assistance</h2>
    <p style={hint}>Existing New Zealand parsers and offline LINZ lookups always run first. Groq, OpenAI and HERE are not used for NZ forward geocoding. Only a limited address field goes to a locally installed model, never the complete pager message.</p>
    {notice&&<p role="status" style={{...hint,color:notice.ok?'var(--accent-green)':'var(--accent-red)'}}>{notice.text}</p>}
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">Local runtime</div>
      <p style={hint}>Ollama must run on this machine, with cloud features disabled. Endpoint: <code>127.0.0.1:11434</code>. No API key required.</p>
      <p role="status" style={{...hint,color:data?.status?.connected?'var(--accent-green)':'var(--accent-amber)'}}>{data?(data.status.connected?'Ollama reachable':'Ollama unavailable'):'Status not loaded'}{data?.status?.connected?' · '+(installed.length?installed.join(', '):'No supported local model installed'):''}</p>
      <p style={hint}><a href="https://github.com/danielhickling/NZPagerMonitor/blob/main/docs/alnz/UPGRADE_020.md" target="_blank" rel="noopener noreferrer">One-time Ollama setup guide</a> · Install the selected model before enabling. A normal NZ update does not install or upgrade Ollama.</p>
      <button className="pm-btn" disabled={busy} onClick={refresh}><RefreshCw size={12}/> {busy?'Working…':'Refresh status'}</button>
    </div>
    {draft&&<>
      <div className="pm-card" style={{marginBottom:'1rem'}}>
        <div className="pm-section-title">Address fallback</div>
        <label style={{display:'flex',gap:'.5rem',alignItems:'center',margin:'.6rem 0',fontSize:'.85rem'}}>
          <input type="checkbox" checked={draft.enabled} disabled={busy} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> Enable local AI assistance
        </label>
        <label className="pm-label" htmlFor="nz-local-ai-model">Model</label>
        <select id="nz-local-ai-model" className="pm-input" value={draft.model} disabled={busy} onChange={e=>setDraft({...draft,model:e.target.value})}>
          {data.models.map(m=><option key={m} value={m}>{m}{m==='qwen2.5:1.5b'?' — recommended':' — lighter'}{installed.includes(m)?' (installed)':''}</option>)}
        </select>
        <p style={hint}>AI may repair joined words and supported road suffixes. It cannot invent house numbers, names or localities. Only a unique LINZ address match is accepted and marked <strong>AI-assisted LINZ match — verify location</strong>. Existing mapped messages are never replaced by an AI result.</p>
        <button className="pm-btn pm-btn-primary" disabled={busy||!changed||(draft.enabled&&!installed.includes(draft.model))} onClick={save}><Save size={13}/> Save settings</button>
      </div>
      <div className="pm-card" style={{marginBottom:'1rem'}}>
        <div className="pm-section-title">Safe model test</div>
        <p style={hint}>Test the saved model with fictional text: <code>12 EXAMPLE RDTESTVILLE</code>. No database result or map marker is created. The test works with fallback disabled.</p>
        <button className="pm-btn" disabled={busy||changed||!installed.includes(data.config.model)} onClick={runTest}><Play size={13}/> Test local model</button>
        {result&&<p role="status" style={{...hint,color:result.status==='test_passed'?'var(--accent-green)':'var(--accent-amber)'}}>{testMessages[result.status]||'No result accepted.'}{result.status==='test_passed'&&<> Result: <code>{result.candidate}</code></>}</p>}
      </div>
      <div className="pm-card">
        <div className="pm-section-title">Local AI activity</div>
        <p style={hint}>Counts since service start (including synthetic tests). One request at a time, at most six per minute; eligible messages may be skipped under load. No queued historical processing.</p>
        <dl style={{display:'grid',gridTemplateColumns:'1fr auto',gap:'.35rem .8rem',fontSize:'.8rem'}}>
          {Object.entries({attempted:'Attempts',matched:'Unique LINZ matches',rejected:'Rejected or unmatched',unavailable:'Runtime errors',skippedBusy:'Skipped — busy',skippedResource:'Skipped — resources / maintenance',skippedRate:'Skipped — rate limit / cooldown'}).map(([key,label])=><div key={key} style={{display:'contents'}}><dt>{label}</dt><dd>{data.metrics?.counts?.[key]??'—'}</dd></div>)}
        </dl>
        {data.metrics?.cooldownUntil&&<p style={hint}>Cooldown until {new Date(data.metrics.cooldownUntil).toLocaleTimeString()}</p>}
        <p style={hint}>Reception, normal notifications and existing LINZ geocoding continue independently.</p>
      </div>
    </>}
  </div>;
}
