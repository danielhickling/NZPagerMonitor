import csv, io, tempfile, unittest, zipfile, sqlite3
from pathlib import Path
from nz_linz import build, lookup, REQUIRED

class Test(unittest.TestCase):
    def test_index_and_lookup(self):
        with tempfile.TemporaryDirectory() as tmp:
            z=Path(tmp)/'test.zip'; db=Path(tmp)/'test.db'
            f=io.StringIO(); w=csv.DictWriter(f,fieldnames=sorted(REQUIRED)); w.writeheader()
            def row(i,num,road,sub,city,dist,lon=174,unit='',status='Current'):
                w.writerow(dict(address_id=i,full_address_number=num,full_road_name=road,full_address=f'{num} {road}, {sub}, {city}',unit=unit,address_number='12',address_number_suffix='',address_number_high='',suburb_locality=sub,town_city=city,territorial_authority=dist,address_lifecycle=status,shape_X=lon,shape_Y=-40))
            row(1,'12B','Example Avenue','Tākaka','Sample City','Sample District')
            row(2,'12B','Example Avenue','Other Suburb','Other City','Other District')
            row(3,'A/24','Demo Road','Example Bay','Sample City','Sample District',183.7,'A')
            row(4,'12B','Example Avenue','Tākaka','Sample City','Sample District',status='Retired')
            row(5,'5','Other Street','Twin Suburb','North City','North District')
            row(6,'5','Other Street','Twin Suburb','South City','South District')
            row(7,'31','Made Up Road North','Example Bay','Sample City','Sample District')
            with zipfile.ZipFile(z,'w') as a: a.writestr('nz-addresses.csv',f.getvalue())
            build(z,db)
            for query in ['12B EXAMPLE AV TAKAKA','/12B EXAMPLE AVE TĀKAKA, New Zealand','12B EXAMPLE AVENUE TAKAKA SAMPLE CITY','12B EXAMPLE AV SAMPLE DISTRICT']:
                self.assertEqual(lookup(db,query)['address_id'],1)
            self.assertEqual(lookup(db,'12B EXAMPLE AV OTHER SUBURB')['address_id'],2)
            result=lookup(db,'A /24 DEMO RD EXAMPLE BAY'); self.assertEqual(result['address_id'],3); self.assertAlmostEqual(result['lng'],-176.3)
            self.assertEqual(lookup(db,'24 DEMO RD EXAMPLE BAY')['status'],'not_found')
            self.assertEqual(lookup(db,'5 OTHER ST TWIN SUBURB')['status'],'ambiguous')
            self.assertEqual(lookup(db,'5 OTHER ST TWIN SUBURB NORTH CITY')['address_id'],5)
            self.assertEqual(lookup(db,'31 MADE UP RD N EXAMPLE BAY')['address_id'],7)
            self.assertEqual(lookup(db,'12B EXAMPLE AV')['status'],'not_found')
            self.assertEqual(lookup(db,'UNRELATED TEXT')['status'],'unsupported_format')
            with sqlite3.connect(db) as c: self.assertEqual(c.execute('SELECT count(*) FROM addresses').fetchone()[0],6)
            with self.assertRaises(ValueError): build(z,db)
            build(z,db,replace=True)
            self.assertEqual(lookup(db,'12B EXAMPLE AV TAKAKA')['address_id'],1)
if __name__=='__main__': unittest.main()
