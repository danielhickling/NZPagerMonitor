#!/usr/bin/env python3
"""ALNZ LINZ offline address index. Standard-library Python 3 only."""
import argparse, csv, io, json, math, os, re, sqlite3, sys, tempfile, unicodedata, zipfile
from pathlib import Path

TYPES = {
    'RD':'ROAD','ST':'STREET','AV':'AVENUE','AVE':'AVENUE','CT':'COURT',
    'CR':'CRESCENT','CRES':'CRESCENT','DR':'DRIVE','LN':'LANE','PL':'PLACE',
    'TCE':'TERRACE','TER':'TERRACE','HWY':'HIGHWAY','BLVD':'BOULEVARD',
    'BVD':'BOULEVARD','PKWY':'PARKWAY','GR':'GROVE','CL':'CLOSE',
    'PDE':'PARADE','SQ':'SQUARE','MTWY':'MOTORWAY','CIR':'CIRCLE',
}
DIRECTIONS = {'N':'NORTH','S':'SOUTH','E':'EAST','W':'WEST'}
REQUIRED = {'address_id','full_address_number','full_road_name','full_address',
    'unit','address_number','address_number_suffix','address_number_high',
    'suburb_locality','town_city','territorial_authority','address_lifecycle',
    'shape_X','shape_Y'}
NUMBER = re.compile(r'^(?:[A-Z0-9]+/)?\d+[A-Z]?(?:-\d+[A-Z]?)?$')

def norm(value):
    value = unicodedata.normalize('NFKD', str(value or ''))
    value = ''.join(c for c in value if not unicodedata.combining(c)).upper()
    value = re.sub(r'[’\']', '', value)
    value = re.sub(r'\s*/\s*', '/', value)
    value = re.sub(r'\s*[-–—]\s*', '-', value)
    value = re.sub(r'[^A-Z0-9/\-]+', ' ', value)
    return ' '.join(value.split())

def road_key(value):
    parts = norm(value).split()
    if not parts: return ''
    if len(parts) >= 2 and parts[-1] in set(DIRECTIONS) | set(DIRECTIONS.values()) and (parts[-2] in TYPES or parts[-2] in TYPES.values()):
        parts[-1] = DIRECTIONS.get(parts[-1], parts[-1])
        parts[-2] = TYPES.get(parts[-2], parts[-2])
    else:
        parts[-1] = TYPES.get(parts[-1], parts[-1])
    return ' '.join(parts)

def address_road_keys(value):
    """Equivalent spellings for numbered-address lookup, without rebuilding
    older LINZ indexes. A road-type abbreviation before the literal CENTRAL
    qualifier is equivalent to the full type; the qualifier itself is never
    removed, inferred or substituted with a different direction.
    """
    key = road_key(value)
    parts = key.split()
    keys = {key}
    if len(parts) >= 3 and parts[-1] == 'CENTRAL':
        full_type = TYPES.get(parts[-2], parts[-2])
        if full_type in TYPES.values():
            spellings = {full_type} | {short for short, full in TYPES.items() if full == full_type}
            keys.update(' '.join(parts[:-2] + [spelling, 'CENTRAL']) for spelling in spellings)
    return keys

def number_key(value):
    return norm(value).lstrip('/')

def localities(suburb, city, district):
    # Preserve order and allow omission of any one or two geographic fields.
    fields = [norm(x) for x in (suburb,city,district)]
    out = set()
    for mask in range(1,8):
        parts = []
        for i, field in enumerate(fields):
            if mask & (1 << i) and field and field not in parts: parts.append(field)
        if parts: out.add(' '.join(parts))
    return out

