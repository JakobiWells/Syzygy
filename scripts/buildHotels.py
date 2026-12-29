"""Bundles places to stay near upcoming eclipse paths into public/hotels/.

Source: Overture Maps places (CDLA Permissive 2.0, free for commercial use).
One small JSON file per 1-degree map cell, so the site only loads what's on
screen and there is no hotel server to keep running.

Usage:
  pip install duckdb
  node scripts/exportCells.mjs > cells.json
  python3 scripts/buildHotels.py cells.json
"""
import collections, json, math, os, re, shutil, sys, urllib.request
import duckdb

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'hotels')
TYPES = {'hotel': 'Hotel', 'motel': 'Motel', 'resort': 'Resort', 'beach_resort': 'Resort', 'hostel': 'Hostel',
         'bed_and_breakfast': 'B&B', 'inn': 'Inn', 'guest_house': 'Guest house', 'lodge': 'Lodge',
         'country_house': 'Country house', 'service_apartment': 'Apartments', 'lodging': 'Place to stay'}

release = os.environ.get('OVERTURE_RELEASE')
if not release:
    xml = urllib.request.urlopen('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/').read().decode()
    release = sorted(re.findall(r'release/(\d{4}[^/<]*)/', xml))[-1]
print('Overture release', release)

# Entries tagged only as "lodging" are often mislabelled shops or villages, so
# they need a hotel-like name or a real website to count
HOTELISH = re.compile(r'hotel|hôtel|hotal|hostel|hostal|motel|\binn\b|resort|lodge|guest|\bb&b\b|bed (and|&) breakfast|suites?\b|pension|pensi[oó]n|pousada|posada|parador|albergue|auberge|g[iî]te|riad|dar |villas?\b|apart|aparthotel|residenc|r[eé]sidence|caba[nñ]a|cottage|chalet|camp|cruise|dahab|finca|casa rural|quinta|hospeda|alojamento|alojamiento|فندق|نزل|شقق|منتجع|اوتيل|أوتيل|استراحة|شاليه', re.I)

cells = {tuple(map(int, c.split('_'))) for by in json.load(open(sys.argv[1])).values() for c in by}
tiles = collections.defaultdict(list)
for la, ln in cells:
    tiles[(math.floor(la / 10), math.floor(ln / 10))].append((la, ln))

con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET http_timeout=120000; SET http_retries=6")
src = f"s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*"
out = collections.defaultdict(list)
for n, (tile, cs) in enumerate(sorted(tiles.items()), 1):
    la0, la1 = min(c[0] for c in cs), max(c[0] for c in cs) + 1
    ln0, ln1 = min(c[1] for c in cs), max(c[1] for c in cs) + 1
    rows = con.execute(f"""
      SELECT names.primary, names.common['en'], bbox.xmin, bbox.ymin, taxonomy.primary, websites[1], phones[1], confidence
      FROM read_parquet('{src}')
      WHERE bbox.xmin >= {ln0} AND bbox.xmin < {ln1} AND bbox.ymin >= {la0} AND bbox.ymin < {la1}
        AND taxonomy.hierarchy[1] = 'lodging' AND confidence >= 0.6
        AND coalesce(operating_status, 'open') = 'open'""").fetchall()
    kept = 0
    for name, en, x, y, kind, web, phone, conf in rows:
        cell = (math.floor(y), math.floor(x))
        if cell not in cells or kind not in TYPES or not name:
            continue
        web = re.sub(r'^https?://(www\.)?', '', web or '').rstrip('/')
        if len(web) > 90 or re.search(r'facebook\.com|instagram\.com|booking\.com|airbnb\.', web):
            web = ''
        if kind == 'lodging' and not (HOTELISH.search(name) or HOTELISH.search(en or '') or (web and conf >= 0.8)):
            continue
        out[cell].append([(en or name).strip()[:70], round(x, 4), round(y, 4), TYPES[kind], web, phone or '', conf])
        kept += 1
    print(f'{n}/{len(tiles)} {tile} {len(rows)} found, {kept} kept', flush=True)

shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
total = 0
for (la, ln), hs in out.items():
    seen, uniq = set(), []
    for h in sorted(hs, key=lambda h: -h[6]):                     # best-attested first
        k = (re.sub(r'\W+', '', h[0].lower())[:24], round(h[1], 2), round(h[2], 2))
        if k not in seen:
            seen.add(k)
            uniq.append(h[:6])
    total += len(uniq)
    json.dump(uniq, open(f'{OUT}/{la}_{ln}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
json.dump(sorted(f'{la}_{ln}' for la, ln in out), open(f'{OUT}/index.json', 'w'), separators=(',', ':'))
print(total, 'places in', len(out), 'cells')
