import csv,io,json,pathlib,shutil,sqlite3,subprocess,sys,tempfile,unittest,zipfile
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[2]/'backend/data/linz'))
from nz_road_intersections import lookup_candidates, build,lookup,parse_wkt
from nz_fenz_geocode import resolve

FIELDS=['WKT','road_section_id','road_id','full_road_name','road_name_label','secondary_road_name','tertiary_road_name','suburb_locality','town_city','territorial_authority','is_land']
PRJ='GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],AUTHORITY["EPSG","4326"]]'
LOC='TEST SUBURB TEST CITY'
def section(sid,rid,name,wkt,loc='Test Suburb',city='Test City',label='',secondary='',land='T'):
    return [wkt,sid,rid,name,label,secondary,'',loc,city,'Test District',land]
def archive(path,rows,prj=PRJ):
    buf=io.StringIO()
    writer=csv.writer(buf);writer.writerow(FIELDS);writer.writerows(rows)
    with zipfile.ZipFile(path,'w') as z:
        z.writestr('nz-addresses-road-sections.csv',buf.getvalue())
        z.writestr('nz-addresses-road-sections.prj',prj)
    return path

class Roads(unittest.TestCase):
    def make_db(self,rows,prj=PRJ):
        td=tempfile.TemporaryDirectory();self.addCleanup(td.cleanup)
        root=pathlib.Path(td.name)
        arc=archive(root/'roads.zip',rows,prj)
        db=root/'nz_road_sections.db'
        build(arc,db)
        return db
    def test_t_junction(self):
        a=section(1,10,'Alpha Road','LINESTRING (175.0 -37.001, 175.0 -36.999)',label='Alpha Rd')
        b=section(2,20,'Beta Street','MULTILINESTRING ((174.999 -37.0,175.0 -37.0))')
        db=self.make_db([a,b])
        result=lookup(db,['Alpha Rd','Beta St'],LOC)
        self.assertEqual(result['status'],'matched')
        self.assertAlmostEqual(result['lat'],-37.0)
        self.assertAlmostEqual(result['lng'],175.0)
        # order doesn't matter.
        self.assertEqual(lookup(db,['Beta St','Alpha Road'],LOC)['status'],'matched')
        # Actual FENZ Python resolver, separate address db is not needed for this fallback.
        parsed={'addresses':[],'roads':[],'xy':None,'intersection':{'roads':['Alpha Rd','Beta St'],'locality':LOC}}
        self.assertEqual(resolve(db.with_name('nz_addresses.db'),parsed)['provider'],'linz_road_intersection')
        self.assertIsNone(resolve(db.with_name('nz_addresses.db'),{**parsed,'xy':[1,2]}))
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],'WRONG CITY')['status'],'not_found')
        self.assertEqual(lookup(db,['Alpha Rd','Alpha Road'],LOC)['status'],'unsupported_format')
    def test_candidate_splits(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.0,175.0 -37.0)'),
         section(3,30,'Gamma Road','LINESTRING (175.0 -37.0005,175.001 -37.0005)')])
        good={'roads':['Alpha Rd','Beta St'],'locality':LOC}
        bad={'roads':['Alpha Rd','Missing St'],'locality':LOC}
        second={'roads':['Alpha Rd','Gamma Rd'],'locality':LOC}
        self.assertEqual(lookup_candidates(db,[bad,good])['status'],'matched')
        self.assertEqual(lookup_candidates(db,[good,good])['status'],'matched')
        self.assertEqual(lookup_candidates(db,[bad])['status'],'not_found')
        self.assertEqual(lookup_candidates(db,[good,second])['status'],'ambiguous')
        self.assertEqual(lookup_candidates(db,[good,{}])['status'],'unsupported_format')

    def test_missing_suffix_unique(self):
        db=self.make_db([
         section(1,10,'Alpha Highway','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Road','LINESTRING (174.999 -37.0,175.0 -37.0)'),
         section(3,30,'Beta Street','LINESTRING (174.998 -37.01,174.999 -37.01)')])
        c={'roads':['Alpha Hwy','Beta'],'locality':LOC,'missingSuffix':True}
        r=lookup_candidates(db,[c])
        self.assertEqual(r['provider'],'linz_road_intersection_suffix')
        self.assertAlmostEqual(r['lng'],175.0)
        self.assertIn('BETA ROAD',r['query'])
        self.assertEqual(lookup_candidates(db,[{**c,'locality':'WRONG CITY'}])['status'],'not_found')
        self.assertEqual(lookup_candidates(db,[{**c,'roads':['Alpha Hwy','Bet']}])['status'],'not_found')
    def test_missing_suffix_ambiguous(self):
        db=self.make_db([
         section(1,10,'Alpha Highway','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Road','LINESTRING (174.999 -37.0,175.0 -37.0)'),
         section(3,30,'Beta Street','LINESTRING (174.999 -37.0005,175.0 -37.0005)')])
        c={'roads':['Alpha Hwy','Beta'],'locality':LOC,'missingSuffix':True}
        self.assertEqual(lookup_candidates(db,[c])['status'],'ambiguous')
    def test_boundary_fallback(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.002,175.0 -37.0004)'),
         section(2,10,'Alpha Road','LINESTRING (175.0 -37.0004,175.0 -36.999)',loc='Neighbor'),
         section(3,20,'Beta Street','LINESTRING (174.999 -37.0,175.0 -37.0)',loc='Neighbor')])
        c={'roads':['Alpha Rd','Beta St'],'locality':'TEST SUBURB'}
        self.assertEqual(lookup(db,c['roads'],c['locality'])['status'],'not_found')
        r=lookup_candidates(db,[c])
        self.assertEqual(r['provider'],'linz_road_intersection_district')
        self.assertAlmostEqual(r['lat'],-37.0)
        self.assertLess(r['locality_distance_m'],50)
        self.assertEqual(lookup_candidates(db,[{**c,'locality':'WRONG CITY'}])['status'],'not_found')
        # Do not stack missing-suffix and district fallbacks.
        self.assertEqual(lookup_candidates(db,[{**c,'roads':['Alpha Rd','Beta'],'missingSuffix':True}])['status'],'not_found')
    def test_boundary_far_and_ambiguous(self):
        a=section(1,10,'Alpha Road','LINESTRING (175.0 -37.02,175.0 -37.01)')
        b=section(2,10,'Alpha Road','LINESTRING (175.0 -37.01,175.0 -36.999)',loc='Neighbor')
        c=section(3,20,'Beta Street','LINESTRING (174.999 -37.0,175.0 -37.0)',loc='Neighbor')
        q={'roads':['Alpha Rd','Beta St'],'locality':'TEST SUBURB'}
        self.assertEqual(lookup_candidates(self.make_db([a,b,c]),[q])['status'],'not_found')
        a[0]='LINESTRING (175.0 -37.002,175.0 -37.0004)'
        b[0]='LINESTRING (175.0 -37.0004,175.0 -36.999)'
        d=section(4,20,'Beta Street','LINESTRING (174.999 -36.9995,175.0 -36.9995)',loc='Neighbor')
        self.assertEqual(lookup_candidates(self.make_db([a,b,c,d]),[q])['status'],'ambiguous')
        e=section(5,50,'Alpha Road','LINESTRING (176.0 -37.002,176.0 -37.0)')
        e[-2]='Other District'
        self.assertEqual(lookup_candidates(self.make_db([a,b,c,e]),[q])['status'],'ambiguous')

    def test_pocsag_node_to_offline_geometry(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.0,175.0 -37.0)'),
         section(3,30,'Gamma Road','LINESTRING (175.0 -37.0005,175.001 -37.0005)',loc='Neighbor'),
         section(4,40,'State Highway 30','LINESTRING (175.0 -36.9995,175.001 -36.9995)')])
        # Real JS parser and subprocess boundary with a synthetic read-only
        # LINZ fixture, never production addresses or pager messages.
        source=pathlib.Path(__file__).resolve().parents[2]/'backend'
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            utils=root/'src/utils'
            linz=root/'data/linz'
            utils.mkdir(parents=True)
            linz.mkdir(parents=True)
            for name in ['parseLocation.js','nzPocsagIntersection.js','nzPocsagRoad.js','nzLinzGeocode.js']:
                shutil.copyfile(source/'src/utils'/name,utils/name)
            for name in ['nz_road_intersections.py','nz_linz.py']:
                shutil.copyfile(source/'data/linz'/name,linz/name)
            services=utils.parent/'services'
            services.mkdir(parents=True)
            shutil.copyfile(source/'src/services/healthMetrics.js',services/'healthMetrics.js')
            shutil.copyfile(db,linz/'nz_road_sections.db')
            js="""const p=require(process.argv[1]);
(async()=>{
 const results=[];
 for (const address of [
  'ALPHA RD & BETA ST TEST SUBURB TEST CITY','ALPHA RD & BETA TEST SUBURB TEST CITY',
  'ALPHA RD & GAMMA RD TEST SUBURB','ALPHA RD & SH 30 TEST SUBURB TEST CITY',
  'SH30 & ALPHA RD TEST SUBURB TEST CITY','ALPHA RD & SH 31 TEST SUBURB TEST CITY'
 ]) {
  const text='EXAM1 RED 1 ; Flat/Unit: /'+address;
  const l=p.parseLocation(text,'nz',null,'POCSAG1200');
  results.push(await p.geocodeAddress(l.candidates,'nz',text));
 }
 console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exitCode=1;});
"""
            result=subprocess.run(['node','-e',js,str(utils/'parseLocation.js')],capture_output=True,text=True,check=True,timeout=15)
            point,suffix,boundary,highway,reverse,missing=json.loads(result.stdout)
            self.assertEqual(point['provider'],'linz_road_intersection')
            self.assertAlmostEqual(point['lat'],-37.0)
            self.assertAlmostEqual(point['lng'],175.0)
            self.assertEqual(suffix['provider'],'linz_road_intersection_suffix')
            self.assertEqual(boundary['provider'],'linz_road_intersection_district')
            self.assertEqual(highway['provider'],'linz_road_intersection')
            self.assertAlmostEqual(highway['lat'],-36.9995)
            self.assertAlmostEqual(highway['lng'],175.0)
            self.assertAlmostEqual(reverse['lat'],highway['lat'])
            self.assertAlmostEqual(reverse['lng'],highway['lng'])
            self.assertIsNone(missing)

    def test_interior_cross_without_node(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.0,175.001 -37.0)')])
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],LOC)['status'],'not_found')
    def test_shared_vertex(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -37.0,175.0 -36.999)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.0,175.0 -37.0,175.001 -37.0)')])
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],LOC)['status'],'matched')
    def test_distinct_junctions_ambiguous(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.002,175.0 -36.998)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.001,175.0 -37.001)'),
         section(3,20,'Beta Street','LINESTRING (174.999 -36.999,175.0 -36.999)')])
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],LOC)['status'],'ambiguous')
    def test_parallel_and_aliases(self):
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -37.0,175.001 -37.0)',secondary='Other Road'),
         section(2,20,'Beta Street','LINESTRING (175.0 -37.001,175.0 -37.0,175.001 -37.0)'),
         section(3,30,'Gamma Street','LINESTRING (175.000003 -37.002,175.000003 -37.001)')])
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],LOC)['status'],'not_found')
        self.assertEqual(lookup(db,['Alpha Rd','Other Rd'],LOC)['status'],'not_found')
        self.assertEqual(lookup(db,['Alpha Rd','Gamma St'],LOC)['status'],'not_found')
    def test_near_endpoint_and_locality(self):
        # 0.2 m encoding gap is within conservative endpoint tolerance.
        db=self.make_db([
         section(1,10,'Alpha Road','LINESTRING (175.0 -37.001,175.0 -36.999)'),
         section(2,20,'Beta Street','LINESTRING (174.999 -37.0,174.999998 -37.0)'),
         section(3,21,'Beta Street','LINESTRING (174.999 -37.0005,175.0 -37.0005)',loc='Other Suburb',city='Other City')])
        self.assertEqual(lookup(db,['Alpha Rd','Beta St'],LOC)['status'],'matched')
    def test_bad_projection_no_partial_db(self):
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            arc=archive(root/'roads.zip',[section(1,10,'Alpha Road','LINESTRING (175 -37, 175 -36.9)')],prj='PROJCS["NZTM"]')
            with self.assertRaises(ValueError): build(arc,root/'roads.db')
            self.assertFalse((root/'roads.db').exists())
            self.assertFalse(list(root.glob('*.building')))
    def test_wkt(self):
        self.assertEqual(len(parse_wkt('MULTILINESTRING ((175 -37, 175 -36.9), (174 -37, 174 -36.9))')),2)
        for bad in ('POINT (175 -37)','LINESTRING (175 -37)','LINESTRING (175 NaN, 175 -36)','MULTILINESTRING ((175 -37,175 -36) garbage)'):
            with self.assertRaises(ValueError): parse_wkt(bad)
if __name__=='__main__': unittest.main(verbosity=2)
