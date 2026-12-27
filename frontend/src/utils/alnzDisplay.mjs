// ALNZ frontend revision 001. Display only; never writes to the server.
export const protocolOptions = [
  ['all', 'All protocols'], ['flex', 'FLEX only'], ['pocsag', 'All POCSAG'],
  ['512', 'POCSAG 512'], ['1200', 'POCSAG 1200'], ['2400', 'POCSAG 2400'],
];
export const mapModeOptions = [
  ['all', 'All incident markers'], ['capcode', 'Latest incident per RIC/CAP code'],
  ['incident', 'One marker per incident reference'],
];
export const mapAgeOptions = [
  ['site', 'Site setting'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'],
  ['120', '2 hours'], ['360', '6 hours'], ['720', '12 hours'], ['1440', '24 hours'],
];
export function readPreference(key, options, fallback) {
  try {
    const value = localStorage.getItem(key);
    return options.some(([id]) => id === value) ? value : fallback;
  } catch { return fallback; }
}
export function writePreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private browser/storage disabled */ }
}
export function matchesProtocol(message, choice = 'all') {
  if (choice === 'all') return true;
  const protocol = String(message.protocol ?? '').toUpperCase().replace(/[ _-]/g, '');
  if (choice === 'flex') return protocol === 'FLEX' || protocol === 'FLEXNEXT' || /^FLEX[0-9]/.test(protocol);
  if (!protocol.startsWith('POCSAG')) return false;
  if (choice === 'pocsag') return true;
  const baud = protocol.match(/^POCSAG(512|1200|2400)$/)?.[1] ?? String(message.baud ?? '');
  return baud === choice;
}
export function isServerIntersection(message, countryCode) {
  if (String(countryCode).toLowerCase() !== 'nz' || !/^POCSAG(?:512|1200|2400)?$/i.test(String(message.protocol || ''))) return false;
  const value=/\bFlat\s*\/\s*Unit\s*:\s*([^\r\n]*)/i.exec(String(message.message || ''))?.[1];
  if (value==null) return false;
  const body=value.trim().replace(/^\/\s*/,'');
  const i=body.search(/[&/]/);
  if (i<0) return false;
  const left=body.slice(0,i).trim(), right=body.slice(i+1).trim();
  // Keep even malformed highway-shaped junctions on the offline server;
  // ordinary numbered and unit addresses are not intersections.
  const highwayStart=/^(?:SH(?=\s|\d|$)|STATE\s+HIGHWAY(?=\s|\d|$))/i;
  return ((/^[\p{L}][\p{L}\p{M}'’ .-]*$/u.test(left) && /\s/.test(left)) || highwayStart.test(left)) && !/^\d/.test(right);
}
// Unit addresses must stay on the server to retain the precision flag.
export function isServerUnitAddress(message, countryCode) {
  return String(countryCode).toLowerCase() === 'nz' &&
    /^POCSAG(?:512|1200|2400)?$/i.test(String(message.protocol || '')) &&
    /\bFlat\s*\/\s*Unit\s*:\s*\/?\s*[A-Z0-9]{1,12}\s*\/\s*\d+[A-Z]?\s+/i.test(String(message.message || ''));
}
export function approximateLocationLabel(message) {
  if(Number(message.location_approximate)===2)return 'AI-assisted LINZ match — verify location';
  return /^POCSAG(?:512|1200|2400)?$/i.test(String(message.protocol || ''))
    || /\b[A-Z0-9]{1,12}[\\/]\d+[A-Z]?\s/i.test(String(message.message||''))
    ? 'Approximate property location' : 'Approximate street reference';
}
export function hasCoordinates(m) {
  return m.lat != null && m.lng != null && m.lat !== '' && m.lng !== '' &&
    Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng)) &&
    Math.abs(Number(m.lat)) <= 90 && Math.abs(Number(m.lng)) <= 180;
}
export function mergeLocations(previous, incoming) {
  const rows = new Map(previous.map(m => [String(m.id), m]));
  for (const m of incoming) {
    if (m.id == null || !hasCoordinates(m)) continue;
    const key = String(m.id);
    const old = rows.get(key);
    // Retain identity on repeated history/WS snapshots when the record is unchanged.
    const next = { ...old, ...m, lat: Number(m.lat), lng: Number(m.lng) };
    if (!old || Object.keys(next).some(k => next[k] !== old[k])) rows.set(key, next);
  }
  const result = [...rows.values()];
  return result.length === previous.length && result.every((m, i) => m === previous[i]) ? previous : result;
}
function capcodeKey(m) {
  const c = String(m.capcode ?? '').trim();
  if (!c) return `message:${m.id}`;
  const normalized = /^\d+$/.test(c) ? c.replace(/^0+(?=\d)/, '') : c.toUpperCase();
  // Separate FLEX and POCSAG address spaces; merge duplicate receiver sources.
  const protocol = String(m.protocol ?? '').toUpperCase();
  const family = protocol.startsWith('FLEX') ? 'FLEX' : protocol.startsWith('POCSAG') ? 'POCSAG' : protocol;
  return `capcode:${family}:${normalized}`;
}
export function incidentKey(m) {
  // NZ incident references only. No reference => keep independent message.
  const match = String(m.message ?? '').match(/(?:^|\s|\.)#(F\d{7,})(?!\d)/i);
  return match ? `incident:${match[1].toUpperCase()}` : `message:${m.id}`;
}
export function visibleLocations(rows, { now, siteDays, age = 'site', mode = 'all', dateFrom = '', dateTo = '' }) {
  const historical = Boolean(dateFrom && dateTo);
  const minutes = age === 'site' ? Infinity : Number(age);
  const cutoff = now - Math.min(Number(siteDays) * 86400000, minutes * 60000);
  // Match date-only boundaries in browser local time. Explicit history overrides rolling expiry.
  const start = historical ? new Date(`${dateFrom}T00:00:00`).getTime() : cutoff;
  const end = historical ? new Date(`${dateTo}T00:00:00`) : null;
  if (end) end.setDate(end.getDate() + 1);
  const eligible = rows.filter(m => {
    const ts = Date.parse(m.timestamp);
    return hasCoordinates(m) && Number.isFinite(ts) && ts >= start && (end ? ts < end.getTime() : true);
  }).sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || Number(b.id) - Number(a.id));
  if (mode === 'all') return eligible;
  const seen = new Set();
  const preciseIncidents = mode === 'incident'
    ? new Set(eligible.filter(m => !m.location_approximate).map(incidentKey)) : new Set();
  return eligible.filter(m => {
    if (mode === 'incident' && m.location_approximate && preciseIncidents.has(incidentKey(m))) return false;
    const key = mode === 'capcode' ? capcodeKey(m) : incidentKey(m);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}
