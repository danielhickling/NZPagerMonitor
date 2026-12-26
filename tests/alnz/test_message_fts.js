'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { initializeMessageFts, purgeAllMessages, purgeBefore } = require('../../backend/src/services/messageFts');

// The Pi runs Node 20 / better-sqlite3; development Node 24 can use its
// built-in SQLite if npm dependencies are not installed.
function fixture(archive = false) {
  let db;
  try { const DB = require(process.env.ALNZ_TEST_SQLITE_MODULE || '../../backend/node_modules/better-sqlite3'); db = new DB(':memory:'); }
  catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e;
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(':memory:');
    db.transaction = fn => (...args) => {
      db.exec('BEGIN');
      try { const v = fn(...args); db.exec('COMMIT'); return v; }
      catch (err) { try { db.exec('ROLLBACK'); } catch (_) {} throw err; }
    };
  }
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT, capcode TEXT, alias TEXT, timestamp TEXT, raw TEXT, lat REAL, lng REAL, location_approximate INTEGER DEFAULT 0);
    CREATE TABLE notes(id INTEGER PRIMARY KEY, message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE);
    CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO settings VALUES('configuration','preserve me');
    CREATE VIRTUAL TABLE messages_fts USING fts5(message,capcode,alias,content='messages',content_rowid='id');
    CREATE TRIGGER ${archive?'arch_ai':'messages_ai'} AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid,message,capcode,alias) VALUES(new.id,new.message,new.capcode,new.alias);
    END;
  `);
  return db;
}
function count(db, query) { return Number(db.prepare(query).get().n); }
function search(db, text) {
  return db.prepare('SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?').all(text).map(r=>Number(r.rowid));
}
function add(db, text, timestamp='2026-12-23T00:00:00.000Z') {
  return Number(db.prepare("INSERT INTO messages(message,capcode,alias,timestamp) VALUES(?,'123','UNIT',?)").run(text,timestamp).lastInsertRowid);
}
for (const archive of [false,true]) {
  test(`${archive?'archive':'live'} FTS external-content repair, update and delete`, () => {
    const db=fixture(archive);
    const id=add(db,'original');
    db.prepare("UPDATE messages SET message='retransmission' WHERE id=?").run(id);
    assert.deepEqual(search(db,'original'),[id]); // reproduce stale index
    assert.equal(initializeMessageFts(db),true);
    assert.deepEqual(search(db,'original'),[]);
    assert.deepEqual(search(db,'retransmission'),[id]);
    assert.equal(initializeMessageFts(db),false);
    db.prepare("UPDATE messages SET message='clearer', alias='REVISED' WHERE id=?").run(id);
    assert.deepEqual(search(db,'retransmission'),[]);
    assert.deepEqual(search(db,'clearer'),[id]);
    assert.deepEqual(search(db,'REVISED'),[id]);
    db.prepare('DELETE FROM messages WHERE id=?').run(id);
    assert.deepEqual(search(db,'clearer'),[]);
    assert.deepEqual(search(db,'REVISED'),[]);
    assert.equal(initializeMessageFts(db),false);
    db.close();
  });
}
test('purge all repairs pre-existing mismatch and retains unrelated settings and autoincrement',()=>{
  const db=fixture(); const id=add(db,'stale');
  db.exec("UPDATE messages SET message='changed'");
  db.prepare('INSERT INTO notes(message_id) VALUES(?)').run(id);
  initializeMessageFts(db);
  // Reintroduce a deliberately missing index to simulate an inconsistent DB.
  db.exec("INSERT INTO messages_fts(messages_fts) VALUES('delete-all')");
  assert.equal(purgeAllMessages(db),1);
  assert.equal(count(db,'SELECT count(*) n FROM messages'),0);
  assert.equal(count(db,'SELECT count(*) n FROM notes'),0);
  assert.equal(db.prepare('SELECT value FROM settings').get().value,'preserve me');
  assert.ok(add(db,'newpage')>id);
  assert.equal(search(db,'newpage').length,1);
  assert.equal(initializeMessageFts(db),false);
  assert.equal(purgeAllMessages(db),1);
  assert.equal(purgeAllMessages(db),0);
  db.close();
});
test('purge before is transactional and keeps newer searchable rows',()=>{
  const db=fixture(); initializeMessageFts(db);
  const older=add(db,'older','2026-12-01T00:00:00.000Z');
  const newer=add(db,'newer');
  assert.equal(purgeBefore(db,'2026-12-10T00:00:00.000Z'),1);
  assert.deepEqual(search(db,'older'),[]);
  assert.deepEqual(search(db,'newer'),[newer]);
  db.exec("CREATE TRIGGER refusal BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT,'blocked'); END");
  assert.throws(()=>purgeAllMessages(db),/blocked/);
  assert.equal(count(db,'SELECT count(*) n FROM messages'),1);
  assert.deepEqual(search(db,'newer'),[newer]);
  db.close();
});

test('location reference flag persists, cannot replace precise pin, and clears on edited text',()=>{
  const { saveResolvedLocation, updateDecodedMessage } = require('../../backend/src/services/messageLocation');
  const db=fixture(); initializeMessageFts(db);
  const id=add(db,'road only');
  const approx={lat:-36,lng:174,provider:'linz_road_reference'};
  const precise={lat:-36.1,lng:174.1,provider:'linz'};
  assert.equal(saveResolvedLocation(db,id,'road only',approx).location_approximate,1);
  assert.equal(db.prepare('SELECT location_approximate FROM messages').get().location_approximate,1);
  const row=updateDecodedMessage(db,id,'numbered address','raw');
  assert.equal(row.lat,null); assert.equal(row.lng,null); assert.equal(row.location_approximate,0);
  assert.equal(saveResolvedLocation(db,id,'road only',approx),null);
  assert.equal(saveResolvedLocation(db,id,'numbered address',precise).location_approximate,0);
  assert.equal(saveResolvedLocation(db,id,'numbered address',approx),null);
  db.prepare('DELETE FROM messages WHERE id=?').run(id);
  assert.equal(saveResolvedLocation(db,id,'numbered address',precise),null);
  db.close();
});

test('POCSAG unit property reference is approximate and cannot overwrite an exact pin',()=>{
 const {saveResolvedLocation,updateDecodedMessage}=require('../../backend/src/services/messageLocation');
 const db=fixture(); initializeMessageFts(db);
 const id=add(db,'unit address');
 const property={lat:-40,lng:174,provider:'linz_unit_reference'};
 assert.equal(saveResolvedLocation(db,id,'unit address',property).location_approximate,1);
 assert.equal(updateDecodedMessage(db,id,'revised unit','raw').lat,null);
 assert.equal(saveResolvedLocation(db,id,'unit address',property),null);
 assert.equal(saveResolvedLocation(db,id,'revised unit',{lat:-40,lng:174.001,provider:'linz'}).location_approximate,0);
 assert.equal(saveResolvedLocation(db,id,'revised unit',property),null);
 db.close();
});

test('AI-assisted pin cannot overwrite an existing location; exact and deterministic results take priority',()=>{
 const {saveResolvedLocation,updateDecodedMessage}=require('../../backend/src/services/messageLocation');
 const db=fixture();initializeMessageFts(db);
 const id=add(db,'fictional address');
 const ai={lat:-40,lng:174,provider:'linz_local_ai'};
 const reference={lat:-40.1,lng:174,provider:'linz_road_reference'};
 const exact={lat:-40.2,lng:174,provider:'linz'};
 assert.equal(saveResolvedLocation(db,id,'fictional address',ai).location_approximate,2);
 assert.equal(saveResolvedLocation(db,id,'fictional address',ai),null);
 assert.equal(updateDecodedMessage(db,id,'revised address','raw').lat,null);
 assert.equal(saveResolvedLocation(db,id,'fictional address',ai),null);
 assert.equal(saveResolvedLocation(db,id,'revised address',ai).location_approximate,2);
 assert.equal(saveResolvedLocation(db,id,'revised address',reference).location_approximate,1);
 assert.equal(saveResolvedLocation(db,id,'revised address',ai),null);
 assert.equal(saveResolvedLocation(db,id,'revised address',exact).location_approximate,0);
 assert.equal(saveResolvedLocation(db,id,'revised address',ai),null);
 db.close();
});
