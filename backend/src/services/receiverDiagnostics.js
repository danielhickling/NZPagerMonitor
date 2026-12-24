'use strict';
// Process-lifetime counts, before deduplication. Not RF packet/error-rate metrics.
const sources = new Map();
const BAD = /[\x00-\x08\x0b-\x1f\x7f\uFFFD]|<(?:SOH|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC[1-4]|NAK|SYN|ETB|CAN|EM|SUB|ESC|FS|GS|RS|US|DEL)>/i;
function recordDecoded(msg, id, freq, serial) {
  const key = JSON.stringify([id || 'sdr',freq || '',serial || '',msg.protocol]);
  let s = sources.get(key);
  if (!s) {
    s = {source_id:id || 'sdr',frequency:freq || null,serial:serial || null,protocol:msg.protocol,
      decoded:0,empty:0,suspected_corrupt:0,multipart:0,deduped:0,stored:0,verified:0,inferred:0};
    sources.set(key,s);
    while (sources.size > 256) sources.delete(sources.keys().next().value);
  }
  s.decoded++;
  if (!String(msg.message || '').trim()) s.empty++;
  if (BAD.test(String(msg.message || ''))) s.suspected_corrupt++;
  if (/\(Part\s+\d+\s+of\s+\d+\)/i.test(String(msg.message || ''))) s.multipart++;
  s.last_at = new Date().toISOString();
  return s;
}
const since = new Date().toISOString();
function getReceiverDiagnostics() { return {since,rows:[...sources.values()].map(s=>({...s}))}; }
module.exports = {recordDecoded,getReceiverDiagnostics};
