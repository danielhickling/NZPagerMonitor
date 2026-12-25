'use strict';
// Application-level "(Part 1 of 2)" messages are not FLEX link-layer fragments.
// Preserve the original first page in storage. Only enrich a final page when a
// bounded, receiver-local, unambiguous pair is available. No timers or data loss.
const { parseFenz } = require('../utils/nzFenzGeocode');
const { parseFlexNext } = require('../utils/flexNextParser');
const PART = /\s*\(Part\s+([12])\s+of\s+2\)\s*$/i;
const ID = /#F\d{7}(?![A-Z0-9])/gi;
const HEADER = /^\s*\(\s*[A-Z0-9]{3,18}\d[A-Z0-9]*(?:\s*,\s*[A-Z0-9]{3,18}\d[A-Z0-9]*)*\s*\)\s*[A-Z]/i;
const BAD = /[\x00-\x08\x0b-\x1f\x7f\uFFFD]|<[A-Z]{2,5}>/;
function frame(s) {
  const m = /^(\d{2})\.(\d{3})\.([A-D])$/.exec(s || '');
  if (!m || +m[1] > 14 || +m[2] > 127) return null;
  return { n: +m[1]*128 + +m[2], phase: m[3] };
}
function incident(s) {
  const ids = [...new Set((s.match(ID) || []).map(x=>x.toUpperCase()))];
  return ids.length === 1 ? ids[0] : ids.length ? false : null;
}
function createMultipart({ now = Date.now, allowAdjacent = false } = {}) {
  const pending = new Map();
  function accept(msg, source, freq) {
    if (msg.protocol !== 'FLEX' || !source || !freq) return msg;
    const d = parseFlexNext(msg.raw || '');
    if (!d || d.type !== 'ALN' || d.linkIncomplete) return msg;
    const f = frame(d.frame), t = now();
    if (!f) return msg;
    for (const [k,v] of pending) if (t-v.at > 5000) pending.delete(k);
    const key = JSON.stringify([source, freq, String(msg.capcode), d.addressFlags, d.memberCodes.slice().sort(), d.format, d.mode, f.phase]);
    const text = String(msg.message || ''), part = PART.exec(text);
    const previous = pending.get(key);
    if (!part) { pending.delete(key); return msg; }
    const body = text.slice(0,part.index);
    const id = incident(body);
    const clean = !BAD.test(body) && body.length > 8 && id !== false;
    if (part[1] === '1') {
      // Two competing first parts make the sequence ambiguous. Do not pair either.
      if (previous) pending.set(key,{at:t, ambiguous:true});
      else if (clean && HEADER.test(body)) {
        const context = parseFenz(body);
        if (context?.type && !context.nonIncident) pending.set(key,{at:t,body,id,frame:f,raw:msg.raw});
      }
      while (pending.size > 512) pending.delete(pending.keys().next().value);
      return {...msg,multipart_status:'partial'};
    }
    pending.delete(key);
    const delta = previous?.frame ? (f.n - previous.frame.n + 1920)%1920 : 0;
    const shared = previous?.id && id && previous.id === id;
    // Inference is opt-in. It requires the very next frame, same phase, within
    // five seconds, an identifiable dispatch header then a single incident ID,
    // and no new dispatch header in the second part.
    const adjacent = allowAdjacent && previous && !previous.id && id && delta === 1 && !HEADER.test(body);
    if (!clean || !previous || previous.ambiguous || !delta || delta > 3 ||
        (previous.id && id && previous.id !== id) || (!shared && !adjacent)) {
      return {...msg,multipart_status:'partial'};
    }
    const combined = previous.body + ' ' + body;
    return {...msg,message:combined,raw:previous.raw+'\n'+msg.raw,
      multipart_status:shared?'verified':'inferred'};
  }
  return {accept,clear:()=>pending.clear()};
}
module.exports = {createMultipart};
