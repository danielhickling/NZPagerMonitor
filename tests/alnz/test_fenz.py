import sys, pathlib, unittest, tempfile,sqlite3
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[2]/'backend/data/linz'))
from nz_fenz_geocode import decode_xy,distance,resolve

class TestFenz(unittest.TestCase):
    def test_projection(self):
        # Independent GDAL/PROJ EPSG:2193 control points, not private incident addresses.
        for xy,expected in [([-400000000,-200000000],(-36.6067609659,174.6490455124)),([-350000000,-330000000],(-37.7686705189,175.2421431298)),([-385000000,-237000000],(-36.9377005157,174.8245759820))]:
            self.assertLess(distance(decode_xy(xy),expected),1)
        self.assertIsNone(decode_xy([123,456]))
    def test_resolver(self):
        coord=decode_xy([-400000000,-200000000])
        with tempfile.TemporaryDirectory() as td:
            db=pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as c:
                c.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key);')
                c.execute('INSERT INTO addresses VALUES(1,?,?,?,?,?,?,?,?,?)',('42','EXAMPLE ROAD','42 Example Road, Example Suburb','', 'Example Suburb','Example City','Example District',coord[0]+.0002,coord[1]))
                c.execute('INSERT INTO addresses VALUES(2,?,?,?,?,?,?,?,?,?)',('15','EXAMPLE ROAD','15 Example Road, Example Suburb','', 'Example Suburb','Example City','Example District',coord[0]+.0004,coord[1]))
            context={'addresses':['42 EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY'],'roads':[],'xy':[-400000000,-200000000]}
            r=resolve(db,context)
            self.assertEqual(r['provider'],'fenz_xy_validated')
            context['xy']=[-350000000,-330000000]
            self.assertEqual(resolve(db,context)['provider'],'linz')
            context={'addresses':[],'roads':['EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY'],'xy':[-400000000,-200000000]}
            self.assertEqual(resolve(db,context)['provider'],'fenz_xy_road_validated')
            context['roads']=['WRONG RD EXAMPLE SUBURB EXAMPLE CITY']
            self.assertIsNone(resolve(db,context))
            context['xy']=None
            self.assertIsNone(resolve(db,context))
            context={'addresses':['42 EXAMPLE RD WRONG CITY'],'roads':[],'xy':[-400000000,-200000000]}
            self.assertIsNone(resolve(db,context))
            # Ambiguous exact address must not be mapped.
            with sqlite3.connect(db) as c:
                c.execute('INSERT INTO addresses VALUES(3,?,?,?,?,?,?,?,?,?)',('42','EXAMPLE ROAD','42 Example Road, Example Suburb','', 'Example Suburb','Example City','Example District',coord[0]+.01,coord[1]))
            context['addresses']=['42 EXAMPLE RD EXAMPLE SUBURB EXAMPLE CITY']
            self.assertIsNone(resolve(db,context))

    def test_hyphenated_exact_address_and_district(self):
        with tempfile.TemporaryDirectory() as td:
            db=pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as con:
                con.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key);')
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(1,'42','ALPHA-BETA ROAD','42 Alpha-Beta Road, Testville','','Testville','Testville','Example District',-36.5,174.5))
            ctx={'addresses':['42 ALPHA-BETA RD TESTVILLE EXAMPLE DISTRICT'],'roads':[],'xy':None}
            self.assertEqual(resolve(db,ctx)['provider'],'linz')
            self.assertIsNone(resolve(db,{**ctx,'addresses':['43 ALPHA-BETA RD TESTVILLE EXAMPLE DISTRICT']}))
            with sqlite3.connect(db) as con:
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(2,'42','ALPHA-BETA ROAD','42 Alpha-Beta Road, Testville','','Testville','Testville','Example District',-36.6,174.6))
            self.assertIsNone(resolve(db,ctx))

    def test_building_unit_parent_precision(self):
        with tempfile.TemporaryDirectory() as td:
            db=pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as con:
                con.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key);')
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(1,'57','EXAMPLE DRIVE','57 Example Drive, Suburb, City','','Suburb','City','District',-36.5,174.5))
            ctx={'addresses':['MA14/57 EXAMPLE DR SUBURB CITY'],'roads':[],'xy':None}
            r=resolve(db,ctx)
            self.assertEqual(r['provider'],'linz_unit_reference')
            self.assertTrue(r['approximate'])
            with sqlite3.connect(db) as con:
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(2,'MA14/57','EXAMPLE DRIVE','MA14/57 Example Drive, Suburb, City','MA14','Suburb','City','District',-36.51,174.51))
            r=resolve(db,ctx)
            self.assertEqual(r['provider'],'linz')
            self.assertEqual(r['lat'],-36.51)

    def test_number_one_street_reference(self):
        with tempfile.TemporaryDirectory() as td:
            db=pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as con:
                con.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key);')
                con.executemany('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',[
                    (1,'1','EXAMPLE ROAD','1 Example Road, Suburb, City','','Suburb','City','District',-36.5,174.5),
                    (2,'2','OTHER ROAD','2 Other Road, Suburb, City','','Suburb','City','District',-36.5,174.5)])
            context={'addresses':[],'roads':['EXAMPLE RD SUBURB CITY'],'xy':None,'allowRoadReference':True}
            result=resolve(db,context)
            self.assertEqual(result['provider'],'linz_road_reference')
            self.assertTrue(result['approximate'])
            self.assertEqual(result['query'],'1 Example Road, Suburb, City')
            for patch in [
                {'allowRoadReference':False},
                {'addresses':['42 EXAMPLE RD SUBURB CITY']},
                {'roads':['EXAMPLE RD WRONG CITY']},
                {'nonIncident':True},
                {'xy':[123,456]},
            ]: self.assertIsNone(resolve(db,{**context,**patch}))
            with sqlite3.connect(db) as con:
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(3,'1','EXAMPLE ROAD','1 Example Road, Suburb, City','','Suburb','City','District',-36.6,174.6))
            self.assertIsNone(resolve(db,context))

    def test_lowest_street_reference_within_locality(self):
        with tempfile.TemporaryDirectory() as td:
            db=pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as con:
                con.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key); CREATE INDEX ix_road ON addresses(road_key);')
                rows=[
                    (1,'247','EXAMPLE LINE','247 Example Line, Locality','','Locality','Locality','District',-36.5,174.5),
                    (2,'250','EXAMPLE LINE','250 Example Line, Locality','','Locality','Locality','District',-36.51,174.51),
                    (3,'1','EXAMPLE LINE','1 Example Line, Elsewhere','','Elsewhere','City','District',-36.52,174.52),
                    (4,'0','EXAMPLE LINE','0 Example Line, Locality','','Locality','Locality','District',-36.53,174.53),
                    (5,'3A','EXAMPLE LINE','3A Example Line, Locality','','Locality','Locality','District',-36.54,174.54),
                    (6,'1/2','EXAMPLE LINE','1/2 Example Line, Locality','1','Locality','Locality','District',-36.55,174.55),
                    (7,'15','OTHER ROAD','15 Other Road, Locality','','Locality','Locality','District',-36.56,174.56),
                    (8,'2','OTHER ROAD','2 Other Road, Locality','','Locality','Locality','District',-36.57,174.57),
                ]
                con.executemany('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',rows)
            context={'addresses':[],'roads':['EXAMPLE LINE LOCALITY DISTRICT'],'xy':None,'allowRoadReference':True}
            result=resolve(db,context)
            self.assertEqual(result['query'],'247 Example Line, Locality')
            self.assertEqual(result['provider'],'linz_road_reference')
            self.assertTrue(result['approximate'])
            self.assertIsNone(resolve(db,{**context,'roads':['EXAMPLE LINE DISTRICT']}))
            self.assertIsNone(resolve(db,{**context,'roads':['EXAMPLE LINE WRONG LOCALITY']}))
            self.assertEqual(resolve(db,{**context,'roads':['OTHER RD LOCALITY DISTRICT']})['query'],'2 Other Road, Locality')
            # Do not substitute an existing reference for a failed explicit address.
            self.assertIsNone(resolve(db,{**context,'addresses':['999 EXAMPLE LINE LOCALITY DISTRICT']}))
            with sqlite3.connect(db) as con:
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(9,'247','EXAMPLE LINE','247 Example Line, Locality','','Locality','Locality','District',-36.6,174.6))
            self.assertIsNone(resolve(db,context))
            with sqlite3.connect(db) as con:
                con.execute('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',(10,'1','EXAMPLE LINE','1 Example Line, Locality','','Locality','Locality','District',-36.6,174.6))
            self.assertEqual(resolve(db,context)['query'],'1 Example Line, Locality')

    def test_cross_streets(self):
        xy = [-400000000,-200000000]
        coord = decode_xy(xy)
        with tempfile.TemporaryDirectory() as td:
            db = pathlib.Path(td)/'fixture.db'
            with sqlite3.connect(db) as c:
                c.executescript('CREATE TABLE addresses(address_id INTEGER PRIMARY KEY,number_key TEXT,road_key TEXT,full_address TEXT,unit TEXT,suburb TEXT,city TEXT,district TEXT,latitude REAL,longitude REAL); CREATE INDEX ix_address ON addresses(number_key,road_key);')
                c.executemany('INSERT INTO addresses VALUES(?,?,?,?,?,?,?,?,?,?)',[
                    (1,'1','FIRST ROAD','1 First Road','','Example Suburb','Example City','Example District',coord[0]+.0002,coord[1]),
                    (2,'2','SECOND STREET','2 Second Street','','Example Suburb','Example City','Example District',coord[0]-.0002,coord[1]),
                    (3,'3','FAR ROAD','3 Far Road','','Example Suburb','Example City','Example District',coord[0]+.006,coord[1]),
                    (4,'4','WRONG ROAD','4 Wrong Road','','Other Suburb','Other City','Other District',coord[0],coord[1]),
                ])
            intersection={'roads':['FIRST RD','SECOND ST'],'locality':'EXAMPLE SUBURB EXAMPLE CITY'}
            context={'addresses':[],'roads':[],'xy':xy,'intersection':intersection,'nonIncident':False}
            result=resolve(db,context)
            self.assertEqual(result['provider'],'fenz_xy_cross_streets_validated')
            self.assertEqual((result['lat'],result['lng']),coord)
            for pair in [['FIRST RD','FIRST ROAD'],['FIRST RD','MISSING ROAD'],['FIRST RD','FAR ROAD'],['FIRST RD','WRONG ROAD']]:
                self.assertIsNone(resolve(db,{**context,'intersection':{**intersection,'roads':pair}}))
            self.assertIsNone(resolve(db,{**context,'xy':None}))
            self.assertIsNone(resolve(db,{**context,'nonIncident':True}))
            self.assertIsNone(resolve(db,{**context,'addresses':['999 MISSING ROAD EXAMPLE CITY']}))
            self.assertIsNone(resolve(db,{**context,'roads':['MISSING ROAD EXAMPLE CITY']}))
            self.assertIsNone(resolve(db,{**context,'intersection':{**intersection,'locality':'WRONG CITY'}}))

if __name__=='__main__':unittest.main(verbosity=2)