def build(archive, target, replace=False):
    target = Path(target).resolve()
    if target.exists() and not replace: raise ValueError('Database already exists; use --replace only for a deliberate update.')
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=target.name+'.', suffix='.building', dir=target.parent)
    os.close(fd)
    conn = None
    scanned=inserted=noncurrent=invalid=0
    try:
        conn = sqlite3.connect(name)
        conn.execute('PRAGMA journal_mode=DELETE')
        conn.execute('PRAGMA synchronous=NORMAL')
        conn.execute('PRAGMA temp_store=FILE')
        conn.execute('PRAGMA cache_size=-65536')
        conn.executescript('''CREATE TABLE addresses (
          address_id INTEGER PRIMARY KEY, number_key TEXT NOT NULL,
          road_key TEXT NOT NULL, full_address TEXT NOT NULL,
          unit TEXT, suburb TEXT, city TEXT, district TEXT,
          latitude REAL NOT NULL, longitude REAL NOT NULL);
          CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);''')
        with zipfile.ZipFile(archive) as z:
            with z.open('nz-addresses.csv') as f:
                reader = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
                missing=REQUIRED-set(reader.fieldnames or [])
                if missing: raise ValueError('Missing columns: '+', '.join(sorted(missing)))
                batch=[]
                for row in reader:
                    scanned+=1
                    if norm(row['address_lifecycle'])!='CURRENT': noncurrent+=1; continue
                    try:
                        aid=int(row['address_id']); lat=float(row['shape_Y']); lon=float(row['shape_X'])
                        if not (math.isfinite(lat) and math.isfinite(lon) and -90<=lat<=90 and -180<=lon<=360): raise ValueError('Invalid coordinates')
                        if lon>180: lon-=360
                        number=number_key(row['full_address_number']); road=road_key(row['full_road_name'])
                        if not number or not road: raise ValueError('Missing number or road')
                    except (ValueError,TypeError): invalid+=1; continue
                    batch.append((aid,number,road,row['full_address'],row['unit'],row['suburb_locality'],row['town_city'],row['territorial_authority'],lat,lon))
                    if len(batch)>=10000:
                        conn.executemany('INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?,?)',batch); inserted+=len(batch); batch.clear()
                    if scanned%250000==0: print(f'Scanned {scanned:,}; indexed {inserted:,}',flush=True)
                if batch: conn.executemany('INSERT INTO addresses VALUES (?,?,?,?,?,?,?,?,?,?)',batch); inserted+=len(batch)
        if not inserted: raise ValueError('No current address records indexed.')
        print('Building search index…',flush=True)
        conn.execute('CREATE INDEX ix_address ON addresses(number_key,road_key)')
        conn.execute('CREATE INDEX ix_road ON addresses(road_key)')
        meta={'schema_version':'1','source':'Toitū Te Whenua Land Information New Zealand (LINZ), NZ Addresses, CC BY 4.0','archive':Path(archive).name,'scanned':scanned,'indexed':inserted,'noncurrent':noncurrent,'invalid':invalid}
        conn.executemany('INSERT INTO metadata VALUES (?,?)',[(k,str(v)) for k,v in meta.items()]); conn.commit()
        if conn.execute('PRAGMA quick_check').fetchone()[0]!='ok': raise ValueError('SQLite integrity check failed')
        conn.close(); conn=None
        if target.exists() and not replace: raise ValueError('Target appeared during import; not overwritten.')
        os.replace(name,target)
        print(json.dumps(meta,indent=2,ensure_ascii=False)); print('Database:',target)
    finally:
        if conn is not None: conn.close()
        if os.path.exists(name): os.unlink(name)

def lookup(db, address):
    query=norm(address)
    query=re.sub(r'(?:^| )NEW ZEALAND$', '',query).strip()
    query=query.lstrip('/')
    words=query.split()
    if len(words)<3 or len(words)>40 or not NUMBER.fullmatch(words[0]): return {'status':'unsupported_format'}
    number=words[0]
    # Each possible road/locality boundary is tested. No fuzzy/nearest match.
    splits={}
    for i in range(2,len(words)):
        for key in address_road_keys(' '.join(words[1:i])):
            splits.setdefault(key,set()).add(' '.join(words[i:]))
    keys=list(splits)
    uri=Path(db).resolve().as_uri()+'?mode=ro'
    matches={}
    with sqlite3.connect(uri,uri=True) as conn:
        sql='SELECT address_id,road_key,full_address,unit,suburb,city,district,latitude,longitude FROM addresses WHERE number_key=? AND road_key IN ('+','.join('?' for _ in keys)+')'
        for aid,road,full,unit,suburb,city,district,lat,lon in conn.execute(sql,[number,*keys]):
            if splits[road] & localities(suburb,city,district):
                matches[aid]={'address_id':aid,'address':full,'lat':lat,'lng':lon}
    if len(matches)==1: return {'status':'matched',**next(iter(matches.values()))}
    return {'status':'ambiguous' if matches else 'not_found','match_count':len(matches)}

def lookup_pocsag_unit(db, address):
    """Unit or parent property reference; never override an ambiguous unit."""
    query = re.sub(r'(?:^| )NEW ZEALAND$', '', norm(address)).strip().lstrip('/')
    unit = re.fullmatch(r'[A-Z0-9]{1,12}/(\d+[A-Z]? +[^/]+)', query)
    if not unit:
        return {'status':'unsupported_format'}
    exact = lookup(db, query)
    if exact['status'] != 'not_found':
        return exact
    base = lookup(db, unit.group(1))
    if base['status'] == 'matched':
        return {**base, 'provider':'linz_unit_reference'}
    # A single letter may be represented as a house-number suffix rather than
    # a separate flat. Treat this only as an approximate property reference,
    # never an exact unit match. Do not try on ambiguous parent addresses.
    alternative = re.fullmatch(r'([A-Z])/(\d+) (.+)', query)
    if base['status'] == 'not_found' and alternative:
        letter, number, rest = alternative.groups()
        suffix = lookup(db, number + letter + ' ' + rest)
        if suffix['status'] == 'matched':
            return {**suffix, 'provider':'linz_unit_reference'}
        return suffix
    return base


def main():
    ap=argparse.ArgumentParser(); sub=ap.add_subparsers(dest='cmd',required=True)
    b=sub.add_parser('build'); b.add_argument('archive'); b.add_argument('database'); b.add_argument('--replace',action='store_true')
    q=sub.add_parser('lookup'); q.add_argument('database'); q.add_argument('address')
    args=ap.parse_args()
    try:
        if args.cmd=='build': build(args.archive,args.database,args.replace)
        else: print(json.dumps(lookup(args.database,args.address),ensure_ascii=False))
    except (OSError,ValueError,sqlite3.Error,zipfile.BadZipFile) as e:
        print('ERROR:',e,file=sys.stderr); return 1
    return 0
if __name__=='__main__': sys.exit(main())
