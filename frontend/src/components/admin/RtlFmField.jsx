import {useId} from 'react';

// R820T/R820T2 gain steps as reported by rtl_test. This is a suggestion list,
// not a claim about the tuner in every plugged-in receiver.
const gains=['auto','0.0','0.9','1.4','2.7','3.7','7.7','8.7','12.5','14.4','15.7','16.6','19.7','20.7','22.9','25.4','28.0','29.7','32.8','33.8','36.4','37.2','38.6','40.2','42.1','43.4','43.9','44.5','48.0','49.6'];
export default function RtlFmField({field,value,onChange,placeholder}){
  const id=useId(),key=field.key;
  if(key==='biasT'||key==='RTL_FM_BIAS_T'){
    return <>
      <select className="pm-input" value={String(value||'0')} onChange={e=>{
        if(e.target.value==='1'&&!window.confirm('Enable DC power on the antenna socket? Only enable for compatible Bias-T-powered equipment. Passive or DC-shorted antennas may damage the receiver.'))return;
        onChange(e.target.value);
      }}>
        <option value="0">Off — passive antenna</option>
        <option value="1">On — compatible powered antenna only</option>
      </select>
    </>;
  }
  if(key==='gain'||key==='RTL_FM_GAIN')return <>
    <input className="pm-input" value={value??''} list={id} placeholder={placeholder||field.hint} onChange={e=>onChange(e.target.value)}/>
    <datalist id={id}>{gains.map(g=><option key={g} value={g}>{g==='auto'?'Automatic gain':g+' dB'}</option>)}</datalist>
    <div style={{fontSize:'0.67rem',color:'var(--text-3)'}}>Common R820T gain steps; custom value or auto accepted.</div>
  </>;
  return <input className="pm-input" value={value??''} placeholder={placeholder||field.hint}
    onChange={e=>onChange(e.target.value)}/>;
}
