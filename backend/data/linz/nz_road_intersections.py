#!/usr/bin/env python3
"""Offline candidate road junctions from LINZ NZ Addresses: Road Sections.
LINZ, CC BY 4.0, layer 123109. Requires WGS84 CSV/WKT export.
No external dependencies. Does not assert legal access or grade separation.
"""
import argparse
import csv
import io
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import zipfile

from nz_linz import norm, road_key, localities

MEMBER = 'nz-addresses-road-sections.csv'
PROJECTION = 'nz-addresses-road-sections.prj'
REQUIRED = {'wkt','road_section_id','road_id','full_road_name','road_name_label',
            'secondary_road_name','tertiary_road_name','suburb_locality','town_city',
            'territorial_authority','is_land'}
MAX_SECTIONS = 512
TOLERANCE_M = 0.75
MERGE_M = 2.0
MIN_ANGLE_SINE = math.sin(math.radians(10))
EXTRA_TYPES = {'LA':'LANE','MW':'MOTORWAY','MWY':'MOTORWAY','CRES':'CRESCENT'}

def name_key(value):
    parts = norm(value).split()
    if not parts:
        return ''
    i = -2 if len(parts)>1 and parts[-1] in {'N','S','E','W','NORTH','SOUTH','EAST','WEST'} else -1
    parts[i] = EXTRA_TYPES.get(parts[i],parts[i])
    return road_key(' '.join(parts))

def parse_wkt(value):
    # LINZ CSV exports WKT x=longitude, y=latitude. Only 2D line types supported.
    m = re.fullmatch(r'\s*(LINESTRING|MULTILINESTRING)\s*\((.*)\)\s*', value or '', re.I|re.S)
    if not m:
        raise ValueError('Expected 2D LINESTRING or MULTILINESTRING WKT')
    body = m[2].strip()
    if m[1].upper() == 'LINESTRING':
        groups = [body]
        if '(' in body or ')' in body:
            raise ValueError('Malformed LINESTRING')
    else:
        if not re.fullmatch(r'\s*\([^()]+\)(?:\s*,\s*\([^()]+\))*\s*',body):
            raise ValueError('Malformed MULTILINESTRING')
        groups = re.findall(r'\(([^()]+)\)',body)
    out = []
    for group in groups:
        line = []
        for token in group.split(','):
            nums = token.split()
            if len(nums) != 2:
                raise ValueError('Expected two coordinates')
            x,y = map(float,nums)
            # Some geographic exports express longitudes east of 180 as positive.
            if not (math.isfinite(x) and math.isfinite(y) and -180<=x<=360 and -90<=y<=90):
                raise ValueError('Invalid geographic coordinates')
            if x > 180: x -= 360
            point = (x,y)
            if not line or point != line[-1]:
                line.append(point)
        if len(line)<2:
            raise ValueError('Degenerate line')
        if any(abs(a[0]-b[0]) > 180 for a,b in zip(line,line[1:])):
            raise ValueError('Antimeridian-crossing line unsupported')
        out.append(line)
    return out

