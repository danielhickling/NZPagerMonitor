'use strict';
// NZ FLEX FENZ parser. All other protocols/countries retain their original path.
const path = require('node:path');
const { execFile } = require('node:child_process');
const EVENT = /^(FIREALM|FIRETEST|SPRNKLR|MVCHEVY|MVCRESC|LINERESC|WATRESC|HAZFLAM|LONEWRK|FIR2POL|FIR2AMB|POL2FIR|AMB2FIR|BURNOFF|EXERCISE|MCDEM|MEDFR|HAZGAS|STRU|SHIP|VEG|RESC|HAZ|AIRL|AIRH|MVC|MVCR|MCV|NAT[123]?|ALARM|USAR|TEVAC|ADV|FUM|NOT|MED|MIN|NE)\b/i;
const PREFIX = /^\s*\(\s*[A-Z0-9]{3,18}\d[A-Z0-9]*(?:\s*,\s*[A-Z0-9]{3,18}\d[A-Z0-9]*)*\s*\)\s*/i;
const FENZ_ID = /#F\d{7}(?![A-Z0-9])/i;
const XY = /\(\s*x(-?\d{8,10})\s+y(-?\d{8,10})\s*\)/gi;
const CTRL = /[\x00-\x08\x0b-\x1f\x7f\uFFFD]/;
const NO_MAP = new Set(['FIRETEST','EXERCISE','TEVAC','NE','ADV','FUM','BURNOFF','NOT','MCDEM','FIR2POL','FIR2AMB','POL2FIR','AMB2FIR']);
const TYPE = /\b(?:RD|ROAD|ST|STREET|AV|AVE|AVENUE|DR|DRIVE|LA|LN|LANE|PL|PLACE|CR|CRES|CRESCENT|TCE|TER|TERRACE|CT|COURT|WAY|HWY|HIGHWAY|BLVD|BOULEVARD|CL|CLOSE|GR|GROVE|PDE|PARADE|SQ|SQUARE|CIR|CIRCLE|MW|MWY|MTWY|MOTORWAY|EXPRESSWAY|RISE|TRACK|WALK|QUAY|ESPLANADE|MEWS|LOOP|GLD|GLADE|LINE|CIRCUIT|CRT|CRESC|TERR|PKWY|PARKWAY)\s+\S/i;
const HIGHWAY = /\b(?:SH|STATE HIGHWAY)\s*\d+[A-Z]?\s+\S/i;
const NUMBER = /(?:^|\s)((?:[A-Z0-9]+\/)?\d+[A-Z]?(?:-\d+[A-Z]?)?)(?=\s+[A-Z0-9])/gi;
const tidy = s => s.trim().replace(/\s+/g,' ');
function normalise(s) {
  return tidy(s.replace(/\\/g,'/').replace(/\s*[-–—]\s*(?=\d)/g,'-')
    .replace(/\bLA(?=\s)/gi,'LANE').replace(/\b(?:MWY|MW)(?=\s)/gi,'MOTORWAY')
    .replace(/\bGLD(?=\s|$)/gi,'GLADE')
    .replace(/\bCRT(?=\s|$)/gi,'COURT').replace(/\bCRESC(?=\s|$)/gi,'CRESCENT')
    .replace(/\bTERR(?=\s|$)/gi,'TERRACE').replace(/\bPKWY(?=\s|$)/gi,'PARKWAY'));
}
function roadLike(s) { return TYPE.test(s) || HIGHWAY.test(s); }
function variants(s) {
  const expanded = s.replace(/\bSH\s*(\d+[A-Z]?)\b/gi,'STATE HIGHWAY $1');
  return expanded === s ? [s] : [expanded,s];
}
function candidatesFor(segment) {
  const s = normalise(segment);
  if (!s || CTRL.test(s) || !roadLike(s)) return { addresses:[], roads:[] };
  const unknown = /\bUNKN\s*\d+\s+/i.exec(s);
  if (unknown) {
    const road = s.slice(unknown.index+unknown[0].length);
    return roadLike(road) ? {addresses:[],roads:variants(road)} : {addresses:[],roads:[]};
  }
  // Rightmost genuine number is often the explicitly repeated street address after a building name.
  // Do not treat the number inside "SH 2" as a house number.
  const found = [...s.matchAll(NUMBER)].filter(m => {
    const start = m.index + m[0].indexOf(m[1]);
    const preceding = s.slice(0,start).trim();
    return !/\b(?:SH|STATE HIGHWAY)\s*$/i.test(preceding) &&
      !/\b(?:BLOCK|LEVEL|FLOOR|ROOM|UNIT|BOX)\s*$/i.test(preceding);
  }).map(m => s.slice(m.index + m[0].indexOf(m[1]))).filter(q => roadLike(q));
  const addresses = [...new Set(found.reverse().flatMap(variants))].slice(0,4);
  // No fabricated house number; a road-only query is solely a coordinate corroboration hint.
  let roads = [];
  if (!addresses.length) {
    const highway = /\b(?:SH|STATE HIGHWAY)\s*\d+[A-Z]?\s+/i.exec(s);
    roads = variants(highway ? s.slice(highway.index) : s);
  }
  return {addresses, roads};
}
function parseFenz(text) {
  const source = String(text || '');
  let rest = source.trim(), header = PREFIX.exec(rest);
  // Communications-centre dispatches may start directly with the event type.
  // Require an explicit mapped event and exactly one complete FENZ ID, with
  // no visible corruption or multipart marker, before accepting this form.
  const bareEvent = !header && EVENT.exec(rest);
  const bareHeader = Boolean(bareEvent && !NO_MAP.has(bareEvent[1].toUpperCase()) &&
    (source.match(/#F\d{7}(?![A-Z0-9])/gi) || []).length === 1 &&
    !CTRL.test(source) && !/<[A-Z]{2,5}>/i.test(source) &&
    !/\(\s*Part\s+\d+\s+of\s+\d+\)/i.test(source));
  if (header) rest = rest.slice(header[0].length);
  else if (!bareHeader) {
    const n = /^.{0,120}?\bNOTIFICATION\s*:\s*/i.exec(rest);
    if (!n || (!FENZ_ID.test(source) && !/^(?:ON CALL|CFO|VSO|DOC NATIONAL)\b/i.test(rest))) {
      // Explicit FENZ multipart continuations do not include safe independent address context.
      if (FENZ_ID.test(source) && /\(Part\s+\d+\s+of\s+\d+\)/i.test(source)) {
        return {type:null,incident:FENZ_ID.exec(source)[0].toUpperCase(),crosses:[],xy:null,addresses:[],roads:[],nonIncident:false};
      }
      return null;
    }
    rest = rest.slice(n[0].length).replace(/^.{0,100}?\bRESPONDING TO\s+/i,'');
  }
  const event = EVENT.exec(rest);
  if (!event) return null; // non-FENZ FLEX unchanged
  const type = event[1].toUpperCase();
  const incident = FENZ_ID.exec(source)?.[0].toUpperCase() || null;
  const crosses = /\(\s*XStr\s+([^()\r\n]+)\)/i.exec(source)?.[1].split('/').map(tidy).filter(Boolean) || [];
  const coords = [...source.matchAll(XY)];
  const xy = process.env.ALNZ_FENZ_XY !== 'false' && coords.length === 1 ? [Number(coords[0][1]),Number(coords[0][2])] : null;
  rest = rest.slice(event[0].length).replace(/^\s*\.\s*/, '').trim();
  // Only known, leading alarm metadata is removed. The raw message is never altered.
  rest = rest.replace(/^(?:\s*\(\s*(?:Alarm Type|Box)\b[^()\r\n]*\)\s*)+/i,'').trim();
  const stop = rest.search(/\(\s*(?:XStr\b|x[-\d]|Part\s+\d+\s+of\s+\d+)|#F\d|\bDSA\s*:/i);
  const area = stop < 0 ? rest : rest.slice(0,stop);
  let candidates = {addresses:[],roads:[]};
  // Building name may be a separate clause; examine at most the first two clauses.
  // Stop at the first credible road/address. Never search the incident narrative after it.
  for (const segment of area.split(/\.\s*|[\r\n]+/).slice(0,2)) {
    if (CTRL.test(segment)) break;
    const t = candidatesFor(segment);
    if (t.addresses.length || t.roads.length) { candidates=t; break; }
  }
  const truncated = /\(Part\s+\d+\s+of\s+\d+\)/i.test(source);
  // A partial page without a completed address clause is not safe to infer.
  if (truncated && stop >= 0 && /\(Part/i.test(rest.slice(stop)) && !/\.\s*$/.test(area) && !/\(\s*XStr/i.test(source)) {
    candidates = {addresses:[],roads:[]};
  }
  // Revision 003: a complete pair of named cross streets in a locality-only
  // message can corroborate embedded XY or resolve a unique offline junction.
  // Never rescue a failed numbered-address or road-only match.
  let intersection = null;
  const crossRaw = /\(\s*XStr\s+([^()\r\n]+)\)/i.exec(source)?.[1];
  const pair = crossRaw?.split('/').map(tidy) || [];
  const locality = tidy(area.trim().replace(/\.\s*$/, ''));
  const namedRoad = r => r.length <= 120 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’ .-]*\s(?:RD|ROAD|ST|STREET|AV|AVE|AVENUE|DR|DRIVE|LA|LN|LANE|PL|PLACE|CR|CRES|CRESCENT|TCE|TER|TERRACE|CT|COURT|WAY|HWY|HIGHWAY|BLVD|BOULEVARD|CL|CLOSE|GR|GROVE|PDE|PARADE|SQ|SQUARE|CIR|CIRCLE|MW|MWY|MTWY|MOTORWAY|EXPRESSWAY|RISE|TRACK|WALK|QUAY|ESPLANADE|MEWS|LOOP|GLD|GLADE|LINE|CIRCUIT|CRT|CRESC|TERR|PKWY|PARKWAY)(?:\s(?:N|S|E|W|NORTH|SOUTH|EAST|WEST))?$/iu.test(r);
  const hasMalformedXY = coords.length > 1 || (coords.length === 0 && /\(\s*x(?=[-\d])/i.test(source));
  if ((header || bareHeader) && incident && !hasMalformedXY && !truncated && !NO_MAP.has(type) &&
      !CTRL.test(source) && !candidates.addresses.length && !candidates.roads.length &&
      stop >= 0 && /^\(\s*XStr\b/i.test(rest.slice(stop)) &&
      /^[\p{L}][\p{L}\p{M}'’ -]{1,119}$/u.test(locality) &&
      pair.length === 2 && pair.every(namedRoad) &&
      normalise(pair[0]).toUpperCase() !== normalise(pair[1]).toUpperCase()) {
    intersection = {roads:pair.map(normalise), locality};
  }
  // Optional street reference (not an incident address). Never substitute a
  // house number when a numbered address, intersection, or XY was supplied.
  const allowRoadReference = process.env.ALNZ_FENZ_ROAD_REFERENCE !== 'false' &&
    Boolean(header || incident) && !NO_MAP.has(type) && !CTRL.test(source) &&
    !/<[A-Z]{2,5}>/.test(source) && !truncated && !hasMalformedXY &&
    coords.length === 0 && !intersection && !candidates.addresses.length &&
    candidates.roads.length > 0 && candidates.roads.every(road =>
      !/\b(?:SH|STATE HIGHWAY|MOTORWAY|MWY|ON[- ]RAMP|OFF[- ]RAMP)\b/i.test(road));
  return {type,incident,crosses,xy,...candidates, ...(intersection ? {intersection} : {}),
    ...(allowRoadReference ? {allowRoadReference:true} : {}), nonIncident:NO_MAP.has(type)};
}
const root = path.resolve(__dirname,'../../data/linz');
let active=0;
const queue=[];
// Recent validated XY for an identical incident and intersection only.
// In-memory, bounded to 512 entries and 30 minutes. Never reuse a guessed junction.
const verifiedIncidentPoints=new Map();
const incidentPointTtl=30*60*1000;
function incidentKey(context) {
  const i=context.intersection;
  if (!context.incident || !i) return null;
  return JSON.stringify([context.incident, i.roads.map(x=>tidy(x).toUpperCase()).sort(), tidy(i.locality).toUpperCase()]);
}
function saveVerifiedPoint(key, result) {
  if (!key || result?.provider !== 'fenz_xy_cross_streets_validated') return;
  const now=Date.now();
  for (const [k,v] of verifiedIncidentPoints) if (now-v.at>incidentPointTtl) verifiedIncidentPoints.delete(k);
  verifiedIncidentPoints.delete(key);
  verifiedIncidentPoints.set(key,{at:now,result});
  while (verifiedIncidentPoints.size>512) verifiedIncidentPoints.delete(verifiedIncidentPoints.keys().next().value);
}
function recentVerifiedPoint(key) {
  const found=verifiedIncidentPoints.get(key);
  if (!found) return null;
  if (Date.now()-found.at>incidentPointTtl) { verifiedIncidentPoints.delete(key); return null; }
  return {...found.result,provider:'fenz_xy_incident_reuse'};
}
function drain() {
  while(active < 2 && queue.length) {
    const { context, resolve }=queue.shift(); active++;
    const child=execFile('/usr/bin/python3',[path.join(root,'nz_fenz_geocode.py'),path.join(root,'nz_addresses.db')],{
      timeout:8000,maxBuffer:65536,killSignal:'SIGKILL',encoding:'utf8'
    },(error,stdout)=>{
      let result=null;
      if (!error) {
        try {
          const r=JSON.parse(stdout);
          if(r && Number.isFinite(r.lat) && Number.isFinite(r.lng)) result=r;
        } catch (_) {}
      }
      const key=incidentKey(context);
      if (result) saveVerifiedPoint(key,result);
      // Respect the XY opt-out. Do not override an explicit XY or a road-index
      // match; prior verified XY is only a fallback when no junction resolves.
      if (!error && !result && key && !context.xy &&
          process.env.ALNZ_FENZ_XY !== 'false' &&
          process.env.ALNZ_FENZ_INCIDENT_REUSE !== 'false') result=recentVerifiedPoint(key);
      active--; resolve(result); drain();
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(context),'utf8');
  }
}
function geocodeFenz(context) {
  if (!context || (!context.addresses.length && !(context.xy && context.roads.length) && !context.intersection && !context.allowRoadReference) || queue.length >=64) return Promise.resolve(null);
  return new Promise(resolve=>{queue.push({context,resolve});drain();});
}
module.exports={parseFenz,geocodeFenz};
