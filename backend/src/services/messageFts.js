'use strict';

// FTS5 external-content tables must delete the OLD indexed values, not just
// a rowid. Text replacements (e.g. clearer retransmissions) must also update
// the index. A normal PRAGMA integrity_check alone does not check that the
// external content and FTS index agree.
const TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS alnz_messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, message, capcode, alias)
  VALUES ('delete', old.id, old.message, old.capcode, old.alias);
END;
CREATE TRIGGER IF NOT EXISTS alnz_messages_au AFTER UPDATE OF message, capcode, alias ON messages
WHEN old.message IS NOT new.message OR old.capcode IS NOT new.capcode OR old.alias IS NOT new.alias
BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, message, capcode, alias)
  VALUES ('delete', old.id, old.message, old.capcode, old.alias);
  INSERT INTO messages_fts(rowid, message, capcode, alias)
  VALUES (new.id, new.message, new.capcode, new.alias);
END;`;

function check(db) {
  db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES ('integrity-check', 1)");
}
function isCorruption(error) {
  return /^SQLITE_CORRUPT(?:_|$)/.test(error?.code || '') ||
    (Number.isInteger(error?.errcode) && (error.errcode & 255) === 11);
}
function repairIfNeeded(db) {
  try { check(db); return false; }
  catch (error) {
    if (!isCorruption(error)) throw error;
    db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')");
    check(db);
    return true;
  }
}
function initializeMessageFts(db) {
  return db.transaction(() => {
    db.exec(TRIGGERS);
    return repairIfNeeded(db);
  })();
}
// Called on the live database only. Keep the AUTOINCREMENT sequence,
// settings, aliases, accounts, and archive intact. If the repair or delete
// fails, SQLite rolls the complete transaction back.
function purgeAllMessages(db) {
  return db.transaction(() => {
    repairIfNeeded(db);
    const result = db.prepare('DELETE FROM messages').run();
    check(db);
    return Number(result.changes);
  })();
}
function purgeBefore(db, cutoff) {
  return db.transaction(() => {
    repairIfNeeded(db);
    const result = db.prepare('DELETE FROM messages WHERE timestamp < ?').run(cutoff);
    check(db);
    return Number(result.changes);
  })();
}
module.exports = { initializeMessageFts, repairIfNeeded, purgeAllMessages, purgeBefore };
