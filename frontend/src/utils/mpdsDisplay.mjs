// Display-only recognition of the observed NZ ambulance paging header.
// Do not infer severity, protocol names or suffix meanings from code syntax.
export function splitMpdsCode(value){
  if(typeof value!=='string'||value.length>16||/[\x00-\x1f\x7f\uFFFD]/.test(value))return null;
  const m=/^(\d{1,2})([A-EO])(\d{2})([A-Z]{0,4})$/i.exec(value.trim());
  if(!m||Number(m[1])<1)return null;
  const protocol=m[1].padStart(2,'0'),level=m[2].toUpperCase(),determinant=m[3],suffix=m[4].toUpperCase();
  return {code:protocol+level+determinant+suffix,protocol,level,determinant,suffix};
}
const HEADER=/^([A-Z][A-Z0-9-]{1,14}) +(PURPLE|RED|ORANGE|GREEN|YELLOW|BLUE|GREY|GRAY|WHITE)(?: *([0-9]{1,2}))? +(\d{1,2}[A-EO]\d{2}[A-Z]{0,4})(?= |$)/i;
const EXTRA_CODE=/\b\d{1,2}[A-EO]\d{2}[A-Z]{0,4}\b/i;
export function detectMpds(msg){
  if(!/^POCSAG(?:512|1200|2400)?$/i.test(String(msg?.protocol)) || msg?.multipart_status) return null;
  const text=msg?.message;
  if(typeof text!=='string'||text.length>4096||/[\x00-\x1f\x7f\uFFFD]|<[A-Z0-9]{2,5}>|\(\s*Part\s+\d+\s+of\s+\d+\)/i.test(text))return null;
  // Only the known explicit final address field; never scan the address or
  // incident narrative to manufacture a code from arbitrary matching text.
  const boundary=/; *Flat *\/ *Unit *:/i.exec(text);
  if(!boundary||boundary.index>512)return null;
  const header=text.slice(0,boundary.index).trim(),m=HEADER.exec(header);
  if(!m||!/[0-9]/.test(m[1])||EXTRA_CODE.test(header.slice(m[0].length)))return null;
  const parts=splitMpdsCode(m[4]);
  if(!parts)return null;
  return {...parts,rawCode:m[4],receivedPriority:m[2].toUpperCase()+(m[3]?' '+m[3]:'')};
}
export function referenceIndex(reference){
  return new Map((Array.isArray(reference?.entries)?reference.entries:[]).map(entry=>[entry.code,entry]));
}
export function describeMpds(msg,reference,index){
  if(reference?.enabled!==true)return null;
  const parts=detectMpds(msg);
  if(!parts)return null;
  // Exact full key, never fall back to the version without a suffix.
  const entry=index?.get(parts.code)||null;
  return {...parts,entry,version:reference.version||'',source:reference.source||'',hasReference:!!reference.entries?.length};
}
