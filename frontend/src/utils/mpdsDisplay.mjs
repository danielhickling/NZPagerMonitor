// Display-only recognition of the observed NZ ambulance paging header.
// No inference from code syntax or from received priority.
export function splitMpdsCode(value){
  if(typeof value!=='string'||value.length>16||/[\x00-\x1f\x7f\uFFFD]/.test(value))return null;
  const m=/^(\d{1,2})([A-EO])(\d{2})([A-Z]{0,4})$/i.exec(value.trim());
  if(!m||Number(m[1])<1)return null;
  const protocol=m[1].padStart(2,'0'),level=m[2].toUpperCase(),determinant=m[3],suffix=m[4].toUpperCase();
  return {code:protocol+level+determinant+suffix,protocol,level,determinant,suffix};
}
export function splitDispatchCode(value){
  const mpds=splitMpdsCode(value);
  if(mpds)return {...mpds,family:'MPDS'};
  if(typeof value!=='string'||value.length>16||/[\x00-\x1f\x7f\uFFFD]/.test(value))return null;
  const code=value.trim().toUpperCase();
  if(!/^(?:RESP[1-9]|RESPA[A-Z]{0,4}|ECP[1-9]|HCP0[1-9])$/.test(code))return null;
  return {code,family:code.match(/^(RESPA|RESP|ECP|HCP)/)[0]};
}
const CODE='(?:\\d{1,2}[A-EO]\\d{2}[A-Z]{0,4}|RESP[1-9]|RESPA[A-Z]{0,4}|ECP[1-9]|HCP0[1-9])';
const HEADER=/^([A-Z][A-Z0-9-]{1,14}) +(PURPLE|RED|ORANGE|GREEN|YELLOW|BLUE|GREY|GRAY|WHITE)(?: *([0-9]{1,2}))? +(\d{1,2}[A-EO]\d{2}[A-Z]{0,4})(?= |$)/i;
const JOINED_HEADER=/^([A-Z][A-Z0-9-]{1,14}) +(PURPLE|RED|ORANGE|GREEN|YELLOW|BLUE|GREY|GRAY|WHITE)(\d{2}[A-EO]\d{2}[A-Z]{0,4})(?= |$)/i;
const LOCAL_HEADER=/^([A-Z][A-Z0-9-]{1,14}) +(PURPLE|RED|ORANGE|GREEN|YELLOW|BLUE|GREY|GRAY|WHITE)(?: *([0-9]{1,2}))? *(RESP[1-9]|RESPA[A-Z]{0,4}|ECP[1-9]|HCP0[1-9])(?= |$)/i;
const EXTRA_CODE=new RegExp('\\b'+CODE+'\\b','i');
function parseDispatchHeader(msg){
  if(!/^POCSAG(?:512|1200|2400)?$/i.test(String(msg?.protocol))||msg?.multipart_status)return null;
  const text=msg?.message;
  if(typeof text!=='string'||text.length>4096||/[\x00-\x1f\x7f\uFFFD]|<[A-Z0-9]{2,5}>|\(\s*Part\s+\d+\s+of\s+\d+\)/i.test(text))return null;
  const boundary=/; *Flat *\/ *Unit *:/i.exec(text);
  if(boundary?.index>512||(!boundary&&text.length>512))return null;
  const header=(boundary?text.slice(0,boundary.index):text).trim();
  const joinedCandidate=JOINED_HEADER.exec(header);
  // A leading zero or trailing zero in the two-digit protocol means a
  // split into a priority digit and a one-digit protocol is impossible
  // under the observed 1–9 priorities/protocols. Other glued tokens are
  // ambiguous; leave them uninterpreted.
  const joined=joinedCandidate&&/^(?:0[1-9]|[1-9]0)/.test(joinedCandidate[3])?joinedCandidate:null;
  const m=HEADER.exec(header)||LOCAL_HEADER.exec(header)||(joined?[joined[0],joined[1],joined[2],undefined,joined[3]]:null);
  // Address-less reports are allowed if they have a clear callsign, received
  // priority, complete code and genuine narrative (at least two words).
  const narrative=m?header.slice(m[0].length).trim():'';
  if(!m||(!/[0-9]/.test(m[1])&&!/^[A-Z]{2,12}FRU$/i.test(m[1]))||EXTRA_CODE.test(narrative)||
    (!boundary&&!/^[A-Z][A-Z0-9 /,.'-]*\s+[A-Z][A-Z0-9 /,.'-]*$/i.test(narrative)))return null;
  const parts=splitDispatchCode(m[4]);
  if(!parts)return null;
  // Record the literal priority range, including any explicit priority
  // number. Do not include a directly joined determinant or local code.
  // Use original offsets so spacing, case and all message text survive.
  const lead=text.length-text.trimStart().length;
  const start=lead+m[1].length+(/^ +/.exec(header.slice(m[1].length))?.[0].length||0);
  let end=start+m[2].length;
  if(m[3])end+=(/^ */.exec(text.slice(end))?.[0].length||0)+m[3].length;
  return {
    detail:{...parts,rawCode:m[4],receivedPriority:m[2].toUpperCase()+(m[3]?' '+m[3]:'')},
    priority:{start,end,color:m[2].toUpperCase()}
  };
}
export function detectDispatch(msg){
  return parseDispatchHeader(msg)?.detail||null;
}
export function dispatchPrioritySpan(msg){
  return parseDispatchHeader(msg)?.priority||null;
}
export function detectMpds(msg){
  const d=detectDispatch(msg);
  if(d?.family!=='MPDS')return null;
  const {family,...parts}=d;return parts;
}
export function referenceIndex(reference){
  const map=new Map((Array.isArray(reference?.entries)?reference.entries:[]).map(entry=>[entry.code,entry]));
  if(reference?.kind==='community')for(const row of reference.suffixes||[])map.set('suffix:'+row.protocol+':'+row.suffix,row);
  return map;
}
export function lookupDispatch(parts,reference,index){
  if(!parts)return {entry:null,componentOnly:false};
  const exact=index?.get(parts.code)||null;
  if(exact)return {entry:exact,componentOnly:false};
  // Community tables sometimes list a base code and a separate protocol suffix.
  // Never construct a new full reference key or present these as an exact match.
  if(reference?.kind==='community'&&parts.family==='MPDS'&&parts.suffix&&!reference.blockedCodes?.includes(parts.code)){
    const base=index?.get(parts.protocol+parts.level+parts.determinant);
    const suffix=index?.get('suffix:'+parts.protocol+':'+parts.suffix);
    if(base&&suffix)return {entry:{...base,suffix_label:suffix.label},componentOnly:true};
    // CSV community imports do not carry the independently listed suffix
    // table. Show the known base only and explicitly leave the suffix unknown.
    // Never do this for an excluded key or when a TXT suffix table exists.
    if(base&&!reference.suffixes?.length&&!suffix)return {entry:{...base,suffix_label:''},componentOnly:true,missingSuffix:true};
  }
  return {entry:null,componentOnly:false};
}
export function describeMpds(msg,reference,index){
  if(reference?.enabled!==true)return null;
  const parts=detectDispatch(msg);
  if(!parts)return null;
  return {...parts,...lookupDispatch(parts,reference,index),kind:reference.kind||'private',version:reference.version||'',source:reference.source||'',hasReference:!!reference.entries?.length};
}
export function dispatchCategory(msg){
  const d=detectDispatch(msg);
  return d?(d.family==='MPDS'?'MPDS '+d.protocol:d.family):null;
}
// Counts are messages in the loaded feed, not unique incidents or archive totals.
export function dispatchCategories(messages,reference){
  const counts=new Map(),labels=new Map();
  for(const entry of reference?.entries||[]){
    const p=splitDispatchCode(entry.code);
    if(!p||!entry.protocol_label)continue;
    const key=p.family==='MPDS'?'MPDS '+p.protocol:p.family;
    if(!labels.has(key))labels.set(key,entry.protocol_label);
    else if(labels.get(key)!==entry.protocol_label)labels.set(key,'');
  }
  for(const m of messages){
    const key=dispatchCategory(m);
    if(key)counts.set(key,(counts.get(key)||0)+1);
  }
  return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([key,count])=>({key,count,label:labels.get(key)||''}));
}
