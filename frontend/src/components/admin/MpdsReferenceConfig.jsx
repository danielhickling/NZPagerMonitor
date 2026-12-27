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
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(null);
  const [code,setCode]=useState('');
  const [kind,setKind]=useState('community');
  const [excluded,setExcluded]=useState([]);
  const parts=splitDispatchCode(code),{entry,componentOnly,missingSuffix}=lookupDispatch(parts,reference,index);
  const count=reference?.entries?.length||0;
  function downloadTemplate(){
    const url=URL.createObjectURL(new Blob([template],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='NZ_MPDS_reference_template.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function mutate(method,path,body,success){
    setBusy(true);setNotice(null);
    try{
      const result=await request(method,path,body);
      if(!result?.ok)throw Error('The server did not confirm the change.');
      const current=await refresh(true);
      setNotice({ok:!!current,text:current?success:success+' Status could not be refreshed; click Refresh.'});
      return true;
    }catch(e){setNotice({ok:false,text:e.message});return false;}
    finally{setBusy(false);}
  }
  const privateMetadataMissing=kind==='private'&&(!version.trim()||!source.trim());
  const privateWrongFile=kind==='private'&&file&&!/\.csv$/i.test(file.name);
  async function importFile(){
    if(!file||file.size>MAX_BYTES||privateMetadataMissing||privateWrongFile)return;
    setBusy(true);setNotice(null);setExcluded([]);
    try{
      const result=await request('POST','/file',{
        filename:file.name,content:await file.text(),version,source,kind,authorized:true
      });
      if(result?.ok!==true||result.enabled!==true||!Number.isInteger(result.count)||result.count<1)throw Error('The server did not confirm the import. Check Reference status before retrying.');
      const current=await refresh(true);
      const verified=current?.revision===result.revision&&current.enabled===true;
      const countText='Imported '+result.count.toLocaleString()+' codes'+(result.suffixCount?' and '+result.suffixCount+' suffix components':'')+'.';
      setNotice({ok:verified,text:countText+(verified?' Interpretation enabled.':' Could not confirm refreshed status; click Refresh.')+(result.excludedCount?' '+result.excludedCount+' unclear or duplicate row occurrences excluded.':'')});
      setExcluded(Array.isArray(result.excluded)?result.excluded:[]);
      setFile(null);if(fileInput.current)fileInput.current.value='';
    }catch(e){setNotice({ok:false,text:e.message});}
    finally{setBusy(false);}
  }
  const blocked=busy||loading;
  return <div style={{maxWidth:'680px'}}>
    <h2 style={{display:'flex',alignItems:'center',gap:'.5rem',fontSize:'1rem'}}><ClipboardList size={16}/> Ambulance code reference</h2>
    <p style={hint}>Optional display-only interpretation for recognised New Zealand POCSAG ambulance message headers. MPDS and local RESP, RESPA, ECP and HCP codes. No clinical classifications are bundled. No AI prediction, dispatch priority calculation or external notification changes.</p>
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
      <div className="pm-section-title">Import reference</div>
      <label className="pm-label" htmlFor="mpds-file">Choose CSV or community TXT file</label>
      <input className="pm-input" id="mpds-file" ref={fileInput} type="file" accept=".csv,.txt,text/csv,text/plain" disabled={blocked} onChange={e=>{
        const f=e.target.files?.[0]||null;
        setNotice(null);setExcluded([]);
        if(f&&(!/\.(csv|txt)$/i.test(f.name)||f.size>MAX_BYTES||!f.size)){
          setNotice({ok:false,text:'Choose a non-empty CSV or community TXT file no larger than 512 KiB.'});setFile(null);e.target.value='';
        }else setFile(f);
      }}/>
      <p style={hint}>Import confirms you have permission for private storage and display, replaces the existing reference and enables interpretation. By default, imported labels are community-supplied and unverified.</p>
      <button className="pm-btn pm-btn-primary" disabled={blocked||!reference||!file||privateMetadataMissing||!!privateWrongFile} onClick={importFile}><Upload size={13}/> {busy?'Working…':'Import reference'}</button>
      {privateMetadataMissing&&<p style={hint}>For a private edition reference, enter its edition and source below, or select Community reference.</p>}
      {privateWrongFile&&<p style={hint}>Private edition references require CSV. Select Community reference to import TXT.</p>}
      {!reference&&!loading&&<p style={hint}>Reference unavailable. Refresh the status before importing.</p>}
      {notice&&<p role={notice.ok?'status':'alert'} style={{...hint,color:notice.ok?'var(--accent-green)':'var(--accent-red)'}}>{notice.text}</p>}
      {!!excluded.length&&<details style={hint}><summary>Excluded rows (up to 100)</summary><ul>{excluded.map((e,i)=><li key={i}>Line {e.line}: {e.key||'—'} — {e.reason}</li>)}</ul></details>}
      <details style={{marginTop:'.9rem'}}>
        <summary style={hint}>Reference details (optional)</summary>
        <label className="pm-label" htmlFor="mpds-kind">Reference type</label>
        <select className="pm-input" id="mpds-kind" value={kind} onChange={e=>setKind(e.target.value)} disabled={blocked}>
          <option value="community">Community reference (unverified)</option>
          <option value="private">Private edition reference</option>
        </select>
        <label className="pm-label" htmlFor="mpds-version">Reference version / edition{kind==='private'?' (required)':''}</label>
        <input className="pm-input" id="mpds-version" maxLength={120} value={version} onChange={e=>setVersion(e.target.value)} placeholder="Actual edition or revision" disabled={blocked}/>
        <label className="pm-label" htmlFor="mpds-source">Source{kind==='private'?' (required)':''}</label>
        <input className="pm-input" id="mpds-source" maxLength={240} value={source} onChange={e=>setSource(e.target.value)} placeholder="Actual reference source" disabled={blocked}/>
        <p style={hint}>UTF-8 CSV: up to 5,000 entries / 512 KiB. Quote descriptions containing commas. Community TXT must contain the supported wiki source headings and preformatted blocks; it can include independent suffix descriptions.</p>
        <button className="pm-btn" onClick={downloadTemplate}><Download size={13}/> Download CSV template</button>
      </details>
    </div>
    <div className="pm-card" style={{marginBottom:'1rem'}}>
      <div className="pm-section-title">Code lookup</div>
      <p style={hint}>Private references require an exact code. Community references may show independently listed base and suffix descriptions, never as an exact full-code match.</p>
      <input className="pm-input" aria-label="Determinant code" placeholder="e.g. 17B04G or RESP4" maxLength={12} value={code} onChange={e=>setCode(e.target.value.toUpperCase())}/>
      {code.trim()&&<div role="status" style={{...hint,marginTop:'.6rem'}}>
        {parts?<><div><strong>{parts.code}</strong> · {parts.family==='MPDS'?'Protocol '+parts.protocol+' · Level '+parts.level+' · Determinant '+parts.determinant+(parts.suffix?' · Suffix '+parts.suffix:''):parts.family}</div>
          {reference?.kind==='community'&&entry&&<p style={{color:'var(--accent-amber)'}}>Community — unverified. {missingSuffix?'Base code only; suffix unknown.':componentOnly?'Base and suffix listed independently; not an exact combined code.':'Exact listed code.'}</p>}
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
