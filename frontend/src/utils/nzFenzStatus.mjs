// Locally observed station-cover status format. Interpret only the supplied K25
// meaning. Do not expand/renumber callsigns, infer a destination street address,
// invent other K-code meanings or change a dispatch priority.
export function parseStationCover(message){
  if(!/^(?:FLEX(?:_NEXT)?|POCSAG(?:512|1200|2400)?)$/i.test(String(message?.protocol||''))||message?.multipart_status)return null;
  const text=message?.message;
  if(typeof text!=='string'||text.length>128||/[\x00-\x1f\x7f\uFFFD]/.test(text))return null;
  const m=/^ *([A-Z]{2,8}\d{2,4}[A-Z]?) +K25 +TO +([A-Z][A-Z'’ -]{0,58}[A-Z]) *$/i.exec(text);
  if(!m)return null;
  return {code:'K25',callsign:m[1],station:m[2].trim()};
}
export function stationCoverText(cover){
  if(!cover)return '';
  const station=/\bstation$/i.test(cover.station)?cover.station:cover.station+' station';
  return cover.callsign+' to cover '+station;
}
