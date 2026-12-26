import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { adminFetchDependencyInventory } from '../../utils/api.js';

export default function DependencyInventory() {
  const [data,setData]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState(null);
  const check=async()=>{
    setLoading(true);setError(null);
    try {setData(await adminFetchDependencyInventory());}
    catch(e) {setError(e.message);}
    finally {setLoading(false);}
  };
  const tableStyle={width:'100%',fontSize:'0.75rem',textAlign:'left',borderCollapse:'collapse'};
  return <div className="pm-card" style={{marginTop:'1rem'}}>
    <div className="pm-section-title" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'0.75rem',flexWrap:'wrap'}}>
      Dependency inventory
      <button className="pm-btn" onClick={check} disabled={loading}><RefreshCw size={12}/>{loading?'Checking…':'Check dependencies'}</button>
    </div>
    <p style={{fontSize:'0.78rem',color:'var(--text-3)'}}>View the executable used by the running service, its version and the cached APT candidates. The check does not change the host.</p>
    <div style={{border:'1px solid var(--border-soft)',borderRadius:'0.4rem',padding:'0.75rem',marginTop:'0.5rem',fontSize:'0.78rem'}}>
      <strong>Managed dependency updates</strong>
      <p>On native Debian arm64/amd64, use the SSH console to stage and test the latest stable decoder tag and SDR package candidates. Existing reception continues during staging; only PagerMonitor restarts on activation.</p>
      <div style={{display:'grid',gap:'0.35rem',overflowWrap:'anywhere'}}>
        <span>Preview (no changes): <code>bash tools/nz/update-dependencies.sh --check</code></span>
        <span>Refresh, test and activate: <code>bash tools/nz/update-dependencies.sh --apply</code></span>
        <span>Restore previous runtime: <code>bash tools/nz/update-dependencies.sh --rollback</code></span>
        <span>Application and dependencies together: <code>bash update.sh --with-dependencies</code></span>
      </div>
      <p style={{marginBottom:0,color:'var(--text-3)'}}>Run from the NZ Pager Monitor checkout. No host packages are installed or downgraded. <a href="https://github.com/danielhickling/NZPagerMonitor/blob/main/docs/alnz/UPGRADE_014.md" target="_blank" rel="noopener noreferrer">Setup and recovery guide</a></p>
    </div>
    {error && <p role="alert" style={{color:'var(--accent-red)'}}>{error}</p>}
    {data && <>
      {data.runtime && <div style={{fontSize:'0.78rem',marginTop:'0.7rem'}}>
        <strong>Running dependency stack: </strong>{data.runtime.mode==='managed' ? 'NZ managed' : 'System'}
        {data.runtime.manifest && <div>multimon-ng {data.runtime.manifest.decoderTag} · {data.runtime.manifest.decoderCommit.slice(0,12)}<br/>
          {Object.entries(data.runtime.manifest.packages).map(([p,v])=><div key={p}>{p}: {v}</div>)}
        </div>}
        {data.runtime.error && <p role="alert" style={{color:'var(--accent-red)'}}>{data.runtime.error}</p>}
        {(data.runtime.pending || data.runtime.selected!==data.runtime.id) && <p role="alert" style={{color:'var(--accent-amber)'}}>A dependency selection is awaiting restart/verification. Check the SSH maintenance session.</p>}
        {data.runtime.previous && <div>Previous runtime retained: {data.runtime.previous==='system'?'System':'Managed stack'}</div>}
      </div>}
      <p style={{fontSize:'0.75rem'}}>Checked {new Date(data.checkedAt).toLocaleString()} · Node {data.node} · {data.platform}/{data.arch}</p>
      <div style={{overflowX:'auto'}}>
        <table style={tableStyle}>
          <thead><tr><th>Active executable</th><th>Reported version</th><th>Package owner</th></tr></thead>
          <tbody>{data.binaries.map(b=><tr key={b.name} style={{borderTop:'1px solid var(--border-soft)'}}>
            <td style={{padding:'0.4rem 0.3rem'}}>{b.name}<br/><span style={{fontSize:'0.7rem',overflowWrap:'anywhere',color:'var(--text-3)'}}>{b.path||'Not found'}</span></td>
            <td>{b.version||'—'}{b.name==='multimon-ng' && b.flexNext!==null && <div>FLEX_NEXT: {b.flexNext?'available':'not advertised'}</div>}</td>
            <td>{b.managed?'NZ managed':b.owner||(b.path?'Unmanaged / unknown':'—')}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {data.aptCacheAvailable ? <div style={{overflowX:'auto',marginTop:'0.75rem'}}>
        <table style={tableStyle}>
          <thead><tr><th>Host distribution package</th><th>Installed</th><th>Cached candidate</th></tr></thead>
          <tbody>{data.packages.map(p=><tr key={p.name} style={{borderTop:'1px solid var(--border-soft)'}}><td style={{padding:'0.4rem 0.3rem'}}>{p.name}</td><td>{p.installed||'—'}</td><td>{p.candidate||'—'}</td></tr>)}</tbody>
        </table>
      </div> : <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Distribution package cache unavailable in this environment.</p>}
      <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>APT rows refer to host packages, not the private managed stack. An independently installed executable can override a host package; the maintenance check refuses unknown or downgraded SDR candidates.</p>
    </>}
  </div>;
}
