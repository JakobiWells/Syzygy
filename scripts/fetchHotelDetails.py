"""Downloads hotel details from OpenStreetMap: stars, rooms, Wi-Fi, pools and so
on, plus beaches near the paths. buildHotelDetails.py matches them to our hotels.

Data is (c) OpenStreetMap contributors, ODbL. It comes through QLever, a free
query service for the whole OpenStreetMap database run by the University of
Freiburg, so be gentle with it.

Usage: python3 scripts/fetchHotelDetails.py osm.json
"""
import collections, json, os, re, sys, time, urllib.parse, urllib.request

PREFIX = '''PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
PREFIX qlss: <https://qlever.cs.uni-freiburg.de/spatialSearch/>
'''
KEYS = ('stars rooms beds internet_access internet_access:fee swimming_pool air_conditioning breakfast wheelchair parking bar restaurant '
        'pets dog check_in check_out description description:en image wikimedia_commons wikidata start_date building:levels email contact:email '
        'website contact:website url phone contact:phone addr:housenumber addr:street addr:city addr:postcode name:en').split()
STAY = 'VALUES ?t { "hotel" "guest_house" "hostel" "motel" "apartment" "resort" "chalet" "camp_site" } ?s osmkey:tourism ?t .'

def ask(q):
    for k in range(5):
        try:
            r = urllib.request.Request('https://qlever.dev/api/osm-planet', data=urllib.parse.urlencode({'query': PREFIX + q}).encode(),
                                       headers={'Accept': 'text/tab-separated-values', 'User-Agent': 'syzygy-build/1.0 (https://syzygy.jakobiwells.com)'})
            rows = urllib.request.urlopen(r, timeout=300).read().decode().split('\n')[1:]
            return [[re.sub(r'^"(.*)"(@[\w-]+|\^\^.*)?$', r'\1', c, flags=re.S) for c in row.split('\t')] for row in rows if row]
        except Exception as e:
            print('  retry', repr(e)[:90], getattr(e, 'read', lambda: b'')()[:200], flush=True)
            time.sleep(5 + 10 * k)
    raise SystemExit('query service is not answering')

here = os.path.dirname(os.path.abspath(__file__))
cells = {tuple(map(int, c.split('_'))) for c in json.load(open(os.path.join(here, '../public/hotels/index.json')))}
inside = lambda x, y: (int(y // 1), int(x // 1)) in cells

stays = {}
for s, t, name, la, lo in ask('SELECT ?s ?t ?n (geof:latitude(geof:centroid(?w)) AS ?la) (geof:longitude(geof:centroid(?w)) AS ?lo) WHERE { ' + STAY + ' ?s osmkey:name ?n . ?s geo:hasGeometry/geo:asWKT ?w }'):
    x, y = float(lo), float(la)
    if inside(x, y):
        stays[s] = {'x': round(x, 5), 'y': round(y, 5), 'tourism': t, 'name': name}
print(len(stays), 'places to stay in our cells', flush=True)

for k in KEYS:
    n = 0
    for s, v in ask(f'SELECT ?s ?v WHERE {{ {STAY} ?s <https://www.openstreetmap.org/wiki/Key:{k}> ?v }}'):
        if s in stays:
            stays[s][k] = v
            n += 1
    print(f'{k}: {n}', flush=True)

n = 0
for s, d in ask('SELECT ?s (MIN(?d) AS ?m) WHERE { ' + STAY + ''' ?s geo:hasGeometry/geo:asWKT ?w .
  SERVICE qlss: { _:c qlss:algorithm qlss:libspatialjoin ; qlss:joinType qlss:within-dist ; qlss:left ?w ; qlss:right ?v ; qlss:maxDistance 25 ; qlss:bindDistance ?d .
    { ?p osmkey:leisure "swimming_pool" . ?p geo:hasGeometry/geo:asWKT ?v } } } GROUP BY ?s'''):
    if s in stays:
        stays[s]['pool_near'] = True
        n += 1
print('pools next to', n, flush=True)

beaches = []
for w in ask('SELECT ?w WHERE { ?s osmkey:natural "beach" . ?s geo:hasGeometry/geo:asWKT ?w }'):
    pts = [(float(a), float(b)) for a, b in re.findall(r'(-?\d+\.?\d*) (-?\d+\.?\d*)', w[0])]
    if pts and inside(*pts[0]):
        beaches.append([[round(a, 5), round(b, 5)] for a, b in pts])
print(len(beaches), 'beaches', flush=True)
json.dump({'stays': [{'id': re.sub(r'.*openstreetmap.org/|>', '', s), **v} for s, v in stays.items()], 'beaches': beaches}, open(sys.argv[1], 'w'), ensure_ascii=False)
