"""Synthetic unit lookup fixtures; no live addresses or pager traffic."""
import json
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2] / 'backend'
sys.path.insert(0, str(ROOT / 'data/linz'))
from nz_linz import lookup, lookup_pocsag_unit
from nz_fenz_geocode import resolve

class UnitLookup(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.root = pathlib.Path(td.name)
        self.linz = self.root / 'data/linz'
        self.linz.mkdir(parents=True)
        self.db = self.linz / 'nz_addresses.db'
        with sqlite3.connect(self.db) as c:
            c.executescript("""
              CREATE TABLE addresses(address_id INTEGER PRIMARY KEY, number_key TEXT,
                road_key TEXT, full_address TEXT, unit TEXT, suburb TEXT, city TEXT,
                district TEXT, latitude REAL, longitude REAL);
              CREATE INDEX ix_address ON addresses(number_key,road_key);
            """)
            def add(i,num,unit='',city='Example City',road='ALPHA ROAD'):
                c.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',
                    (i,num,road,f'{num} {road}, Example Suburb, {city}',unit,
                     'Example Suburb',city,city+' District',-40,174+i/1000))
            add(1,'1228')
            add(2,'3/1228','3')
            add(3,'4/1228','4')
            add(4,'4/1228','4','Other City')
            add(5,'24')
            add(6,'24',city='Other City')
            add(7,'A/12B','A')
            add(8,'55B')
    def test_exact_precedes_property(self):
        r=lookup_pocsag_unit(self.db,'3 /1228 ALPHA RD EXAMPLE SUBURB')
        self.assertEqual(r['address_id'],2)
        self.assertNotIn('provider',r)
    def test_missing_unit_uses_main_property(self):
        r=lookup_pocsag_unit(self.db,'25 /1228 ALPHA RD EXAMPLE SUBURB, New Zealand')
        self.assertEqual(r['address_id'],1)
        self.assertEqual(r['provider'],'linz_unit_reference')
        self.assertEqual(lookup(self.db,'25/1228 ALPHA RD EXAMPLE SUBURB')['status'],'not_found')
    def test_letter_suffix_fallback_is_approximate(self):
        r=lookup_pocsag_unit(self.db,'B/55 ALPHA RD EXAMPLE SUBURB')
        self.assertEqual(r['address_id'],8)
        self.assertEqual(r['provider'],'linz_unit_reference')
        self.assertEqual(lookup_pocsag_unit(self.db,'A/55 ALPHA RD EXAMPLE SUBURB')['status'],'not_found')
        with sqlite3.connect(self.db) as c:
            c.execute('INSERT INTO addresses SELECT 9,number_key,road_key,full_address,unit,suburb,city,district,latitude,longitude FROM addresses WHERE address_id=8')
        self.assertEqual(lookup_pocsag_unit(self.db,'B/55 ALPHA RD EXAMPLE SUBURB')['status'],'ambiguous')

    def test_ambiguous_or_missing_is_not_guessed(self):
        for address,status in [
          ('4/1228 ALPHA RD EXAMPLE SUBURB','ambiguous'),
          ('99/24 ALPHA RD EXAMPLE SUBURB','ambiguous'),
          ('B/12B ALPHA RD EXAMPLE SUBURB','not_found'),
          ('25/1228 ALPHA RD WRONG SUBURB','not_found'),
          ('25/1228-1230 ALPHA RD EXAMPLE SUBURB','unsupported_format'),
          ('1228 ALPHA RD EXAMPLE SUBURB','unsupported_format')]:
            self.assertEqual(lookup_pocsag_unit(self.db,address)['status'],status,address)
    def test_central_road_qualifier_exact_and_parent(self):
        with sqlite3.connect(self.db) as c:
            c.executemany('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',[
                (20,'29','SAMPLE STREET CENTRAL','29 Sample Street Central, Example Suburb','',
                 'Example Suburb','Example City','Example District',-40,174),
                (21,'31/29','SAMPLE STREET CENTRAL','31/29 Sample Street Central, Example Suburb','31',
                 'Example Suburb','Example City','Example District',-40,174.001),
                (22,'29','SAMPLE STREET WEST','29 Sample Street West, Example Suburb','',
                 'Example Suburb','Example City','Example District',-40,174.002),
                (23,'8','OTHER ST CENTRAL','8 Other St Central, Example Suburb','',
                 'Example Suburb','Example City','Example District',-40,174.003),
            ])
        address='31/29 SAMPLE ST CENTRAL EXAMPLE SUBURB EXAMPLE CITY'
        exact=lookup_pocsag_unit(self.db,address)
        self.assertEqual(exact['address_id'],21)
        self.assertNotIn('provider',exact)
        context={'addresses':[address],'roads':[],'xy':None}
        self.assertEqual(resolve(self.db,context)['provider'],'linz')
        parent=lookup_pocsag_unit(self.db,address.replace('31/29','32/29'))
        self.assertEqual(parent['address_id'],20)
        self.assertEqual(parent['provider'],'linz_unit_reference')
        self.assertTrue(resolve(self.db,{**context,'addresses':[address.replace('31/29','32/29')]})['approximate'])
        self.assertEqual(lookup(self.db,'29 SAMPLE ST WEST EXAMPLE SUBURB')['address_id'],22)
        self.assertEqual(lookup(self.db,'29 SAMPLE ST EXAMPLE SUBURB')['status'],'not_found')
        self.assertEqual(lookup(self.db,address.replace('EXAMPLE SUBURB EXAMPLE CITY','WRONG CITY'))['status'],'not_found')
        self.assertEqual(lookup(self.db,'8 OTHER STREET CENTRAL EXAMPLE SUBURB')['address_id'],23)
        # A legacy abbreviated key and full key matching separate records must
        # stay ambiguous, not silently prefer one spelling.
        with sqlite3.connect(self.db) as c:
            c.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',
                (24,'31/29','SAMPLE ST CENTRAL','31/29 Sample St Central, Example Suburb','31',
                 'Example Suburb','Example City','Example District',-40,174.004))
        self.assertEqual(lookup_pocsag_unit(self.db,address)['status'],'ambiguous')
        self.assertIsNone(resolve(self.db,context))

    def test_node_to_python(self):
        utils=self.root/'src/utils'
        utils.mkdir(parents=True)
        for name in ['parseLocation.js','nzPocsagIntersection.js','nzPocsagRoad.js','nzLinzGeocode.js','nzFenzGeocode.js']:
            shutil.copyfile(ROOT/'src/utils'/name,utils/name)
        services=self.root/'src/services'
        services.mkdir(parents=True)
        shutil.copyfile(ROOT/'src/services/healthMetrics.js',services/'healthMetrics.js')
        shutil.copyfile(ROOT/'data/linz/nz_linz.py',self.linz/'nz_linz.py')
        shutil.copyfile(ROOT/'data/linz/nz_fenz_geocode.py',self.linz/'nz_fenz_geocode.py')
        js="""const p=require(process.argv[1]);
(async()=>{
 const results=[];
 for(const [protocol,address] of [
  ['POCSAG1200','25 /1228 ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG512','/3/1228 ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG2400','4/1228 ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG1200','99/24 ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG1200','/1228 ALPHA RD EXAMPLE SUBURB'],
  ['FLEX','25/1228 ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG1200','/ALPHA RD EXAMPLE SUBURB EXAMPLE CITY'],
  ['POCSAG1200','/ALPHA RD EXAMPLE SUBURB'],
  ['POCSAG1200','/ALPHA RD UNKNOWN SUBURB']]){
  const text='TEST ; Flat/Unit:'+address;
  const parsed=p.parseLocation(text,'nz',null,protocol);
  results.push(await p.geocodeAddress(parsed.candidates,'nz',text));
 }
 console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exitCode=1;});"""
        out=subprocess.run(['node','-e',js,str(utils/'parseLocation.js')],capture_output=True,text=True,check=True,timeout=20)
        r=json.loads(out.stdout)
        self.assertEqual(r[0]['provider'],'linz_unit_reference')
        self.assertEqual(r[1]['provider'],'linz')
        self.assertIsNone(r[2])
        self.assertIsNone(r[3])
        self.assertEqual(r[4]['provider'],'linz')
        self.assertIsNone(r[5])
        self.assertEqual(r[6]['provider'],'linz_road_reference')
        self.assertIsNone(r[7])
        self.assertIsNone(r[8])

if __name__=='__main__': unittest.main(verbosity=2)
