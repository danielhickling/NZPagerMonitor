import { useState, useRef } from 'react';
import { ClipboardList, Download, RefreshCw, Upload, Trash2, Save } from 'lucide-react';
import { useMpdsReference } from '../../context/MpdsReferenceContext.jsx';
import { splitDispatchCode, lookupDispatch } from '../../utils/mpdsDisplay.mjs';

const MAX_BYTES=512*1024;
const hint={fontSize:'.78rem',color:'var(--text-3)',lineHeight:1.6};
const template='code,protocol_label,level_label,determinant_label,suffix_label\r\n';
export default function MpdsReferenceConfig(){
  const {reference,index,loading,error,refresh,request}=useMpdsReference();
  const [version,setVersion]=useState('');
  const [source,setSource]=useState('');
  const [file,setFile]=useState(null);
  const fileInput=useRef(null);
  const [authorized,setAuthorized]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(null);
  const [code,setCode]=useState('');
  const [kind,setKind]=useState('private');
  const [community,setCommunity]=useState('');
  const [communityAuthorized,setCommunityAuthorized]=useState(false);
  const [communityVersion,setCommunityVersion]=useState('NZ Community Reference — RadioWiki revision 6930 (2026-06-03)');
  const [communitySource,setCommunitySource]=useState('https://www.radiowiki.org.nz/index.php?title=Ambulance_Chief_Complaint_Codes&oldid=6930');
  const [preview,setPreview]=useState(null);
  const parts=splitDispatchCode(code),{entry,componentOnly}=lookupDispatch(parts,reference,index);
  const count=reference?.entries?.length||0;
  function downloadTemplate(){
    const url=URL.createObjectURL(new Blob([template],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='NZ_MPDS_reference_template.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function mutate(method,path,body,success){
    setBusy(true);setNotice(null);
    try{
      await request(method,path,body);
      await refresh(true);
      setNotice({ok:true,text:success});return true;
    }catch(e){setNotice({ok:false,text:e.message});return false;}
    finally{setBusy(false);}
  }
  async function importFile(){
    if(!file||file.size>MAX_BYTES||!authorized)return;
    if(count&&!window.confirm('Replace the entire existing reference? Display will be disabled until you enable it again.'))return;
    setBusy(true);setNotice(null);
    try{
      const csv=await file.text();
      const result=await request('POST','/import',{csv,version,source,kind,authorized:true});
      await refresh(true);
      setNotice({ok:true,text:'Imported '+result.count+' entries. Review the reference before enabling display.'});
      setFile(null);if(fileInput.current)fileInput.current.value='';setAuthorized(false);
    }catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  async function previewCommunity(){
    setBusy(true);setNotice(null);setPreview(null);
    try{setPreview(await request('POST','/community-preview',{text:community}));}
    catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  async function importCommunity(){
    if(!preview?.count||!communityAuthorized)return;
    if(count&&!window.confirm('Replace the entire existing reference with the unverified community reference?'))return;
    const ok=await mutate('POST','/community-import',{text:community,version:communityVersion,source:communitySource,authorized:true},
      'Community reference imported. Review the lookup results, then enable display.');
    if(ok){setCommunity('');setPreview(null);setCommunityAuthorized(false);}
  }
  const blocked=busy||loading;
  return <div style={{maxWidth:'680px'}}>
    <h2 style={{display:'flex',alignItems:'center',gap:'.5rem',fontSize:'1rem'}}><ClipboardList size={16}/> Ambulance code reference</h2>
    <p style={hint}>Optional display-only interpretation for recognised New Zealand POCSAG ambulance message headers. MPDS and local RESP, RESPA, ECP and HCP codes. No clinical classifications are bundled. No AI prediction, dispatch priority calculation or external notification changes.</p>
    {notice&&<p role="status" style={{...hint,color:notice.ok?'var(--accent-green)':'var(--accent-red)'}}>{notice.text}</p>}
    {error&&<p role="alert" style={{...hint,color:'var(--accent-red)'}}>{error}</p>}
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">Reference status</div>
      {reference?<>
        <p style={{...hint,color:count?'var(--text-2)':'var(--accent-amber)'}}>{count?count.toLocaleString()+' exact codes imported':'No authorised reference imported. Only code components can be displayed.'}</p>
        {count>0&&<dl style={{display:'grid',gridTemplateColumns:'auto 1fr',gap:'.35rem .8rem',fontSize:'.8rem'}}>
          <dt>Type</dt><dd>{reference.kind==='community'?'NZ Community Reference (unverified)':'Private reference'}</dd>
          <dt>Suffix components</dt><dd>{reference.suffixes?.length||0}</dd>
          <dt>Version</dt><dd style={{overflowWrap:'anywhere'}}>{reference.version}</dd>
          <dt>Source</dt><dd style={{overflowWrap:'anywhere'}}>{reference.source}</dd>
          <dt>Imported</dt><dd>{new Date(reference.importedAt).toLocaleString()}</dd>
        </dl>}
        <p style={hint}>Reference labels are visible only to signed-in platform administrators. They are not added to public feeds, integrations or stored pager messages.</p>
        <p style={hint}>Code display is <strong>{reference.enabled?'enabled':'disabled'}</strong>.</p>
        <button className="pm-btn pm-btn-primary" disabled={blocked} onClick={()=>mutate('PUT','',{enabled:!reference.enabled},reference.enabled?'Code display disabled.':'Code display enabled.')}>
          <Save size={13}/> {reference.enabled?'Disable interpretation':'Enable interpretation'}
        </button>
      </>:<p style={hint}>{loading?'Loading reference…':'Reference unavailable.'}</p>}
      <button className="pm-btn" style={{marginLeft:'.5rem'}} disabled={blocked} onClick={()=>refresh(true)}><RefreshCw size={13}/> Refresh</button>
    </div>
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">Import authorised reference CSV</div>
      <p style={hint}>Supply your own permitted, versioned reference, using one exact complete determinant code per row. The template is empty; we do not supply or generate clinical code meanings. Import replaces the previous reference only after the entire file passes validation.</p>
      <button className="pm-btn" onClick={downloadTemplate}><Download size={13}/> Download CSV template</button>
      <div style={{marginTop:'.75rem'}}>
        <label className="pm-label" htmlFor="mpds-kind">Reference type</label>
        <select className="pm-input" id="mpds-kind" value={kind} onChange={e=>setKind(e.target.value)} disabled={blocked}>
          <option value="private">Private edition reference</option>
          <option value="community">Community reference (unverified)</option>
        </select>
        <label className="pm-label" htmlFor="mpds-version">Reference version / edition</label>
        <input className="pm-input" id="mpds-version" maxLength={120} value={version} onChange={e=>setVersion(e.target.value)} placeholder="Actual edition or revision" disabled={blocked}/>
        <label className="pm-label" htmlFor="mpds-source" style={{marginTop:'.65rem'}}>Source</label>
        <input className="pm-input" id="mpds-source" maxLength={240} value={source} onChange={e=>setSource(e.target.value)} placeholder="Authorised local reference source" disabled={blocked}/>
        <label className="pm-label" htmlFor="mpds-file" style={{marginTop:'.65rem'}}>CSV file (up to 5,000 entries / 512 KiB)</label>
        <input className="pm-input" id="mpds-file" ref={fileInput} type="file" accept=".csv,text/csv" disabled={blocked} onChange={e=>{
          const f=e.target.files?.[0]||null;
          if(f&&f.size>MAX_BYTES){setNotice({ok:false,text:'CSV is larger than 512 KiB.'});setFile(null);e.target.value='';}
          else setFile(f);
        }}/>
        <p style={{...hint,overflowWrap:'anywhere'}}>Columns: <code>{template.trim()}</code>. Use CSV UTF-8 and quote descriptions containing commas.</p>
        <label style={{display:'flex',alignItems:'flex-start',gap:'.5rem',fontSize:'.8rem',margin:'.75rem 0'}}>
          <input type="checkbox" checked={authorized} disabled={blocked} onChange={e=>setAuthorized(e.target.checked)}/>
          I have permission to store and display this reference privately on this installation.
        </label>
        <button className="pm-btn pm-btn-primary" disabled={blocked||!reference||!file||!version.trim()||!source.trim()||!authorized} onClick={importFile}><Upload size={13}/> Import reference</button>
      </div>
    </div>
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">NZ Community Reference — import wiki source</div>
      <p style={hint}>Optional, unofficial reference. Open <a href="https://www.radiowiki.org.nz/index.php?title=Ambulance_Chief_Complaint_Codes&oldid=6930" target="_blank" rel="noreferrer">RadioWiki revision 6930</a>, select View source and copy the source text (including headings and preformatted sections). Paste here only if permitted. Nothing is downloaded or bundled by NZ Pager Monitor. Do not label this source as MPDS v15.0.</p>
      <label className="pm-label" htmlFor="community-version">Revision</label>
      <input className="pm-input" id="community-version" value={communityVersion} maxLength={120} disabled={blocked} onChange={e=>setCommunityVersion(e.target.value)}/>
      <label className="pm-label" htmlFor="community-source">Source</label>
      <input className="pm-input" id="community-source" value={communitySource} maxLength={240} disabled={blocked} onChange={e=>setCommunitySource(e.target.value)}/>
      <label className="pm-label" htmlFor="community-text">Copied wiki source (not page HTML)</label>
      <textarea className="pm-input" id="community-text" rows={7} value={community} disabled={blocked} onChange={e=>{setCommunity(e.target.value);setPreview(null);setCommunityAuthorized(false);}} spellCheck={false}/>
      <button className="pm-btn" disabled={blocked||!community.trim()||new Blob([community]).size>MAX_BYTES} onClick={previewCommunity}>Preview import</button>
      {preview&&<div role="status" style={hint}>
        <p>{preview.count} accepted code entries · {preview.suffixCount} separately listed suffix components · {preview.excludedCount} exclusions (duplicate occurrences or unclear/unsupported rows).</p>
        {!!preview.excluded.length&&<details><summary>Review exclusions (up to 100)</summary><ul>{preview.excluded.map((e,i)=><li key={i}>Line {e.line}: {e.key||'—'} — {e.reason}</li>)}</ul></details>}
        <p>Community labels may be incomplete or incorrect. Even independently listed base and suffix descriptions do not establish validity of a full combined code.</p>
        <label style={{display:'flex',alignItems:'flex-start',gap:'.5rem',margin:'.6rem 0'}}>
          <input type="checkbox" checked={communityAuthorized} disabled={blocked} onChange={e=>setCommunityAuthorized(e.target.checked)}/> I have permission for private storage and display and understand this reference is unverified.
        </label>
        <button className="pm-btn pm-btn-primary" disabled={blocked||!preview.count||!communityAuthorized||!communitySource.trim()||!communityVersion.trim()} onClick={importCommunity}><Upload size={13}/> Import community reference</button>
      </div>}
    </div>
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">Code lookup</div>
      <p style={hint}>Private references require an exact code. Community references may show independently listed base and suffix descriptions, never as an exact full-code match.</p>
      <input className="pm-input" aria-label="Determinant code" placeholder="e.g. 17B04G or RESP4" maxLength={12} value={code} onChange={e=>setCode(e.target.value.toUpperCase())}/>
      {code.trim()&&<div role="status" style={{...hint,marginTop:'.6rem'}}>
        {parts?<><div><strong>{parts.code}</strong> · {parts.family==='MPDS'?'Protocol '+parts.protocol+' · Level '+parts.level+' · Determinant '+parts.determinant+(parts.suffix?' · Suffix '+parts.suffix:''):parts.family}</div>
          {reference?.kind==='community'&&entry&&<p style={{color:'var(--accent-amber)'}}>Community — unverified. {componentOnly?'Base and suffix listed independently; not an exact combined code.':'Exact listed code.'}</p>}
          {entry?<dl style={{display:'grid',gridTemplateColumns:'auto 1fr',gap:'.25rem .75rem',fontSize:'.8rem'}}>
            {Object.entries({protocol_label:'Protocol',level_label:'Level',determinant_label:'Determinant',suffix_label:'Suffix'}).map(([key,label])=>entry[key]?<div key={key} style={{display:'contents'}}><dt>{label}</dt><dd>{entry[key]}</dd></div>:null)}
          </dl>:<p>{count?'No exact reference entry.':'No authorised reference loaded.'} No meaning inferred.</p>}
        </>:<p>Not a supported ambulance-code format.</p>}
      </div>}
    </div>
    {count>0&&<div className="pm-card">
      <div className="pm-section-title">Remove local reference</div>
      <p style={hint}>Removes this reference and disables interpretation. Pager history, aliases and LINZ data are unaffected. Existing backups may still contain the imported reference.</p>
      <button className="pm-btn" disabled={blocked} onClick={()=>{if(window.confirm('Remove the imported MPDS reference and disable interpretation?'))void mutate('DELETE','',{confirm:true},'Reference removed.');}}><Trash2 size={13}/> Remove reference</button>
    </div>}
    <p style={hint}>Reference labels are for reviewing received dispatch text, not a patient diagnosis or instructions for medical response. The active reference version may differ from the version used when historical messages were transmitted.</p>
  </div>;
}
