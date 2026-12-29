"""Checks the transit engine against Skyfield + JPL DE421, sharing no code.

Usage: pip install skyfield skyfield-data numpy
       python3 scripts/verifyTransits.py oem.txt transits.json
transits.json rows: {n, lat, lng, altM, body, t, sep, R, hit, best:[lat,lng], bt}
"""
import json, sys, datetime as dt
import numpy as np
from skyfield.api import load, wgs84
from skyfield_data import get_skyfield_data_path
from skyfield.api import Loader

ld = Loader(get_skyfield_data_path()); eph = ld('de421.bsp'); ts = ld.timescale(builtin=True)
AU = 149597870.7
rows = [l.split() for l in open(sys.argv[1]) if l[:2] == '20']
T = np.array([dt.datetime.fromisoformat(r[0]).replace(tzinfo=dt.timezone.utc).timestamp() for r in rows])
P = np.array([[float(x) for x in r[1:4]] for r in rows])

def iss(t):                      # 10-point Lagrange through NASA's J2000 positions
    t = np.atleast_1d(t); out = np.zeros((len(t), 3))
    i0 = np.clip(np.searchsorted(T, t) - 5, 0, len(T) - 10)
    for k in np.unique(i0):
        m = i0 == k; x = T[k:k+10]
        L = np.array([np.prod([(t[m] - x[j]) / (x[i] - x[j]) for j in range(10) if j != i], axis=0) for i in range(10)])
        out[m] = L.T @ P[k:k+10]
    return out

def seps(t, lat, lng, alt, body):
    tt = ts.from_datetimes([dt.datetime.fromtimestamp(x, dt.timezone.utc) for x in np.atleast_1d(t)])
    site = wgs84.latlon(lat, lng, elevation_m=alt)
    obs = (eph['earth'] + site).at(tt)
    b = obs.observe(eph[body]).apparent()
    bv = b.position.km.T; ov = site.at(tt).position.km.T
    sv = iss(t) - ov
    # Diurnal + annual aberration shift the body, not the nearby station, whose
    # own light time (~3 ms) is negligible. Compare apparent directions.
    c = np.cross(sv, bv); s = np.degrees(np.arctan2(np.linalg.norm(c, axis=1), (sv * bv).sum(1)))
    al = b.altaz()[0].degrees
    up = ov / np.linalg.norm(ov, axis=1)[:, None]
    satalt = np.degrees(np.arcsin((sv * up).sum(1) / np.linalg.norm(sv, axis=1)))
    return s, al, satalt

def refine(t0, *a, w=20):
    for step in (0.5, 0.02, 0.001):
        t = np.arange(t0 - w, t0 + w + step / 2, step); s = seps(t, *a)[0]; k = s.argmin(); t0 = t[k]; w = step * 3
    return t0, s[k]

tr = json.load(open(sys.argv[2])); worst = [0, 0, 0]
for r in tr:
    t = dt.datetime.fromisoformat(r['t'].replace('Z', '+00:00')).timestamp()
    t1, s1 = refine(t, r['lat'], r['lng'], r['altM'], r['body'].lower())
    bt = dt.datetime.fromisoformat(r['bt'].replace('Z', '+00:00')).timestamp()
    _, s2 = refine(bt, r['best'][0], r['best'][1], r['altM'], r['body'].lower())
    worst = [max(worst[0], abs(t1 - t)), max(worst[1], abs(s1 - r['sep'])), max(worst[2], s2)]
    print(f"{r['n']:9} {r['body']:4} {r['t'][:19]}  time diff {t1 - t:+.3f}s  separation {r['sep']:.4f} vs {s1:.4f}  at the suggested spot: {s2:.4f} deg from center")
print('worst: time %.3fs, separation %.4f deg, suggested spot off center by %.4f deg' % tuple(worst))

if '--scan' in sys.argv:         # brute force: any hit the engine missed?
    for n, lat, lng, alt in sorted({(r['n'], r['lat'], r['lng'], r['altM']) for r in tr}):
        for body in ('sun', 'moon'):
            found = []
            for a in np.arange(T[0] + 60, T[-1] - 60, 86400):
                t = np.arange(a, min(a + 86400, T[-1] - 60), 5.0); s, al, sa = seps(t, lat, lng, alt, body)
                for k in np.where((s[1:-1] < s[:-2]) & (s[1:-1] < s[2:]) & (s[1:-1] < 9) & (al[1:-1] > 5))[0] + 1:
                    found.append(dt.datetime.fromtimestamp(t[k], dt.timezone.utc).isoformat()[:19] + ' %.2f' % s[k])
            mine = [r['t'][:19] + ' %.2f' % r['sep'] for r in tr if r['n'] == n and r['body'].lower() == body]
            print(n, body, '\n  brute force within 9 deg:', found, '\n  engine (100 km):', mine)
