'use strict';
// The RTL power CSV contains dB-like FFT power, not calibrated dBm.
const GAINS=[14.4,20.7,32.8];
const DURATIONS=[60,300,600];
const quantile=(values,q)=>{
  const sorted=[...values].sort((a,b)=>a-b);
  if(!sorted.length)return null;
  const i=(sorted.length-1)*q,lo=Math.floor(i);
  return sorted[lo]+(sorted[Math.ceil(i)]-sorted[lo])*(i-lo);
};
const round=n=>Math.round(n*10)/10;
const avgPower=values=>10*Math.log10(values.reduce((a,b)=>a+10**(b/10),0)/values.length);
function parsePowerRow(line){
  const p=line.trim().split(',').map(x=>x.trim());
  if(p.length<22||p.length>4103||!/^\d{4}-\d{2}-\d{2}$/.test(p[0])||!/^\d{2}:\d{2}:\d{2}$/.test(p[1]))return null;
  if(p.slice(2).some(v=>v===''))return null;
  const [low,high,step,samples,...raw]=p.slice(2).map(Number);
  if(![low,high,step,samples,...raw].every(Number.isFinite)||low<0||high<=low||step<25||step>1000||samples<=0||raw.some(v=>v< -300||v>100))return null;
  const count=Math.round((high-low)/step);
  // Several rtl_power builds repeat the first FFT bin at the high endpoint.
  if(count<16||count>4096||![count,count+1].includes(raw.length))return null;
  return {low,high,step,values:raw.slice(0,count)};
}
function analyzeRows(rows,frequency,duration){
  if(rows.length<Math.max(20,Math.floor(duration*.85)))throw new Error('Incomplete spectrum capture');
  const {low,high,step,values}=rows[0];
  if(frequency-low<20000||high-frequency<20000||rows.some(r=>r.low!==low||r.high!==high||r.step!==step||r.values.length!==values.length))throw new Error('Unexpected spectrum bin geometry');
  const usable=rows.slice(2),n=values.length;
  const inBand=[],side=[];
  for(let i=0;i<n;i++){
    const distance=Math.abs(low+i*step-frequency);
    if(distance<=7500)inBand.push(i);
    if(distance>=9000&&distance<=11500)side.push(i);
  }
  if(!inBand.length||!side.length)throw new Error('Spectrum resolution insufficient');
  const margins=usable.map(r=>avgPower(inBand.map(i=>r.values[i]))-avgPower(side.map(i=>r.values[i])));
  const selected=usable.filter((_,i)=>margins[i]>=6);
  const quiet=[],strong=[];
  for(let i=0;i<n;i++){
    const bin=usable.map(r=>r.values[i]);
    quiet.push(quantile(bin,.2));
    strong.push(quantile(bin,.95));
  }
  // Compact the chart to <=256 columns, 96 time blocks. Keep max bin
  // excess for display only; metrics above always use full bins.
  const stride=Math.ceil(n/256),timeStride=Math.ceil(usable.length/96);
  const spectrum=[],waterfall=[];
  for(let i=0;i<n;i+=stride){
    const k=Math.min(i+stride,n);
    spectrum.push({hz:Math.round(low+i*step),quiet:round(avgPower(quiet.slice(i,k))),excess:round(Math.max(...strong.slice(i,k).map((v,j)=>v-quiet[i+j])))});
  }
  for(let r=0;r<usable.length;r+=timeStride){
    const block=usable.slice(r,r+timeStride);
    const line=Array.from({length:n},(_,i)=>Math.max(...block.map(row=>row.values[i]-quiet[i])));
    const cells=[];
    for(let i=0;i<n;i+=stride)cells.push(Math.max(0,Math.min(35,Math.round(Math.max(...line.slice(i,i+stride))))));
    waterfall.push(cells);
  }
  return {records:usable.length,binHz:step,noise:round(avgPower(inBand.map(i=>quiet[i]))),
    margin:round(quantile(margins,.95)),activeRecords:selected.length,
    activeMargin:selected.length>=5?round(quantile(margins.filter(v=>v>=6),.5)):null,
    spectrum,waterfall};
}
function recommend(stages){
  // Require repeatable activity in EVERY gain window. Different traffic
  // patterns or a quiet channel cannot prove one gain is preferable.
  if(stages.length!==GAINS.length||stages.some(s=>s.activeRecords<5||!Number.isFinite(s.activeMargin)))return null;
  const max=Math.max(...stages.map(s=>s.activeMargin));
  return stages.filter(s=>s.activeMargin>=max-1).sort((a,b)=>a.gain-b.gain)[0].gain;
}
function parseClock(output){
  const ppm=[...output.matchAll(/cumulative PPM:\s*(-?\d+)/gi)].map(m=>Number(m[1]));
  const lost=[...output.matchAll(/lost at least\s+(\d+)\s+bytes/gi)].map(m=>Number(m[1]));
  const summary=/Samples per million lost \(minimum\):\s*(\d+)/i.exec(output);
  return {measurements:ppm.length,cumulativePpm:ppm.length>=3?ppm.at(-1):null,
    minSamplesPerMillionLost:summary?Number(summary[1]):null,reportedBytesLost:lost.length?lost.reduce((a,b)=>a+b,0):null};
}
module.exports={GAINS,DURATIONS,parsePowerRow,analyzeRows,recommend,parseClock};