def build(archive, target):
    target = Path(target).resolve()
    if target.exists():
        raise ValueError('Target road index already exists. Preserve it or choose a new path.')
    target.parent.mkdir(parents=True,exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=target.name+'.',suffix='.building',dir=target.parent)
    os.close(fd)
    scanned=indexed=unland=unnamed=invalid=0
    con=None
    try:
        with zipfile.ZipFile(archive) as z:
            # Require the exact nationwide LINZ road-section export, geographic WGS84.
            prj=z.read(PROJECTION).decode('utf-8-sig').strip()
            if not re.match(r'^(?:GEOGCS|GEOGCRS)\s*\[\s*"WGS\s*84"',prj,re.I) or not re.search(r'(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?4326"?\s*\]\s*\]\s*$',prj,re.I):
                raise ValueError('Road ZIP projection not confirmed as WGS 84 EPSG:4326; re-export in that projection')
            con=sqlite3.connect(tmp)
            con.executescript('''
                PRAGMA journal_mode=DELETE; PRAGMA synchronous=NORMAL;
                CREATE TABLE sections(section_id INTEGER PRIMARY KEY, road_id INTEGER NOT NULL,
                    suburb TEXT, city TEXT, district TEXT, geometry TEXT NOT NULL);
                CREATE TABLE road_names(name TEXT NOT NULL, section_id INTEGER NOT NULL,
                    PRIMARY KEY(name,section_id)) WITHOUT ROWID;
                CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
            ''')
            with z.open(MEMBER) as stream:
                csv.field_size_limit(16*1024*1024)
                reader=csv.DictReader(io.TextIOWrapper(stream,encoding='utf-8-sig',newline=''))
                fields={f.lower():f for f in reader.fieldnames or []}
                if not REQUIRED <= fields.keys():
                    raise ValueError('Missing CSV columns: '+', '.join(sorted(REQUIRED-fields.keys())))
                for raw in reader:
                    scanned+=1
                    row={k:raw[v] for k,v in fields.items() if k in REQUIRED}
                    land=norm(row['is_land'])
                    if land in {'F','FALSE','0','NO'}:
                        unland+=1; continue
                    if land not in {'T','TRUE','1','YES'}:
                        invalid+=1; continue
                    names={name_key(row[k]) for k in ('full_road_name','road_name_label','secondary_road_name','tertiary_road_name')}
                    names.discard('')
                    if not names:
                        unnamed+=1; continue
                    try:
                        sid=int(row['road_section_id']); rid=int(row['road_id'])
                        if sid<=0 or rid<=0: raise ValueError('Invalid road ID')
                        geometry=parse_wkt(row['wkt'])
                    except (ValueError,TypeError):
                        invalid+=1; continue
                    con.execute('INSERT INTO sections VALUES(?,?,?,?,?,?)',(sid,rid,row['suburb_locality'],row['town_city'],row['territorial_authority'],json.dumps(geometry,separators=(',',':'))))
                    con.executemany('INSERT INTO road_names VALUES(?,?)',[(n,sid) for n in names])
                    indexed+=1
                    if scanned%25000==0: print(f'Scanned {scanned:,}; indexed {indexed:,}',flush=True)
            if not indexed or invalid>max(10,scanned*.01):
                raise ValueError(f'Too many unsupported road records: {invalid:,} of {scanned:,}; index not installed')
            meta={'schema_version':'1','source':'Toitū Te Whenua Land Information New Zealand (LINZ), NZ Addresses: Road Sections, Layer 123109, CC BY 4.0','archive':Path(archive).name,'crs':'EPSG:4326','scanned':scanned,'indexed':indexed,'nonland':unland,'unnamed':unnamed,'invalid':invalid}
            con.executemany('INSERT INTO metadata VALUES(?,?)',[(k,str(v)) for k,v in meta.items()])
            con.commit()
            if con.execute('PRAGMA quick_check').fetchone()[0]!='ok': raise ValueError('Road database integrity check failed')
            con.close(); con=None
        if target.exists(): raise ValueError('Target appeared during import')
        os.replace(tmp,target)
        print(json.dumps(meta,indent=2,ensure_ascii=False))
        print('Road database:',target,flush=True)
    finally:
        if con: con.close()
        if os.path.exists(tmp): os.unlink(tmp)

def fetch(con,key,loc):
    rows=con.execute('SELECT s.section_id,s.road_id,s.suburb,s.city,s.district,s.geometry FROM road_names n JOIN sections s ON s.section_id=n.section_id WHERE n.name=?',(key,))
    out=[]
    for sid,rid,suburb,city,district,geom in rows:
        if loc not in localities(suburb,city,district): continue
        out.append((sid,rid,json.loads(geom)))
        if len(out)>MAX_SECTIONS: return None
    return out

def bbox(line):
    return min(p[0] for p in line),min(p[1] for p in line),max(p[0] for p in line),max(p[1] for p in line)

def boxes_near(a,b,dy,dx):
    return a[0]<=b[2]+dx and b[0]<=a[2]+dx and a[1]<=b[3]+dy and b[1]<=a[3]+dy

