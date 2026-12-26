'use strict';

function saveResolvedLocation(db, id, expectedMessage, result) {
  // Existing integer column: 0 resolved, 1 deterministic road/property
  // reference, 2 unverified local-AI-assisted LINZ match. No schema change.
  const approximate = result.provider==='linz_local_ai' ? 2 : ['linz_road_reference','linz_unit_reference'].includes(result.provider) ? 1 : 0;
  // Do not revive deleted/edited messages or replace a precise/manual pin
  // with an approximate location reference.
  const changed = db.prepare(`
    UPDATE messages SET lat=?, lng=?, location_approximate=?
    WHERE id=? AND message IS ?
      AND (?=0 OR lat IS NULL OR lng IS NULL OR (?=1 AND location_approximate<>0))
  `).run(result.lat, result.lng, approximate, id, expectedMessage, approximate, approximate).changes;
  return changed ? { lat: result.lat, lng: result.lng, location_approximate: approximate } : null;
}

function updateDecodedMessage(db, id, message, raw, identity) {
  // A revised text must not retain an approximate reference location from the old
  // version. Existing precise/manual coordinates retain upstream behavior.
  const provenance = identity ? ', client_id=?, receiver_serial=?, frequency=?, multipart_status=?' : '';
  const expected = identity ? ' AND protocol IS ? AND funcbits IS ?' : '';
  return db.prepare(`
    UPDATE messages SET message=?, raw=?,
      lat=CASE WHEN location_approximate<>0 AND message IS NOT ? THEN NULL ELSE lat END,
      lng=CASE WHEN location_approximate<>0 AND message IS NOT ? THEN NULL ELSE lng END,
      location_approximate=CASE WHEN message IS NOT ? THEN 0 ELSE location_approximate END
    ${provenance}
    WHERE id=?${expected} RETURNING lat, lng, location_approximate
  `).get(message, raw, message, message, message,
    ...(identity ? [identity.client_id ?? null, identity.receiver_serial ?? null, identity.frequency ?? null, identity.multipart_status ?? null] : []),
    id, ...(identity ? [identity.protocol, identity.funcbits ?? null] : []));
}
module.exports = { saveResolvedLocation, updateDecodedMessage };
