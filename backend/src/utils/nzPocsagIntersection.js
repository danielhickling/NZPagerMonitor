'use strict';

// Separate, conservative NZ ambulance intersection parser. No guessed house
// numbers; no edits to the original pager message or FENZ parser.
const TYPES = {
  RD:'ROAD', ROAD:'ROAD', ST:'STREET', STREET:'STREET', AV:'AVENUE', AVE:'AVENUE', AVENUE:'AVENUE',
  DR:'DRIVE', DRIVE:'DRIVE', LA:'LANE', LN:'LANE', LANE:'LANE', PL:'PLACE', PLACE:'PLACE',
  CR:'CRESCENT', CRES:'CRESCENT', CRESCENT:'CRESCENT', TCE:'TERRACE', TER:'TERRACE', TERRACE:'TERRACE',
  CT:'COURT', COURT:'COURT', WAY:'WAY', HWY:'HIGHWAY', HIGHWAY:'HIGHWAY', BLVD:'BOULEVARD',
  BOULEVARD:'BOULEVARD', CL:'CLOSE', CLOSE:'CLOSE', GR:'GROVE', GROVE:'GROVE', PDE:'PARADE',
  PARADE:'PARADE', SQ:'SQUARE', SQUARE:'SQUARE', CIR:'CIRCLE', CIRCLE:'CIRCLE', MW:'MOTORWAY',
  MWY:'MOTORWAY', MTWY:'MOTORWAY', MOTORWAY:'MOTORWAY', EXPRESSWAY:'EXPRESSWAY', RISE:'RISE',
  TRACK:'TRACK', WALK:'WALK', QUAY:'QUAY', ESPLANADE:'ESPLANADE', MEWS:'MEWS', LOOP:'LOOP',
  GLD:'GLADE', GLADE:'GLADE', LINE:'LINE'
};
const DIRECTIONS = { N:'NORTH', S:'SOUTH', E:'EAST', W:'WEST', NORTH:'NORTH', SOUTH:'SOUTH', EAST:'EAST', WEST:'WEST' };
const names = /^[\p{L}][\p{L}\p{M}'’ .-]*$/u;
// Keep route numbers explicit; do not treat a house number as a highway.
const highway = /^(?:SH\s*|STATE\s+HIGHWAY\s+)([1-9]\d{0,2}[A-Z]?)$/i;
const highwayStart = /^(?:SH(?=\s|\d|$)|STATE\s+HIGHWAY(?=\s|\d|$))/i;
function tidy(s) { return s.trim().replace(/\s+/g,' '); }
function canonicalRoad(text) {
  if (text.length>120) return null;
  const clean = tidy(text).toUpperCase();
  const route = highway.exec(clean);
  if (route) return 'STATE HIGHWAY ' + route[1];
  if (highwayStart.test(clean)) return null;
  if (!names.test(text)) return null;
  const words = clean.split(' ');
  const direction = words.length >= 3 && DIRECTIONS[words.at(-1)] && TYPES[words.at(-2)] ? DIRECTIONS[words.pop()] : '';
  const type = TYPES[words.pop()];
  if (!words.length || !type) return null;
  return [...words,type,...(direction ? [direction] : [])].join(' ');
}
function isIntersectionPage(text) {
  const value=/\bFlat\s*\/\s*Unit\s*:\s*([^\r\n]*)/i.exec(String(text || ''))?.[1];
  if (value==null) return false;
  const body=value.trim().replace(/^\/\s*/,'');
  // Do not confuse the separator in /31 or A /24 with a road junction.
  const i=body.search(/[&/]/);
  if (i<0) return false;
  const left=body.slice(0,i).trim(), right=body.slice(i+1).trim();
  return ((names.test(left) && /\s/.test(left)) || highwayStart.test(left)) && !/^\d/.test(right);
}
function parsePocsagIntersections(text) {
  const source=String(text || '');
  if (!isIntersectionPage(source)) return null; // ordinary numbered-address path
  if (source.length>2048 || /[\x00-\x1f\x7f\uFFFD]|<[A-Z]{2,5}>/i.test(source)) return [];
  const field=/\bFlat\s*\/\s*Unit\s*:\s*(.+)$/i.exec(source);
  if (!field) return [];
  const body=field[1].trim().replace(/^\/\s*/,'').replace(/[.,]\s*$/,'');
  const pair=body.split(/\s*[&/]\s*/).map(tidy);
  if (pair.length!==2 || !pair.every(Boolean)) return [];
  const first=canonicalRoad(pair[0]);
  if (!first) return [];
  // Narrow observed suffix-loss/join repair, strictly at the final locality.
  // Do not invent generic S -> STREET repairs or split arbitrary locality words.
  const right=pair[1].replace(/\b(?:S|ST)CHRISTCHURCH\s+CENTRAL$/i,'ST CHRISTCHURCH CENTRAL');
  if (right.length>245) return [];
  const parts=right.split(' ');
  const candidates=[];
  let sawSuffix=Boolean(canonicalRoad(right));
  for (let i=1;i<parts.length;i++) {
    const second=canonicalRoad(parts.slice(0,i).join(' '));
    if (second) sawSuffix=true;
    const locality=parts.slice(i).join(' ').toUpperCase();
    if (!second || first===second || !names.test(locality) || locality.length>120) continue;
    candidates.push({roads:[first,second],locality});
    if (candidates.length>6) return [];
  }
  // A missing suffix is not permission to guess a street. Send bounded
  // stem/locality splits for exact road-name and junction validation in LINZ.
  if (sawSuffix || highwayStart.test(right)) return candidates;
  for (let i=1;i<parts.length;i++) {
    const stem=parts.slice(0,i).join(' ').toUpperCase();
    const locality=parts.slice(i).join(' ').toUpperCase();
    if (!names.test(stem) || !names.test(locality) || stem.length>120 || locality.length>120) continue;
    candidates.push({roads:[first,stem],locality,missingSuffix:true});
    if (candidates.length>6) return [];
  }
  return candidates;
}
module.exports={isIntersectionPage,parsePocsagIntersections};
