// Display-only NZ ambulance status report. Times are the literal reported
// local clock readings, not a calculated dispatch/clinical response metric.
export function parseJobTimeline(msg){
  if(!/^POCSAG(?:512|1200|2400)?$/i.test(String(msg?.protocol))||msg?.multipart_status)return null;
  const text=msg?.message;
  if(typeof text!=='string'||text.length>512||/[\x00-\x1f\x7f\uFFFD]/.test(text))return null;
  const legacy=/^\s*Unit\s*:\s*([A-Z0-9-]{2,16})\s+Job\s*#\s*([0-9]{1,8}-\d{1,4}-\d{4}\/\d{1,4})\s*Responded\s*:\s*(\d{2}:\d{2})\s*Located\s*:\s*(\d{2}:\d{2})\s*Departed\s*:\s*(\d{2}:\d{2})\s*Destination\s*:\s*(\d{2}:\d{2})\s*$/i.exec(text);
  // Ref reports may omit the Unit: prefix and/or the receipt timestamp.
  // Dispatch through destination must still be complete and in order.
  const extended=legacy?null:/^\s*(?:Unit\s*:\s*)?([A-Z0-9-]{2,16})\s+Ref\s*:\s*([0-9]{1,8}-\d{1,4}-\d{4}\/\d{1,2}\/\d{1,2})(?:\s*Rec['’]d\s*:\s*(\d{2}:\d{2}))?\s*Disp\s*:\s*(\d{2}:\d{2})\s*Resp\s*:\s*(\d{2}:\d{2})\s*Loc\s*:\s*(\d{2}:\d{2})\s*Dep\s*:\s*(\d{2}:\d{2})\s*Dest\s*:\s*(\d{2}:\d{2})\s*$/i.exec(text);
  const m=legacy||extended;
  if(!m)return null;
  if(extended&&!/^\s*Unit\s*:/i.test(text)&&
    !/^(?:[A-Z][A-Z0-9-]*\d[A-Z0-9-]*|[A-Z]{2,12}FRU)$/i.test(m[1]))return null;
  const hasReceipt=!!(extended&&m[3]);
  const times=m.slice(3).filter(t=>t!==undefined),minutes=times.map(t=>{
    const [h,n]=t.split(':').map(Number);return h<24&&n<60?h*60+n:null;
  });
  if(minutes.includes(null))return null;
  const [responded,located,departed,destination]=times.slice(-4);
  const deltas=minutes.slice(1).map((t,i)=>(t-minutes[i]+1440)%1440);
  const total=deltas.reduce((a,b)=>a+b,0);
  // No date per milestone: infer a midnight rollover only for a plausible,
  // bounded sequence; otherwise show literal timestamps without intervals.
  const rollovers=minutes.slice(1).filter((t,i)=>t<minutes[i]).length;
  const valid=total<=720&&rollovers<=1;
  const [toLocated,onScene,transport]=deltas.slice(-3);
  const intervals=valid?{toLocated,onScene,transport,total:toLocated+onScene+transport}:null;
  if(extended&&intervals){
    const dispatchToResponse=deltas[deltas.length-4];
    Object.assign(intervals,{dispatchToResponse,dispatchToLocated:dispatchToResponse+toLocated,
      dispatchToDestination:dispatchToResponse+intervals.total});
    if(hasReceipt)Object.assign(intervals,{receiptToDispatch:deltas[0],receiptToDestination:total});
  }
  return {unit:m[1],job:m[2],...(hasReceipt?{received:m[3]}:{}),...(extended?{dispatch:m[4]}:{}),
    responded,located,departed,destination,rollover:valid&&rollovers===1,intervals};
}
// Ordered rows for expanded details. Never invent a receipt or dispatch time
// for older Job # reports, and suppress intervals for inconsistent sequences.
export function jobMilestones(t){
  if(!t)return [];
  const d=t.intervals;
  return [
    ...(t.received?[['Received',t.received,null]]:[]),
    ...(t.dispatch?[['Dispatched',t.dispatch,t.received?d?.receiptToDispatch:null]]:[]),
    ['Responded',t.responded,t.dispatch?d?.dispatchToResponse:null],
    ['Located (arrival)',t.located,d?.toLocated],
    ['Departed (transport)',t.departed,d?.onScene],
    ['Destination',t.destination,d?.transport],
  ];
}

export function formatJobDuration(minutes){
  const hours=Math.floor(minutes/60),rest=minutes%60;
  return hours?hours+' h'+(rest?' '+rest+' min':''):rest+' min';
}