def endpoint_hits(a,b):
    """Endpoint-to-line contact, not arbitrary interior crossing.
    A T or X junction with a road-section endpoint is admissible; reject near
    parallel segments and return a point on the other road, not a midpoint.
    """
    out=[]
    for p,q in [(a[0],a[1]),(a[-1],a[-2])]:
        sx=111320*math.cos(math.radians(p[1])); sy=110574
        if sx<=0: continue
        vx=(q[0]-p[0])*sx; vy=(q[1]-p[1])*sy
        vlen=math.hypot(vx,vy)
        if vlen<.01: continue
        dx=TOLERANCE_M/sx; dy=TOLERANCE_M/sy
        for c,d in zip(b,b[1:]):
            if not (min(c[0],d[0])-dx<=p[0]<=max(c[0],d[0])+dx and min(c[1],d[1])-dy<=p[1]<=max(c[1],d[1])+dy): continue
            cx=(c[0]-p[0])*sx; cy=(c[1]-p[1])*sy
            wx=(d[0]-c[0])*sx; wy=(d[1]-c[1])*sy
            wlen=math.hypot(wx,wy)
            if wlen<.01: continue
            if abs(vx*wy-vy*wx)/(vlen*wlen) < MIN_ANGLE_SINE: continue
            t=max(0,min(1,-(cx*wx+cy*wy)/(wlen*wlen)))
            if math.hypot(cx+t*wx,cy+t*wy)<=TOLERANCE_M:
                out.append((c[0]+t*(d[0]-c[0]),c[1]+t*(d[1]-c[1])))
    return out

def shared_vertex_hits(a,b):
    # Some sections are not split at junctions. Exact coincident vertices are
    # stronger connectivity evidence than an arbitrary interior line crossing.
    # Require visibly non-parallel adjoining segments; no snapping of ordinary
    # interior crossings or nearby vertices.
    bi={tuple(p):i for i,p in enumerate(b)}
    out=[]
    for i,p in enumerate(a):
        j=bi.get(tuple(p))
        if j is None: continue
        scale=math.cos(math.radians(p[1]))
        av=[((a[k][0]-p[0])*scale,a[k][1]-p[1]) for k in (i-1,i+1) if 0<=k<len(a)]
        bv=[((b[k][0]-p[0])*scale,b[k][1]-p[1]) for k in (j-1,j+1) if 0<=k<len(b)]
        if any(math.hypot(*u)>0 and math.hypot(*v)>0 and abs(u[0]*v[1]-u[1]*v[0])/(math.hypot(*u)*math.hypot(*v))>=MIN_ANGLE_SINE for u in av for v in bv):
            out.append(tuple(p))
    return out

def near(a,b,metres=MERGE_M):
    return math.hypot((a[0]-b[0])*111320*math.cos(math.radians((a[1]+b[1])/2)), (a[1]-b[1])*110574)<=metres

def overlapping(a,b):
    # Avoid duplicated geometry / aliases masquerading as two different roads.
    # Shared entire segment in either direction is evidence of common formation.
    segments={tuple(sorted((tuple(c),tuple(d)))) for c,d in zip(a,a[1:])}
    return any(tuple(sorted((tuple(c),tuple(d)))) in segments for c,d in zip(b,b[1:]))

