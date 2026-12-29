'use strict';

// Keep this module dependency-free: the standalone SDR client ships the same
// implementation. Never pass a user supplied option/filename through to rtl_fm.
const ENV_KEYS = {
  freq:'RTL_FM_FREQ', modulation:'RTL_FM_MODULATION', sampleRate:'RTL_FM_SAMPLE_RATE',
  gain:'RTL_FM_GAIN', device:'RTL_FM_DEVICE_INDEX', ppm:'RTL_FM_PPM',
  squelch:'RTL_FM_SQUELCH', resampleRate:'RTL_FM_RESAMPLE_RATE', lowpass:'RTL_FM_LOWPASS',
  tunerBandwidth:'RTL_FM_TUNER_BANDWIDTH', directSampling:'RTL_FM_DIRECT_SAMPLING',
  offsetTuning:'RTL_FM_OFFSET_TUNING', biasT:'RTL_FM_BIAS_T'
};
const R820T_GAINS = [0.9,1.4,2.7,3.7,7.7,8.7,12.5,14.4,15.7,16.6,19.7,20.7,22.9,25.4,28,29.7,32.8,33.8,36.4,37.2,38.6,40.2,42.1,43.4,43.9,44.5,48,49.6];
const str = v => String(v ?? '').trim();
function fromEnv(env={}) {
  return Object.fromEntries(Object.entries(ENV_KEYS).map(([k,v])=>[k,env[v]]));
}
function effective(cfg={},env={}) {
  const base=fromEnv(env);
  const out={};
  for(const key of Object.keys(ENV_KEYS)) out[key]=str(cfg[key]) || str(base[key]);
  // Power is per receiver, never inherited from a different receiver's global
  // setting. Legacy bandwidth is NEVER interpreted as a power setting.
  out.biasT=str(cfg.biasT);
  return out;
}
function buildRtlFmConfig(cfg={},env={}, {strict=false}={}) {
  const c=effective(cfg,env); const errors=[],warnings=[];
  const args=[];
  function num(label, value, min, max, integer=false) {
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
       !Number.isFinite(Number(value)) || Number(value)<min || Number(value)>max ||
       (integer&&!Number.isInteger(Number(value)))) errors.push(label+' must be '+(integer?'an integer':'a number')+' from '+min+' to '+max+'.');
    return value;
  }
  function rate(label,value) {
    if(!/^\d+(?:\.\d+)?[kKmM]?$/.test(value)) {errors.push(label+' must be a positive sample rate.');return value;}
    const n=Number.parseFloat(value)*(/[kK]$/.test(value)?1000:/[mM]$/.test(value)?1000000:1);
    if(!Number.isInteger(n)||n<1000||n>3200000)errors.push(label+' must be 1000–3200000 Hz.');
    return String(n);
  }
  function toggle(label,v) {
    if(v!==''&&v!=='0'&&v!=='1')errors.push(label+' must be 0 (off) or 1 (on).');
    return v==='1';
  }
  const freq=c.freq||'152.240M';
  const frequencies=freq.split(':').map(str);
  if(frequencies.length>64||frequencies.some(f=>{
    if(!/^\d+(?:\.\d+)?[kKmMgG]?$/.test(f))return true;
    const n=parseFloat(f)*({k:1e3,m:1e6,g:1e9}[f.slice(-1).toLowerCase()]||1);
    return n<1000||n>2200000000||!Number.isFinite(n);
  }))errors.push('Frequency must contain valid positive Hz values (e.g. 157.925M).');
  frequencies.forEach(f=>args.push('-f',f.replace(/[KMG]$/i,s=>s.toLowerCase()==='k'?'k':s.toUpperCase())));
  const mode=c.modulation||'fm';
  if(!['fm','wbfm','raw','am','usb','lsb'].includes(mode))errors.push('Unsupported modulation.');
  args.push('-M',mode);
  const sample=rate('Sample rate',c.sampleRate||'22050');args.push('-s',sample);
  const gain=c.gain||'40';if(gain!=='auto')num('Gain (dB)',gain,-10,70);
  // Omit -g for automatic gain. Keep numeric 0 as 0 dB, as before.
  if(gain!=='auto')args.push('-g',gain);
  if(gain!=='auto'&&Number(gain)!==0&&!R820T_GAINS.includes(Number(gain)))warnings.push('Gain is not an exact common R820T step; the tuner may round it or use a different gain table.');
  args.push('-d',num('Device index',c.device||'0',0,254,true));
  const ppm=c.ppm||'0';num('PPM correction',ppm,-1000,1000,true);
  if(Number(ppm)!==0)args.push('-p',ppm);
  const sql=c.squelch||'0';num('Squelch',sql,0,32767,true);
  if(Number(sql)!==0)args.push('-l',sql);
  if(frequencies.length>1&&Number(sql)===0)errors.push('Multiple frequencies require nonzero squelch in rtl_fm.');
  const resample=c.resampleRate?rate('Resample rate',c.resampleRate):null;
  if(resample)args.push('-r',resample);
  if(Number(resample||sample)!==22050)warnings.push('multimon-ng paging expects 22050 Hz mono audio.');
  if(mode!=='fm')warnings.push('Paging normally requires narrowband FM.');
  if(Number(sql)!==0)warnings.push('Squelch can clip paging bursts; 0 is recommended for continuous paging.');
  const options=new Set();
  for(const option of c.lowpass.split(/[\s,]+/).filter(Boolean)){
    if(!['edge','dc','deemp','direct','offset'].includes(option))errors.push('Unsupported post-process option: '+option);
    else options.add(option);
  }
  if(c.directSampling==='1') options.add('direct');
  else if(c.directSampling!==''&&c.directSampling!=='0')errors.push('Direct sampling supports 0 (off) or 1 (direct); Q-ADC is not portable across RTL-FM builds.');
  if(toggle('Offset tuning',c.offsetTuning))options.add('offset');
  for(const option of options)args.push('-E',option);
  if(options.has('direct')||options.has('offset'))warnings.push('Direct/offset tuning is hardware-dependent; keep off for ordinary VHF paging.');
  if(c.tunerBandwidth&&c.tunerBandwidth!=='0'){
    const msg='Legacy tuner bandwidth is unsupported by rtl_fm; remove this setting.';
    if(strict)errors.push(msg);else warnings.push(msg);
  }
  if(toggle('Bias-T',c.biasT))args.push('-T');
  args.push('-'); // stdout must always be the only positional argument
  return {args,errors,warnings};
}
function validateRtlFm(cfg,env,opts){
  const result=buildRtlFmConfig(cfg,env,opts);
  if(result.errors.length){const error=new Error(result.errors.join(' '));error.code='SDR_CONFIG';throw error;}
  return result;
}
// Compute the allocation from a single USB enumeration. Serial assignments
// take priority over index-only legacy assignments, and ambiguous identities
// are never resolved to an arbitrary device.
function planDongles(configs,attached){
  const serials=configs.map(d=>str(d.serial));
  const results=configs.map((d,i)=>{
    const serial=serials[i];const cfg={...d};
    if(serial){
      if(serials.filter(x=>x===serial).length!==1)return {cfg,error:'Duplicate configured serial '+serial};
      const matches=attached.filter(x=>x.serial===serial);
      if(matches.length!==1)return {cfg,error:'Serial '+serial+(matches.length?' is ambiguous (duplicate USB serials)':' is not detected')};
      cfg.device=String(matches[0].index);
    }else{
      cfg.device=str(d.device)||'0';
      if(!/^\d+$/.test(cfg.device)||Number(cfg.device)>254)return {cfg,error:'Invalid device index'};
      cfg.device=String(Number(cfg.device));
      if(!attached.some(x=>String(x.index)===cfg.device))return {cfg,error:'Device index '+cfg.device+' is not detected'};
    }
    return {cfg,error:null};
  });
  return results.map((r,i)=>{
    if(r.error)return r;
    const clashes=results.filter((q,j)=>j!==i&&!q.error&&q.cfg.device===r.cfg.device);
    if((!serials[i]&&attached.some(d=>String(d.index)===r.cfg.device&&serials.includes(d.serial)))||
       (clashes.length&&(!serials[i]||clashes.some(q=>str(q.cfg.serial)))))return {...r,error:'Device index '+r.cfg.device+' is assigned to more than one receiver'};
    return r;
  });
}
function assignmentErrors(configs){
  const seen=new Set(),errors=[];
  for(const d of configs){
    const key=str(d.serial)?'serial '+str(d.serial):'index '+Number(str(d.device)||'0');
    if(seen.has(key))errors.push('Duplicate receiver assignment: '+key);
    seen.add(key);
  }
  return errors;
}
module.exports={ENV_KEYS,fromEnv,buildRtlFmConfig,validateRtlFm,planDongles,assignmentErrors,R820T_GAINS};
