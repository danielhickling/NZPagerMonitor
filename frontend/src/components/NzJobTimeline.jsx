import { formatJobDuration, jobMilestones } from '../utils/nzJobTimeline.mjs';
const hint={fontSize:'.7rem',color:'var(--text-3)'};
export function JobTimelineSummary({timeline:t}){
  if(!t)return null;
  const d=t.intervals;
  const arrival=d?(t.dispatch?'Dispatch to located '+formatJobDuration(d.dispatchToLocated):'Response to located '+formatJobDuration(d.toLocated)):'';
  return <span style={{...hint,display:'block',marginTop:'.16rem'}}>
    Job {t.job} · {d?arrival+' · On scene '+formatJobDuration(d.onScene)+' · Transport '+formatJobDuration(d.transport):'Recorded milestones — expand for times'}
  </span>;
}
export function JobTimelineDetails({timeline:t}){
  if(!t)return null;
  const d=t.intervals;
  return <section style={{background:'var(--bg-1)',border:'1px solid var(--border-soft)',borderRadius:'.4rem',padding:'.65rem .8rem',marginBottom:'.6rem',fontSize:'.8rem'}}>
    <div style={{fontWeight:600,marginBottom:'.4rem'}}>Ambulance job timeline · {t.unit} · #{t.job}</div>
    <dl style={{display:'grid',gridTemplateColumns:'minmax(110px,auto) 1fr',gap:'.3rem .7rem',margin:0}}>
      {jobMilestones(t).map(([label,time,duration])=><div key={label} style={{display:'contents'}}><dt style={{color:'var(--text-3)'}}>{label}</dt><dd style={{margin:0}}><code>{time}</code>{duration!=null?' · '+formatJobDuration(duration)+' since previous milestone':''}</dd></div>)}
      {d&&t.dispatch&&<><dt>Dispatch to arrival</dt><dd style={{margin:0}}><strong>{formatJobDuration(d.dispatchToLocated)}</strong></dd>
        <dt>Dispatch to destination</dt><dd style={{margin:0}}>{formatJobDuration(d.dispatchToDestination)}</dd></>}
      {d&&(!t.dispatch||t.received)&&<><dt>{t.received?'Received to destination':'Total recorded elapsed'}</dt><dd style={{margin:0}}><strong>{formatJobDuration(t.received?d.receiptToDestination:d.total)}</strong></dd></>}
    </dl>
    <p style={{...hint,margin:'.45rem 0 0'}}>{d?(t.rollover?'Midnight rollover inferred. ':''):'Time order is ambiguous; durations withheld. '}{!t.dispatch?'Dispatch time is not included; response-to-located is not dispatch-to-arrival. ':!t.received?'Receipt time is not included. ':''}Times are as reported, not independently verified.</p>
  </section>;
}
