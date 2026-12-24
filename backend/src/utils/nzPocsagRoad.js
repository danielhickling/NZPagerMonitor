'use strict';
const ROAD = /^(?:[\p{L}][\p{L}\p{M}'’.-]*\s+){1,12}(?:RD|ROAD|ST|STREET|AV|AVE|AVENUE|DR|DRIVE|LN|LANE|PL|PLACE|CR|CRES|CRESCENT|TCE|TERRACE|CT|COURT|WAY|HWY|HIGHWAY|CL|CLOSE|GR|GROVE|PDE|PARADE|RISE|TRACK|WALK|GLD|GLADE|LINE)\s+[\p{L}][\p{L}\p{M}'’ .-]{1,100}$/iu;
function parsePocsagRoad(text) {
  const raw = String(text || '');
  if (/[\x00-\x1f\x7f\uFFFD]|<[A-Z]{2,5}>/.test(raw)) return null;
  const m = /\bFlat\s*\/\s*Unit\s*:\s*\/\s*([^/&#]+)$/i.exec(raw);
  const q = m?.[1]?.trim().replace(/\s+/g,' ');
  if (!q || !ROAD.test(q) || /\b(?:STATE HIGHWAY|SH|MOTORWAY|ON[- ]RAMP|OFF[- ]RAMP)\b/i.test(q)) return null;
  return q.replace(/\bGLD(?=\s)/i,'GLADE');
}
module.exports = {parsePocsagRoad};