def lookup(db,roads,locality):
    if not isinstance(roads,list) or len(roads)!=2 or any(not isinstance(x,str) or not 1<=len(x)<=120 for x in roads):
        return {'status':'unsupported_format'}
    if not isinstance(locality,str) or not 1<=len(locality)<=120: return {'status':'unsupported_format'}
    keys=[name_key(x) for x in roads]; loc=norm(locality)
    if not loc or not all(keys) or keys[0]==keys[1]: return {'status':'unsupported_format'}
    try:
        with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro',uri=True) as con:
            if con.execute("SELECT value FROM metadata WHERE key='schema_version'").fetchone()!=('1',):
                return {'status':'unsupported_index'}
            groups=[fetch(con,k,loc) for k in keys]
    except (sqlite3.Error,OSError,ValueError):
        return {'status':'index_unavailable'}
    if any(g is None for g in groups): return {'status':'ambiguous'}
    if not all(groups): return {'status':'not_found'}
    # Compare likely neighboring section pairs only. Limit work in confusing
    # localities rather than returning an incompletely searched result.
    flat=[[(sid,rid,line,bbox(line)) for sid,rid,lines in g for line in lines] for g in groups]
    if len(flat[0])*len(flat[1])>250000: return {'status':'ambiguous'}
    hits=[]
    comparisons=0
    for aid,arid,a,ab in flat[0]:
        for bid,brid,b,bb in flat[1]:
            if aid==bid or arid==brid: continue
            if not boxes_near(ab,bb,0.00002,0.00004): continue
            if overlapping(a,b): continue
            comparisons += len(a)+len(b)
            if comparisons>1000000: return {'status':'ambiguous'}
            for point in endpoint_hits(a,b)+endpoint_hits(b,a)+shared_vertex_hits(a,b):
                if not any(near(point,h) for h in hits):
                    hits.append(point)
                    # Never arbitrarily select one of two geometrically separate junctions.
                    if len(hits)>1: return {'status':'ambiguous','match_count':len(hits)}
    if not hits: return {'status':'not_found'}
    lng,lat=hits[0]
    label=' / '.join(roads)+' '+locality
    return {'status':'matched','lat':lat,'lng':lng,'query':label,'display':label,'provider':'linz_road_intersection'}

# Only the POCSAG junction candidate resolver uses these fallbacks.
# Keep the existing strict lookup used by FLEX/FENZ unchanged.
POCSAG_SUFFIXES = (
    'ROAD','STREET','AVENUE','DRIVE','LANE','PLACE','CRESCENT','TERRACE',
    'COURT','WAY','HIGHWAY','BOULEVARD','CLOSE','GROVE','PARADE','SQUARE',
    'CIRCLE','MOTORWAY','EXPRESSWAY','RISE','TRACK','WALK','QUAY',
    'ESPLANADE','MEWS','LOOP','GLADE','LINE'
)
LOCALITY_BOUNDARY_M = 500

def select_unique(results):
    match = None
    for result in results:
        if result['status']=='matched':
            if match is not None: return {'status':'ambiguous'}
            match=result
        elif result['status']!='not_found':
            return result
    return match or {'status':'not_found'}

def lookup_missing_suffix(db, roads, locality):
    # Exact stem plus a recognized suffix only; never edit the stem or guess
    # the locality. The candidate must physically intersect the first road.
    keys=sorted({name_key(roads[1]+' '+suffix) for suffix in POCSAG_SUFFIXES})
    loc=norm(locality)
    try:
        with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro',uri=True) as con:
            if con.execute("SELECT value FROM metadata WHERE key='schema_version'").fetchone()!=('1',):
                return {'status':'unsupported_index'}
            sql='SELECT n.name,s.suburb,s.city,s.district FROM road_names n JOIN sections s ON s.section_id=n.section_id WHERE n.name IN ('+','.join('?' for _ in keys)+')'
            names={name for name,suburb,city,district in con.execute(sql,keys)
                   if name!=name_key(roads[0]) and loc in localities(suburb,city,district)}
    except (sqlite3.Error,OSError,ValueError):
        return {'status':'index_unavailable'}
    if len(names)>8: return {'status':'ambiguous'}
    result=select_unique(lookup(db,[roads[0],name],locality) for name in sorted(names))
    if result['status']=='matched': result['provider']='linz_road_intersection_suffix'
    return result

def distance_to_line_m(point,line):
    sx=111320*math.cos(math.radians(point[1])); sy=110574
    best=math.inf
    for a,b in zip(line,line[1:]):
        x=(a[0]-point[0])*sx; y=(a[1]-point[1])*sy
        dx=(b[0]-a[0])*sx; dy=(b[1]-a[1])*sy
        length2=dx*dx+dy*dy
        t=max(0,min(1,-(x*dx+y*dy)/length2)) if length2 else 0
        best=min(best,math.hypot(x+t*dx,y+t*dy))
    return best

