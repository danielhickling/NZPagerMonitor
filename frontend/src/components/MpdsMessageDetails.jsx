const hint={fontSize:'.7rem',color:'var(--text-3)'};
const titleFor=d=>d.family==='MPDS'?'MPDS '+d.rawCode:d.rawCode;
export function MpdsSummary({detail}){
  if(!detail)return null;
  const labels=[detail.entry?.protocol_label,
    detail.family==='MPDS'&&detail.entry?.level_label?'Level '+detail.level+' ('+detail.entry.level_label+')':'',
    detail.entry?.determinant_label,
    detail.entry?.suffix_label?'Suffix '+detail.suffix+' — '+detail.entry.suffix_label:''].filter(Boolean);
  return <span style={{...hint,display:'block',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',marginTop:'.16rem'}} title="Code reference only — verify against received message">
    <span style={{fontWeight:600}}>{titleFor(detail)}</span> · {labels.length?labels.join(' — '):detail.entry?'Reference entry — expand for details':detail.hasReference?'No exact reference entry':'No authorised reference loaded'}
    {detail.kind==='community'&&detail.entry?' · Community (unverified)'+(detail.missingSuffix?' · base only; suffix unknown':detail.componentOnly?' · components only':''):''}
  </span>;
}
export function MpdsMessageDetails({detail}){
  if(!detail)return null;
  const entry=detail.entry;
  const fields=detail.family==='MPDS'?[
    ['Protocol',detail.protocol,entry?.protocol_label],
    ['Level',detail.level,entry?.level_label],
    ['Determinant',detail.determinant,entry?.determinant_label],
    ...(detail.suffix?[['Suffix',detail.suffix,entry?.suffix_label]]:[])
  ]:[['Code family',detail.family,entry?.protocol_label],['Code',detail.code,entry?.determinant_label]];
  return <section style={{background:'var(--bg-1)',border:'1px solid var(--border-soft)',borderRadius:'.4rem',padding:'.65rem .8rem',marginBottom:'.6rem',fontSize:'.8rem'}}>
    <div style={{fontWeight:600,marginBottom:'.4rem'}}>{titleFor(detail)} — reference interpretation</div>
    {detail.kind==='community'&&<p style={{...hint,color:'var(--accent-amber)'}}>Community reference — unverified, not an official MPDS edition.{detail.missingSuffix?' Only the base is listed; suffix meaning is unknown.':detail.componentOnly?' Base and suffix are independently listed; this full combination is not verified.':''}</p>}
    <dl style={{display:'grid',gridTemplateColumns:'minmax(80px,auto) 1fr',gap:'.25rem .7rem',margin:0}}>
      {fields.map(([label,value,description])=><div key={label} style={{display:'contents'}}><dt style={{color:'var(--text-3)'}}>{label}</dt><dd style={{margin:0,overflowWrap:'anywhere'}}><code>{value}</code>{description?' — '+description:''}</dd></div>)}
      <dt style={{color:'var(--text-3)'}}>Priority as received</dt><dd style={{margin:0}}>{detail.receivedPriority}</dd>
    </dl>
    {entry?<p style={{...hint,margin:'.45rem 0 0',overflowWrap:'anywhere'}}>{detail.missingSuffix?'Base code only':detail.componentOnly?'Individually listed components':'Exact listed code'} in reference {detail.version} · {detail.source}. Active reference may not be the incident-time edition.</p>:<p style={{...hint,margin:'.45rem 0 0'}}>{detail.hasReference?'No supported reference entry for this code.':'No authorised reference loaded.'} No clinical meaning inferred.</p>}
    <p style={{...hint,margin:'.35rem 0 0'}}>Verify against the original message. Not a diagnosis or medical response guidance.</p>
  </section>;
}
