"""Adds details to the bundled hotels.

Each row in public/hotels/<cell>.json becomes
  [name, lng, lat, type, web, phone, stars, flags]     (last two left off when empty)
and public/hotels/more/<cell>.json holds what only a hotel's own page needs:
address, rooms, check-in times, a photo from Wikimedia Commons and so on.

Details are (c) OpenStreetMap contributors, ODbL, so the matched files are too.
Addresses are from Overture Maps.

Usage (after buildHotels.py and fetchHotelDetails.py):
  python3 scripts/buildHotelDetails.py osm.json addresses.json
"""
import collections, difflib, glob, html, json, math, os, re, shutil, sys, unicodedata

HOTELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'hotels')
WIFI, POOL, COOL, ACCESS, BREAKFAST, PARKING, BEACH, FOOD, PETS = (1 << i for i in range(9))      # keep in step with hotelFilters.js
BEACH_M = 500
GENERIC = set('hotel hotels hostal hostel hostels resort resorts spa apartamentos apartments apartment apartamento aparthotel suites suite rooms room boutique and the de la el los las by y e du le les di da do dos das al a en guest house guesthouse casa rural villa villas bed breakfast bb inn motel lodge pension pensao residencial camping club playa beach'.split())

osm = json.load(open(sys.argv[1]))
addresses = {}
for name, x, y, street, town, post, email, brand in json.load(open(sys.argv[2])):
    if street or town:
        addresses[((name or '').strip()[:70], round(x, 4), round(y, 4))] = (street, town, post)

def words(s):
    s = unicodedata.normalize('NFKD', s.lower())
    return re.findall(r'\w+', ''.join(c for c in s if not unicodedata.combining(c)))

def alike(a, b):
    A, B = words(a), words(b)
    if not A or not B:
        return 0
    ka, kb = [w for w in A if w not in GENERIC] or A, [w for w in B if w not in GENERIC] or B
    share = len(set(ka) & set(kb)) / min(len(set(ka)), len(set(kb)))
    size = min(len(set(ka)), len(set(kb))) / max(len(set(ka)), len(set(kb)))
    return max(share * (0.55 + 0.45 * size), difflib.SequenceMatcher(None, ' '.join(ka), ' '.join(kb)).ratio())

def meters(x0, y0, x1, y1):
    return math.hypot((x1 - x0) * math.cos(math.radians((y0 + y1) / 2)), y1 - y0) * 111320

site = lambda u: re.sub(r'^https?://(www\.)?', '', (u or '').lower()).split('?')[0].rstrip('/')
digits = lambda p: re.sub(r'\D', '', p or '')[-8:]
bucket = lambda x, y: (math.floor(x * 200), math.floor(y * 200))          # about 550 m

grid = collections.defaultdict(list)
for h in osm['stays']:
    grid[bucket(h['x'], h['y'])].append(h)
sand = collections.defaultdict(list)
for ring in osm['beaches']:
    # Fill long straight edges so distance to the nearest point is close enough
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        n = min(60, max(1, int(meters(ax, ay, bx, by) / 60)))
        for i in range(n):
            x, y = ax + (bx - ax) * i / n, ay + (by - ay) * i / n
            sand[bucket(x, y)].append((x, y))

def around(g, x, y, r):
    bx, by = bucket(x, y)
    return (v for i in range(-r, r + 1) for j in range(-r, r + 1) for v in g.get((bx + i, by + j), ()))

def find(name, x, y, web, phone):
    best, top = None, 0
    for h in around(grid, x, y, 1):
        m = meters(x, y, h['x'], h['y'])
        if m > 450:
            continue
        s = max(alike(name, h['name']), alike(name, h.get('name:en', '')))
        w = site(h.get('website') or h.get('contact:website') or h.get('url'))
        same = (w and web and (w == web.lower() or (w.split('/')[0] == web.lower().split('/')[0] and s > 0.45))) or (phone and digits(phone) and digits(phone) == digits(h.get('phone') or h.get('contact:phone')))
        need = 0.35 if same else 0.5 if m < 40 else 0.68 if m < 160 else 0.82
        if s >= need and s + (0.5 if same else 0) - m / 900 > top:
            best, top = h, s + (0.5 if same else 0) - m / 900
    return best

yes = lambda v: v is not None and v.lower() not in ('no', 'none', 'limited_no', '')

def commons(h):
    for v in (h.get('wikimedia_commons', ''), h.get('image', '')):
        m = re.search(r'(?:File:|/File:|commons/(?:thumb/)?\w/\w\w/)([^/?#]+\.(?:jpe?g|png))', v, re.I)
        if m:
            return m.group(1).replace('_', ' ')