def lookup_boundary(db,roads,locality):
    # Derive the district from sections of the named roads in the reported
    # locality. Never drop locality constraints or search nationwide.
    loc=norm(locality)
    keys=[name_key(r) for r in roads]
    try:
        with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro',uri=True) as con:
            rows=con.execute('SELECT s.suburb,s.city,s.district,s.geometry FROM road_names n JOIN sections s ON s.section_id=n.section_id WHERE n.name IN (?,?)',keys)
            evidence=[]; districts={}
            for suburb,city,district,geom in rows:
                if not district or loc not in localities(suburb,city,district): continue
                districts[norm(district)]=district
                evidence.append(json.loads(geom))
                if len(evidence)>2*MAX_SECTIONS or len(districts)>1: return {'status':'ambiguous'}
    except (sqlite3.Error,OSError,ValueError):
        return {'status':'index_unavailable'}
    if len(districts)!=1 or loc in districts: return {'status':'not_found'}
    district=next(iter(districts.values()))
    result=lookup(db,roads,district)
    if result['status']!='matched': return result
    point=(result['lng'],result['lat'])
    distance=min((distance_to_line_m(point,line) for lines in evidence for line in lines),default=math.inf)
    if distance>LOCALITY_BOUNDARY_M: return {'status':'not_found'}
    label=result['query']+' (reported locality: '+locality+')'
    return {**result,'query':label,'display':label,'provider':'linz_road_intersection_district',
            'locality_distance_m':round(distance,1)}

def lookup_candidates(db, candidates):
    """Exact results first. Only POCSAG gets bounded suffix/boundary fallbacks.
    Never pick an arbitrary result among multiple plausible junctions."""
    if not isinstance(candidates,list) or not 1<=len(candidates)<=6:
        return {'status':'unsupported_format'}
    seen=set()
    validated=[]
    for candidate in candidates:
        if not isinstance(candidate,dict):
            return {'status':'unsupported_format'}
        roads=candidate.get('roads')
        locality=candidate.get('locality')
        missing=candidate.get('missingSuffix',False)
        if (not isinstance(roads,list) or len(roads)!=2
                or any(not isinstance(x,str) or not 1<=len(x)<=120 for x in roads)
                or not isinstance(locality,str) or not 1<=len(locality)<=120
                or not isinstance(missing,bool)):
            return {'status':'unsupported_format'}
        keys=tuple(name_key(r) for r in roads)
        if not all(keys) or not norm(locality): return {'status':'unsupported_format'}
        key=(keys if missing else tuple(sorted(keys)),norm(locality),missing)
        if key in seen: continue
        seen.add(key)
        validated.append((roads,locality,missing))
    explicit=[(roads,locality) for roads,locality,missing in validated if not missing]
    if explicit:
        result=select_unique(lookup(db,roads,locality) for roads,locality in explicit)
        if result['status']!='not_found': return result
        return select_unique(lookup_boundary(db,roads,locality) for roads,locality in explicit)
    return select_unique(lookup_missing_suffix(db,roads,locality) for roads,locality,_ in validated)


def main():
    p=argparse.ArgumentParser()
    sub=p.add_subparsers(dest='cmd',required=True)
    b=sub.add_parser('build'); b.add_argument('archive'); b.add_argument('database')
    l=sub.add_parser('lookup'); l.add_argument('database'); l.add_argument('road1'); l.add_argument('road2'); l.add_argument('locality')
    args=p.parse_args()
    try:
        if args.cmd=='build': build(args.archive,args.database)
        else: print(json.dumps(lookup(args.database,[args.road1,args.road2],args.locality),ensure_ascii=False))
    except (ValueError,TypeError,KeyError,OSError,sqlite3.Error,zipfile.BadZipFile) as exc:
        print('ERROR:',exc,file=sys.stderr); return 1
    return 0
if __name__=='__main__': sys.exit(main())
