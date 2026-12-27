"""Synthetic exact-event search against SQLite FTS5."""
import sqlite3
import unittest

class TestFenzEventSearch(unittest.TestCase):
    def test_exact_events(self):
        with sqlite3.connect(':memory:') as db:
            db.executescript('CREATE TABLE messages(id INTEGER PRIMARY KEY,protocol,message,alias); CREATE VIRTUAL TABLE messages_fts USING fts5(message,alias);')
            rows=[('FLEX','SAMPLE #F1234567'),('FLEX','SAMPLE #f1234567. Other'),
                  ('FLEX','SAMPLE #F12345670'),('FLEX','SAMPLE #F1234567A'),
                  ('FLEX','F1234567'),('POCSAG1200','SAMPLE #F1234567'),
                  ('FLEX','Other'),('FLEX','SAMPLE #F1234567; #F7654321')]
            for i,(protocol,message) in enumerate(rows,1):
                db.execute('INSERT INTO messages VALUES(?,?,?,?)',(i,protocol,message,'F1234567'))
                db.execute('INSERT INTO messages_fts(rowid,message,alias) VALUES(?,?,?)',(i,message,'F1234567'))
            found=db.execute("""SELECT m.id FROM messages_fts f JOIN messages m ON m.id=f.rowid WHERE messages_fts MATCH ? AND UPPER(m.protocol) IN ('FLEX','FLEX_NEXT') AND (UPPER(m.message) GLOB ? OR UPPER(m.message) GLOB ?) ORDER BY m.id""",('message : "F1234567"','*#F1234567[^A-Z0-9]*','*#F1234567')).fetchall()
            self.assertEqual(found,[(1,),(2,),(8,)])

if __name__=='__main__': unittest.main(verbosity=2)
