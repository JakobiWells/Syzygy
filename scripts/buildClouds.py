"""Works out the odds of clear sky at eclipse time near upcoming paths.

Source: NASA POWER hourly cloud amount (CERES satellites, 2001 onward), free
and open. For each 1-degree cell it takes the hour of maximum eclipse on the
11 days around the eclipse date, every year on record.

Writes public/clouds/<cat>.json: { "lat_lng": [average cloud %, % of days mostly clear] }
Usage: python3 scripts/buildClouds.py cells.json
"""
import concurrent.futures as cf, datetime as dt, json, os, sys, time, urllib.request

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'clouds')
FIRST, LAST = 2001, dt.date.today().year - 1
MOSTLY_CLEAR = 30      # percent cloud
os.makedirs(OUT, exist_ok=True)

def fetch(cell, peak):
    la, ln = map(int, cell.split('_'))
    url = ('https://power.larc.nasa.gov/api/temporal/hourly/point?parameters=CLOUD_AMT&community=RE'
           f'&longitude={ln + 0.5}&latitude={la + 0.5}&start={FIRST}0101&end={LAST}1231&format=JSON&time-standard=UTC')
    for attempt in range(6):
        try:
            d = json.load(urllib.request.urlopen(url, timeout=120))['properties']['parameter']['CLOUD_AMT']
            break
        except Exception as e:
            if attempt == 5: raise
            time.sleep(4 * (attempt + 1))
    t = dt.datetime.fromtimestamp(peak, dt.timezone.utc)
    vals = []
    for y in range(FIRST, LAST + 1):
        for off in range(-5, 6):
            a = t.replace(year=y) + dt.timedelta(days=off)
            b = a + dt.timedelta(hours=1)
            v0, v1 = d.get(a.strftime('%Y%m%d%H'), -999), d.get(b.strftime('%Y%m%d%H'), -999)
            if v0 >= 0 and v1 >= 0:
                f = a.minute / 60
                vals.append(v0 * (1 - f) + v1 * f)
    if len(vals) < 100: return cell, None
    return cell, [round(sum(vals) / len(vals)), round(100 * sum(v < MOSTLY_CLEAR for v in vals) / len(vals))]

for cat, cells in json.load(open(sys.argv[1])).items():
    path = f'{OUT}/{cat}.json'
    done = json.load(open(path)) if os.path.exists(path) else {}
    todo = [(c, p) for c, p in cells.items() if p and c not in done]
    with cf.ThreadPoolExecutor(5) as ex:
        futs = [ex.submit(fetch, *x) for x in todo]
        for i, f in enumerate(cf.as_completed(futs), 1):
            try:
                c, v = f.result()
                if v: done[c] = v
            except Exception as e: print('skip', e, flush=True)
            if i % 100 == 0 or i == len(todo):
                json.dump(done, open(path, 'w'), separators=(',', ':'), sort_keys=True)
                print(cat, i, '/', len(todo), flush=True)
