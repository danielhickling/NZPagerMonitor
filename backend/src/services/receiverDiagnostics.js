'use strict';

// Aggregate decoder output, never message bodies, CAPCODEs or raw samples.
// Counts describe accepted parser output, not RF power, BER or verified good pages.
const HOUR = 3600000;
const RETENTION_HOURS = 168;
const MAX_KEYS = 256;
const MAX_PENDING = 512;
const COUNTS = ['decoded','empty','suspected_corrupt','multipart','deduped','stored','verified','inferred','failures','watchdogs'];
const BAD = /[\x00-\x08\x0b-\x1f\x7f\uFFFD]|<(?:SOH|ENQ|ACK|BEL|BS|HT|LF|VT|FF|CR|SO|SI|DLE|DC[1-4]|NAK|SYN|ETB|CAN|SUB|ESC|FS|GS|RS|US|DEL)>/i;
const hourOf = ms => Math.floor(ms / HOUR);
const short = (value, fallback = '') => typeof value === 'string' || typeof value === 'number' ? String(value).slice(0,128) : fallback;

function createDiagnostics({ now = Date.now } = {}) {
  const since = new Date(now()).toISOString();
  const sources = new Map();
  const pending = new Map();
  let db = null, timer = null, lastFlush = null, persistenceError = null, dropped = 0;
  const makeRow = (identity) => ({ source_id:identity[0],frequency:identity[1] || null,serial:identity[2] || null,protocol:identity[3],
    ...Object.fromEntries(COUNTS.map(k=>[k,0])),last_at:null });

  function record(identity, increments, decoded = false) {
    const key = JSON.stringify(identity);
    let lifetime = sources.get(key);
    if (!lifetime) {
      lifetime = makeRow(identity);
      if (sources.size >= MAX_KEYS) sources.delete(sources.keys().next().value);
      sources.set(key,lifetime);
    }
    let bucket;
    if (db) {
      const hour = hourOf(now());
      const hkey = JSON.stringify([hour,...identity]);
      bucket = pending.get(hkey);
      if (!bucket && pending.size < MAX_PENDING) {
        bucket = {...makeRow(identity),hour};
        pending.set(hkey,bucket);
      } else if (!bucket) dropped++;
    }
    if (decoded) {
      lifetime.last_at = new Date(now()).toISOString();
      if (bucket) bucket.last_at = lifetime.last_at;
    }
    const increment = (k, amount=1) => {
      if (!COUNTS.includes(k) || !Number.isSafeInteger(amount) || amount <= 0) return;
      lifetime[k] += amount;
      if (bucket) bucket[k] += amount;
    };
    for (const [k, amount] of Object.entries(increments)) increment(k,amount);
    return { increment };
  }

  function recordDecoded(msg, id, freq, serial) {
    const message = String(msg.message || '');
    return record([short(id,'sdr') || 'sdr',short(freq),short(serial),short(msg.protocol,'unknown') || 'unknown'],{
      decoded:1,empty:message.trim()?0:1,suspected_corrupt:BAD.test(message)?1:0,
      multipart:/\(Part\s+\d+\s+of\s+\d+\)/i.test(message)?1:0,
    },true);
  }

  // Pipeline health events form their own protocol bucket, so decoder totals
  // remain independent of restart/error events. Multiple failure events may
  // correspond to one restart; do not label these as restart counts.
  function recordFailure(id, freq, serial, watchdog = false) {
    record([short(id,'sdr') || 'sdr',short(freq),short(serial),'PIPELINE'],{failures:1,watchdogs:watchdog?1:0});
  }

  function flush() {
    if (!db) return false;
    let begun = false;
    try {
      const oldest = hourOf(now()) - RETENTION_HOURS + 1;
      db.exec('BEGIN IMMEDIATE'); begun = true;
      const columns = COUNTS.join(',');
      const update = COUNTS.map(k=>`${k}=${k}+excluded.${k}`).join(',');
      const stmt = db.prepare(`INSERT INTO receiver_hourly (hour,source_id,frequency,serial,protocol,${columns},last_at)
        VALUES (?,?,?,?,?,${COUNTS.map(()=>'?').join(',')},?)
        ON CONFLICT(hour,source_id,frequency,serial,protocol) DO UPDATE SET ${update},
          last_at=CASE WHEN excluded.last_at IS NULL THEN last_at WHEN last_at IS NULL THEN excluded.last_at ELSE max(last_at,excluded.last_at) END`);
      for (const row of pending.values()) if (row.hour >= oldest) {
        stmt.run(row.hour,row.source_id,row.frequency||'',row.serial||'',row.protocol,...COUNTS.map(k=>row[k]),row.last_at);
      }
      db.prepare('DELETE FROM receiver_hourly WHERE hour < ?').run(oldest);
      // Bound even a hostile or misconfigured remote source's cardinality.
      db.exec('DELETE FROM receiver_hourly WHERE rowid IN (SELECT rowid FROM receiver_hourly ORDER BY hour DESC,rowid DESC LIMIT -1 OFFSET 50000)');
      db.exec('COMMIT'); begun = false;
      pending.clear();
      persistenceError = null;
      lastFlush = new Date(now()).toISOString();
      return true;
    } catch (_) {
      if (begun) try { db.exec('ROLLBACK'); } catch (_) {}
      // Do not stop reception if a diagnostic write fails. Retain bounded
      // pending rows for the next attempt, and expose the degraded state.
      persistenceError = 'Diagnostic persistence unavailable; counts may be incomplete.';
      return false;
    }
  }

  function start(database, { intervalMs = 30000 } = {}) {
    if (db) return true;
    try {
      database.exec(`CREATE TABLE IF NOT EXISTS receiver_hourly (
        hour INTEGER NOT NULL, source_id TEXT NOT NULL, frequency TEXT NOT NULL,
        serial TEXT NOT NULL, protocol TEXT NOT NULL,
        ${COUNTS.map(k=>`${k} INTEGER NOT NULL DEFAULT 0`).join(',')},
        last_at TEXT, PRIMARY KEY(hour,source_id,frequency,serial,protocol)
      )`);
      db = database;
      flush();
      timer = setInterval(flush,intervalMs);
      timer.unref?.();
      return true;
    } catch (_) {
      persistenceError = 'Could not initialise receiver diagnostics storage.';
      return false;
    }
  }
  function stop() { if (timer) clearInterval(timer); timer = null; flush(); db = null; }

  function snapshot() { return {since,rows:[...sources.values()].map(s=>({...s}))}; }

  function history(hours=24) {
    hours = hours === 168 ? 168 : 24;
    const end = hourOf(now()), startHour = end - hours + 1;
    const base = {since,hours,start:new Date(startHour*HOUR).toISOString(),currentHour:new Date(end*HOUR).toISOString(),
      lastFlush,persistenceError,dropped,rows:[],hourly:[]};
    if (!db) return {...base,persistenceError:persistenceError || 'Diagnostic persistence is not active.'};
    // Includes updates through the last successful flush. Read-only until the
    // background flush; opening the dashboard does not write to the DB.
    try {
      const sums = COUNTS.map(k=>`SUM(${k}) AS ${k}`).join(',');
      const rows = db.prepare(`SELECT source_id,frequency,serial,protocol,${sums},MAX(last_at) AS last_at
        FROM receiver_hourly WHERE hour BETWEEN ? AND ? GROUP BY source_id,frequency,serial,protocol
        ORDER BY SUM(decoded) DESC,source_id,protocol LIMIT 257`).all(startHour,end);
      const hourly = db.prepare(`SELECT hour,${sums} FROM receiver_hourly WHERE hour BETWEEN ? AND ? GROUP BY hour ORDER BY hour`).all(startHour,end);
      return {...base,rows:rows.slice(0,256),truncated:rows.length>256,
        hourly:hourly.map(r=>({...r,hour:new Date(r.hour*HOUR).toISOString()}))};
    } catch (_) {
      return {...base,persistenceError:'Could not read receiver diagnostic history.'};
    }
  }
  return {recordDecoded,recordFailure,start,stop,flush,snapshot,history};
}

const diagnostics = createDiagnostics();
module.exports = {createDiagnostics,recordDecoded:diagnostics.recordDecoded,recordFailure:diagnostics.recordFailure,
  startDiagnostics:diagnostics.start,stopDiagnostics:diagnostics.stop,
  getReceiverDiagnostics:diagnostics.snapshot,getReceiverHistory:diagnostics.history};
