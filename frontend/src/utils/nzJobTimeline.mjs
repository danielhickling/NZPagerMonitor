// Display-only NZ ambulance status report. Times are the literal reported
// local clock readings, not a calculated dispatch/clinical response metric.
export function parseJobTimeline(msg){
  if(!/^POCSAG(?:512|1200|2400)?$/i.test(String(msg?.protocol))||msg?.multipart_status)return null;
  const text=msg?.message;
  if(typeof text!=='string'||text.length>512||/[\x00-\x1f\x7f\uFFFD]/.test(text))return null;
  const m=/^\s*Unit\s*:\s*([A-Z0-9-]{2,16})\s+Job\s*#\s*([0-9]{1,8}-\d{1,4}-\d{4}\/\d{1,4})\s*Responded\s*:\s*(\d{2}:\d{2})\s*Located\s*:\s*(\d{2}:\d{2})\s*Departed\s*:\s*(\d{2}:\d{2})\s*Destination\s*:\s*(\d{2}:\d{2})\s*$/i.exec(text);
  if(!m)return null;
  const times=m.slice(3),minutes=times.map(t=>{
    const [h,n]=t.split(':').map(Number);return h<24&&n<60?h*60+n:null;
  });
  if(minutes.includes(null))return null;
  const [responded,located,departed,destination]=times;
  const deltas=minutes.slice(1).map((t,i)=>(t-minutes[i]+1440)%1440);
  const total=deltas.reduce((a,b)=>a+b,0);
  // No date per milestone: infer a midnight rollover only for a plausible,
  // bounded sequence; otherwise show literal timestamps without intervals.
  const rollovers=minutes.slice(1).filter((t,i)=>t<minutes[i]).length;
  const valid=total<=720&&rollovers<=1;
  return {unit:m[1],job:m[2],responded,located,departed,destination,rollover:valid&&rollovers===1,
    intervals:valid?{toLocated:deltas[0],onScene:deltas[1],transport:deltas[2],total}:null};
}
export function formatJobDuration(minutes){
  const hours=Math.floor(minutes/60),rest=minutes%60;
  return hours?hours+' h'+(rest?' '+rest+' min':''):rest+' min';
}