# Shops, restaurants and the like that Overture files under hotels. Only dropped
# when the name gives it away and OpenStreetMap doesn't know it as lodging.
OFFICE = re.compile(r'\b(corporate|corporation|head office|hotel marketing|hotel school|opera house|recruitment|consult\w*)\b', re.I)
NOT_LODGING = re.compile(r'\b(restaurante?s?|cruising|opera house|head office|car park|parking|bakery|pharmacy|farmacia|caf[eé]|cafeter[ií]a|gym|surf school|aeropuerto|real estate|immobilier|inmobiliaria|supermarket|supermercado|solicitors?|dental|laundry|taxi|limousine)\b', re.I)
LODGING = re.compile(r'hot[eè]l|h[oô]tel|host[ae]l|inn\b|resort|lodge|motel|apart|riad|dar\b|villa|suite|su[ií]te|room|guest|b&b|breakfast|casa|house|camp|cabin|caba|cottage|stay|retreat|bungalow|chalet|pension|pensi|residen|hacienda|finca|cortijo|palac|albergue|auberge|quinta|g[iî]te|pousada|posada|accommodation|chambre|hospeda|kasbah|sheraton|hilton|marriott|فندق|شقق|نزل|منتجع|استراحة', re.I)

shutil.rmtree(f'{HOTELS}/more', ignore_errors=True)
os.makedirs(f'{HOTELS}/more')
seen = collections.Counter()
for path in sorted(glob.glob(f'{HOTELS}/*_*.json')):
    cell = os.path.basename(path)[:-5]
    rows, more = json.load(open(path)), {}
    keep = [r for r in rows if not (OFFICE.search(r[0]) or NOT_LODGING.search(r[0]) and not LODGING.search(r[0])) or find(r[0], r[1], r[2], r[4], r[5])]
    seen['dropped'] += len(rows) - len(keep)
    rows = keep
    for i, r in enumerate(rows):
        r = rows[i] = r[:6]
        name, x, y, kind, web, phone = r
        d, stars, flags = {}, 0, 0
        near = min((meters(x, y, a, b) for a, b in around(sand, x, y, 1)), default=9e9)
        if near <= BEACH_M:
            flags |= BEACH
            d['b'] = round(near, -1)
        h = find(name, x, y, web, phone)
        if h:
            seen['matched'] += 1
            d['o'] = h['id'].rstrip('>')
            m = re.match(r'[1-5]', h.get('stars', ''))
            stars = int(m.group()) if m else 0
            if h.get('internet_access') in ('wlan', 'yes', 'wifi', 'terminal;wlan', 'wlan;wired', 'wired;wlan'):
                flags |= WIFI
                if h.get('internet_access:fee') == 'no':
                    d['wf'] = 1
            if yes(h.get('swimming_pool')) or h.get('pool_near'):
                flags |= POOL
            if yes(h.get('air_conditioning')): flags |= COOL
            if h.get('wheelchair') in ('yes', 'designated', 'limited'):
                flags |= ACCESS
                if h['wheelchair'] == 'limited': d['wl'] = 1
            if yes(h.get('breakfast')): flags |= BREAKFAST
            if yes(h.get('parking')): flags |= PARKING
            if yes(h.get('bar')) or yes(h.get('restaurant')): flags |= FOOD
            if yes(h.get('pets')) or yes(h.get('dog')): flags |= PETS
            for key, tag in (('r', 'rooms'), ('in', 'check_in'), ('out', 'check_out'), ('l', 'building:levels')):
                if re.fullmatch(r'[\d:.\-– ]{1,13}', h.get(tag, '')): d[key] = h[tag]
            text = h.get('description:en') or ''
            if 20 < len(text) < 400: d['d'] = html.unescape(text)
            if commons(h): d['m'] = commons(h)
            if re.fullmatch(r'Q\d+', h.get('wikidata', '')): d['w'] = h['wikidata']
            if not web:
                w = site(h.get('website') or h.get('contact:website') or h.get('url'))
                if w and len(w) < 90 and not re.search(r'facebook|instagram|booking\.com|airbnb', w): r[4] = w
            if not phone and (h.get('phone') or h.get('contact:phone')):
                r[5] = re.split(r'[;,/]', h.get('phone') or h['contact:phone'])[0].strip()[:24]
        a = addresses.get((name, x, y)) or (h and h.get('addr:street') and (f"{h['addr:street']} {h.get('addr:housenumber', '')}".strip(), h.get('addr:city'), h.get('addr:postcode')))
        if a:
            line = ', '.join(p for p in (a[0], ' '.join(q for q in (a[2], a[1]) if q and q not in (a[0] or ''))) if p)
            if 3 < len(line) < 160: d['a'] = line
        for k, on in (('stars', stars), ('pool', flags & POOL), ('wifi', flags & WIFI), ('beach', flags & BEACH), ('access', flags & ACCESS), ('air con', flags & COOL), ('food', flags & FOOD), ('address', 'a' in d), ('photo', 'm' in d)):
            seen[k] += bool(on)
        if stars or flags: r += [stars, flags]
        if d: more[i] = d
    seen['all'] += len(rows)
    json.dump(rows, open(path, 'w'), ensure_ascii=False, separators=(',', ':'))
    if more: json.dump(more, open(f'{HOTELS}/more/{cell}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(dict(seen))
