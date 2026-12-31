"""Street addresses for the bundled hotels, from the same Overture Maps release.

Usage (after buildHotels.py): python3 scripts/fetchHotelAddresses.py addresses.json
"""
import collections, json, os, re, sys, urllib.request
import duckdb

xml = urllib.request.urlopen('https://overturemaps-us-west-2.s3.amazonaws.com/?list-type=2&prefix=release/&delimiter=/').read().decode()
release = os.environ.get('OVERTURE_RELEASE') or sorted(re.findall(r'release/(\d{4}[^/<]*)/', xml))[-1]
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET http_timeout=120000; SET http_retries=6")

tiles = collections.defaultdict(list)
for c in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'hotels', 'index.json'))):
    la, ln = map(int, c.split('_'))
    tiles[(la // 10, ln // 10)].append((la, ln))
out = []
for n, (_, cs) in enumerate(sorted(tiles.items()), 1):
    la0, la1 = min(c[0] for c in cs), max(c[0] for c in cs) + 1
    ln0, ln1 = min(c[1] for c in cs), max(c[1] for c in cs) + 1
    out += con.execute(f"""
      SELECT coalesce(names.common['en'], names.primary), round(bbox.xmin, 4), round(bbox.ymin, 4),
             addresses[1].freeform, addresses[1].locality, addresses[1].postcode, emails[1], brand.names.primary
      FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*')
      WHERE bbox.xmin >= {ln0} AND bbox.xmin < {ln1} AND bbox.ymin >= {la0} AND bbox.ymin < {la1}
        AND taxonomy.hierarchy[1] = 'lodging' AND confidence >= 0.6""").fetchall()
    print(f'{n}/{len(tiles)}', flush=True)
json.dump(out, open(sys.argv[1], 'w'), ensure_ascii=False)
