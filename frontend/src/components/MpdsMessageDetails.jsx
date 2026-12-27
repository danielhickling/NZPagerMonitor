const hint={fontSize:'.7rem',color:'var(--text-3)'};
export function MpdsSummary({detail}){
  if(!detail)return null;
  const labels=[detail.entry?.protocol_label,detail.entry?.determinant_label].filter(Boolean);
  return <span style={{...hint,display:'block',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',marginTop:'.16rem'}} title="Code reference only — verify against received message">
    <span style={{fontWeight:600}}>MPDS {detail.rawCode}</span> · {labels.length?labels.join(' — '):detail.entry?'Reference entry — expand for details':detail.hasReference?'No exact reference entry':'No authorised reference loaded'}
  </span>;
}
export function MpdsMessageDetails({detail}){
  if(!detail)return null;
  const entry=detail.entry;
  const fields=[
    ['Protocol',detail.protocol,entry?.protocol_label],
    ['Level',detail.level,entry?.level_label],
    ['Determinant',detail.determinant,entry?.determinant_label],
    ...(detail.suffix?[['Suffix',detail.suffix,entry?.suffix_label]]:[])
  ];
  return <section style={{background:'var(--bg-1)',border:'1px solid var(--border-soft)',borderRadius:'.4rem',padding:'.65rem .8rem',marginBottom:'.6rem',fontSize:'.8rem'}}>
    <div style={{fontWeight:600,marginBottom:'.4rem'}}>MPDS {detail.rawCode} — reference interpretation</div>
    <dl style={{display:'grid',gridTemplateColumns:'minmax(80px,auto) 1fr',gap:'.25rem .7rem',margin:0}}>
      {fields.map(([label,value,description])=><div key={label} style={{display:'contents'}}><dt style={{color:'var(--text-3)'}}>{label}</dt><dd style={{margin:0,overflowWrap:'anywhere'}}><code>{value}</code>{description?' — '+description:''}</dd></div>)}
      <dt style={{color:'var(--text-3)'}}>Priority as received</dt><dd style={{margin:0}}>{detail.receivedPriority}</dd>
    </dl>
    {entry?<p style={{...hint,margin:'.45rem 0 0',overflowWrap:'anywhere'}}>Exact code in reference {detail.version} · {detail.source}. Active reference may not be the incident-time edition.</p>:<p style={{...hint,margin:'.45rem 0 0'}}>{detail.hasReference?'No exact entry for this full code (including suffix).':'No authorised reference loaded.'} No clinical meaning inferred.</p>}
    <p style={{...hint,margin:'.35rem 0 0'}}>Verify against the original message. Not a diagnosis or medical response guidance.</p>
  </section>;
}
