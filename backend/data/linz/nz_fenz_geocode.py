#!/usr/bin/env python3
"""Read-only FENZ coordinate corroboration and exact address lookup.
NZTM parameters: LINZ LINZS25002, EPSG:2193. CAD offsets are inferred, not official.
No external geocoding or database modifications.
"""
import json, math, re, sqlite3, sys
from pathlib import Path
from nz_linz import lookup, lookup_pocsag_unit, norm, road_key, localities

def inverse_nztm(east, north):
    a=6378137.0; f=1/298.257222101; k=.9996
    es=f*(2-f); ep=es/(1-es)
    m=(north-10000000)/k
    mu=m/(a*(1-es/4-3*es**2/64-5*es**3/256))
    e1=(1-math.sqrt(1-es))/(1+math.sqrt(1-es))
    p=mu+(3*e1/2-27*e1**3/32)*math.sin(2*mu)+(21*e1**2/16-55*e1**4/32)*math.sin(4*mu)+151*e1**3/96*math.sin(6*mu)+1097*e1**4/512*math.sin(8*mu)
    sp=math.sin(p); cp=math.cos(p); t=math.tan(p)**2; c=ep*cp**2
    v=a/math.sqrt(1-es*sp**2); rho=a*(1-es)/(1-es*sp**2)**1.5
    d=(east-1600000)/(v*k)
    lat=p-(v*math.tan(p)/rho)*(d*d/2-(5+3*t+10*c-4*c*c-9*ep)*d**4/24+(61+90*t+298*c+45*t*t-252*ep-3*c*c)*d**6/720)
    lon=math.radians(173)+(d-(1+2*t+c)*d**3/6+(5-2*c+28*t-3*c*c+8*ep+24*t*t)*d**5/120)/cp
    return math.degrees(lat),math.degrees(lon)

def decode_xy(xy):
    if not isinstance(xy,list) or len(xy)!=2 or any(type(x) is not int for x in xy): return None
    x,y=xy
    if any(not 10**7 <= abs(v) <= 9999999999 for v in xy): return None
    e=(2147483647+x)/1000
    n=(6147483647+y)/1000
    # Mainland only; reject out-of-range values before projection.
    if not (1050000<=e<=2200000 and 4750000<=n<=6250000): return None
    lat,lng=inverse_nztm(e,n)
    if not (-48<=lat<=-33 and 165<=lng<=180): return None
    return lat,lng

