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
    <p style={{fontSize:'0.78rem',color:'var(--text-3)'}}>Read-only preflight for dependency maintenance. No packages are installed or updated. APT candidates use the existing local package cache, which may be out of date.</p>
    {error && <p role="alert" style={{color:'var(--accent-red)'}}>{error}</p>}
    {data && <>
      <p style={{fontSize:'0.75rem'}}>Checked {new Date(data.checkedAt).toLocaleString()} · Node {data.node} · {data.platform}/{data.arch}</p>
      <div style={{overflowX:'auto'}}>
        <table style={tableStyle}>
          <thead><tr><th>Active executable</th><th>Reported version</th><th>Package owner</th></tr></thead>
          <tbody>{data.binaries.map(b=><tr key={b.name} style={{borderTop:'1px solid var(--border-soft)'}}>
            <td style={{padding:'0.4rem 0.3rem'}}>{b.name}<br/><span style={{fontSize:'0.7rem',overflowWrap:'anywhere',color:'var(--text-3)'}}>{b.path||'Not found'}</span></td>
            <td>{b.version||'—'}{b.name==='multimon-ng' && b.flexNext!==null && <div>FLEX_NEXT: {b.flexNext?'available':'not advertised'}</div>}</td>
            <td>{b.owner||(b.path?'Unmanaged / unknown':'—')}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {data.aptCacheAvailable ? <div style={{overflowX:'auto',marginTop:'0.75rem'}}>
        <table style={tableStyle}>
          <thead><tr><th>Distribution package</th><th>Installed</th><th>Cached candidate</th></tr></thead>
          <tbody>{data.packages.map(p=><tr key={p.name} style={{borderTop:'1px solid var(--border-soft)'}}><td style={{padding:'0.4rem 0.3rem'}}>{p.name}</td><td>{p.installed||'—'}</td><td>{p.candidate||'—'}</td></tr>)}</tbody>
        </table>
      </div> : <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>Distribution package cache unavailable in this environment.</p>}
      <p style={{fontSize:'0.75rem',color:'var(--text-3)'}}>An unmanaged executable may override an installed distribution package. Its version is checked separately and it will require a separately validated maintenance path.</p>
    </>}
  </div>;
}