def distance(a,b):
    lat1,lon1=map(math.radians,a); lat2,lon2=map(math.radians,b)
    h=math.sin((lat2-lat1)/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
    return 12742000*math.asin(min(1,math.sqrt(h)))

def road_splits(query):
    parts=norm(query).split()
    if len(parts)>40: return {}
    splits={}
    for i in range(1,len(parts)):
        splits.setdefault(road_key(' '.join(parts[:i])),set()).add(' '.join(parts[i:]))
    return splits

def street_reference(db, roads):
    """Choose No. 1, else the lowest plain positive house number, within
    one exact and unambiguous LINZ road/locality grouping.
    """
    splits={}
    for q in roads[:4]:
        if not isinstance(q,str) or not 1 <= len(q) <= 510:
            continue
        for key,loc in road_splits(q).items():
            splits.setdefault(key,set()).update(loc)
    if not splits:
        return None
    keys=sorted(splits)
    sql=('SELECT address_id,number_key,road_key,full_address,unit,suburb,city,district,latitude,longitude '
         'FROM addresses WHERE road_key IN ('+','.join('?' for _ in keys)+')')
    group=None
    lowest=None
    winners=[]
    with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro',uri=True) as con:
        for aid,num,road,full,unit,suburb,city,district,lat,lng in con.execute(sql,keys):
            if not splits[road] & localities(suburb,city,district):
                continue
            # A broad city-only match may cover several different suburbs.
            # Even if one has No. 1, do not choose an arbitrary locality.
            candidate=(road,norm(suburb),norm(city),norm(district))
            if group is None:
                group=candidate
            elif group != candidate:
                return None
            # Do not manufacture a simple street number from a flat, suffix,
            # numbered range or a zero-number record.
            if norm(unit) or not isinstance(num,str) or not re.fullmatch(r'[1-9][0-9]*',num) or len(num)>9:
                continue
            value=int(num)
            point=dict(lat=lat,lng=lng,query=full,display=full,
                       provider='linz_road_reference',approximate=True)
            if lowest is None or value < lowest:
                lowest=value
                winners=[point]
            elif value == lowest:
                winners.append(point)
    return winners[0] if len(winners)==1 else None

def corroborate_road(db, roads, xy, max_m=300):
    # LINZ address points are evidence of road + locality, not a road centreline.
    # Use a narrow geographic window; require exact normalized locality and road.
    splits={}
    for q in roads[:4]:
        for key,loc in road_splits(q).items(): splits.setdefault(key,set()).update(loc)
    if not splits: return None
    lat,lng=xy
    dlat=max_m/110000; dlng=max_m/(110000*math.cos(math.radians(lat)))
    keys=list(splits)
    with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro',uri=True) as con:
        sql='SELECT road_key,suburb,city,district,latitude,longitude FROM addresses WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? AND road_key IN ('+','.join('?' for _ in keys)+')'
        for road,suburb,city,district,a,b in con.execute(sql,[lat-dlat,lat+dlat,lng-dlng,lng+dlng,*keys]):
            if splits[road] & localities(suburb,city,district) and distance(xy,(a,b))<=max_m: return True
    return False

def corroborate_intersection(db, intersection, xy, max_m=300):
    # Strictly require two DISTINCT exact LINZ road names and the explicit
    # locality, each represented by an address point within the radius.
    # One SQLite scan for both roads; this is NOT road-centreline geometry.
    if not isinstance(intersection, dict): return False
    roads = intersection.get('roads')
    locality = intersection.get('locality')
    if not isinstance(roads, list) or len(roads) != 2: return False
    if any(not isinstance(r, str) or not 1 <= len(r) <= 120 for r in roads): return False
    if not isinstance(locality, str) or not 1 <= len(locality) <= 120: return False
    keys = {road_key(r) for r in roads}
    loc = norm(locality)
    if len(keys) != 2 or '' in keys or not loc: return False
    lat, lng = xy
    dlat = max_m / 110000
    dlng = max_m / (110000 * math.cos(math.radians(lat)))
    found = set()
    with sqlite3.connect(Path(db).resolve().as_uri()+'?mode=ro', uri=True) as con:
        sql = ('SELECT road_key,suburb,city,district,latitude,longitude FROM addresses '
               'WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? '
               'AND road_key IN (?,?)')
        args = [lat-dlat, lat+dlat, lng-dlng, lng+dlng, *sorted(keys)]
        for road, suburb, city, district, a, b in con.execute(sql, args):
            if road in found: continue
            if loc in localities(suburb, city, district) and distance(xy, (a,b)) <= max_m:
                found.add(road)
                if found == keys: return True
    return False

def resolve(db,context):
    xy=decode_xy(context.get('xy'))
    addresses=context.get('addresses',[])
    # Prefer unambiguous exact LINZ match. Candidate order is explicit street address first.
    for q in addresses[:4]:
        if not isinstance(q,str) or len(q)>512: continue
        # A clearly supplied compound unit/property address may resolve to the
        # parent building, but its map pin must stay approximate.
        is_unit=re.match(r'^[A-Z0-9]{1,12}/\d+[A-Z]?\s+',norm(q))
        r=lookup_pocsag_unit(db,q) if is_unit else lookup(db,q)
        if r.get('status')=='ambiguous': return None
        if r.get('status')!='matched': continue
        result=dict(lat=r['lat'],lng=r['lng'],query=r['address'],display=r['address'],provider=r.get('provider','linz'))
        if r.get('provider')=='linz_unit_reference':
            return dict(result,approximate=True)
        if xy and distance(xy,(r['lat'],r['lng']))<=250:
            result.update(lat=xy[0],lng=xy[1],provider='fenz_xy_validated',display=r['address'])
        return result
    # Only use road-only corroboration if there was no claimed house number.
    if not addresses and xy and corroborate_road(db,context.get('roads',[]),xy):
        return dict(lat=xy[0],lng=xy[1],query=context['roads'][0],display=context['roads'][0],provider='fenz_xy_road_validated')
    # Cross-street fallback is restricted to locality-only messages. No
    # interpolation, guessing or fallback on a failed explicit street address.
    intersection = context.get('intersection')
    if not addresses and not context.get('roads') and xy and not context.get('nonIncident') and corroborate_intersection(db, intersection, xy):
        label = ' / '.join(intersection['roads']) + ' ' + intersection['locality']
        return dict(lat=xy[0],lng=xy[1],query=label,display=label,provider='fenz_xy_cross_streets_validated')
    # Revision 003: use actual offline road-section geometry ONLY for
    # locality/cross-street-only dispatches lacking an explicit XY point.
    if not addresses and not context.get('roads') and context.get('xy') is None and intersection and not context.get('nonIncident'):
        from nz_road_intersections import lookup as lookup_intersection
        road_db=Path(db).with_name('nz_road_sections.db')
        result=lookup_intersection(road_db,intersection.get('roads'),intersection.get('locality'))
        if result.get('status')=='matched': return result
    # No. 1, or the lowest unambiguous house number in the same locality,
    # is a street reference only, not an incident address.
    if (context.get('allowRoadReference') is True and not addresses
            and context.get('xy') is None and not intersection
            and not context.get('nonIncident')):
        return street_reference(db, context.get('roads', []))
    return None

if __name__=='__main__':
    try:
        print(json.dumps(resolve(sys.argv[1],json.load(sys.stdin))))
    except (ValueError,TypeError,KeyError,sqlite3.Error,OSError):
        print('null')
