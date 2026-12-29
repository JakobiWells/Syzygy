/**
 * Finds when a satellite crosses the face of the Sun or Moon.
 *
 * Everything is computed in one Earth-fixed frame:
 *  - the satellite from SGP4 (TEME), turned by Greenwich mean sidereal time
 *  - the Sun and Moon as real positions with real distances, in the equator of
 *    date, turned by Greenwich apparent sidereal time
 * Using true positions (not just directions) means parallax is handled for
 * both the observer and the satellite, which matters a lot for the Moon.
 *
 * The heart of it is the "shadow line": the spot on the ground lined up with
 * the satellite and the center of the Sun or Moon. A place sees a transit when
 * that line sweeps within a few km of it.
 *
 * scripts/verifyTransits.py checks this against Skyfield and JPL positions.
 */
import * as A from 'astronomy-engine'
import {
  D2R, R2D, DAY, EQ_KM, POL_KM, sub, dot, len, unit, cross, angle, bodyEcef, placeEcef, toGeo, axes, altAz,
} from './skyFrame'

const BODY_R = { Sun: 696000, Moon: 1737.4 }     // km
const MIN_ALT = 5                                // degrees above the horizon

// Where the line from the body's center through the satellite meets the ground
function shadowPoint(sat, body, altM) {
  const d = unit(sub(sat, body)), h = altM / 1000
  const a2 = (EQ_KM + h) ** 2, b2 = (POL_KM + h) ** 2
  const A_ = (d[0] ** 2 + d[1] ** 2) / a2 + d[2] ** 2 / b2
  const B_ = (sat[0] * d[0] + sat[1] * d[1]) / a2 + sat[2] * d[2] / b2
  const C_ = (sat[0] ** 2 + sat[1] ** 2) / a2 + sat[2] ** 2 / b2 - 1
  const q = B_ * B_ - A_ * C_
  if (q < 0) return null
  const s = (-B_ - Math.sqrt(q)) / A_
  return s > 0 ? [sat[0] + d[0] * s, sat[1] + d[1] * s, sat[2] + d[2] * s] : null
}

function minimize(f, lo, hi, tolMs = 1) {
  const g = 0.381966
  let a = lo + g * (hi - lo), b = hi - g * (hi - lo), fa = f(a), fb = f(b)
  while (hi - lo > tolMs) {
    if (fa < fb) { hi = b; b = a; fb = fa; a = lo + g * (hi - lo); fa = f(a) }
    else { lo = a; a = b; fa = fb; b = hi - g * (hi - lo); fb = f(b) }
  }
  return (lo + hi) / 2
}

// ── What one place sees around one moment ───────────────────────────────────

function lookFrom(ctx, lat, lng, altM) {
  const o = placeEcef(lat, lng, altM), ax = axes(lat, lng)
  const at = ms => {
    const s = ctx.orbit.ecef(ms), b = ctx.body(ms)
    if (!s) return null
    return { s: sub(s, o), b: sub(b, o) }
  }
  const sep = ms => { const v = at(ms); return v ? angle(v.s, v.b) : 180 }
  return { at, sep, ax }
}

/** Closest approach, timing and geometry for a transit seen from one place. */
export function transitFrom(tr, orbit, lat, lng, altM = 0) {
  const ctx = { orbit, body: bodyEcef[tr.body] }
  return circumstances(ctx, tr.body, tr.sizeM, tr.time.getTime(), lat, lng, altM)
}

function circumstances(ctx, bodyName, sizeM, nearMs, lat, lng, altM) {
  const look = lookFrom(ctx, lat, lng, altM)
  const t = minimize(look.sep, nearMs - 25000, nearMs + 25000)
  const v = look.at(t)
  if (!v) return null
  const range = len(v.s), bodyDist = len(v.b)
  const radius = Math.asin(BODY_R[bodyName] / bodyDist) * R2D
  const satRadius = Math.atan(sizeM / 2000 / range) * R2D
  const sep = angle(v.s, v.b)
  const a = look.at(t - 500), b = look.at(t + 500)
  // Speed relative to the body, in degrees per second
  const rel = w => { const q = unit(w.b), p = unit(w.s); return sub(p, q) }
  const speed = len(sub(rel(b), rel(a))) * R2D
  const reach = radius + satRadius
  const hit = sep < reach
  const p = altAz(v.b, look.ax)

  // Track across the disc in disc radii: +x right, +y up for someone facing it
  const track = []
  const span = Math.min(6000, 1000 * 2.4 * radius / Math.max(speed, 0.01))
  for (let i = -8; i <= 8; i++) {
    const w = look.at(t + span * i / 8)
    const q = unit(w.b), d = sub(unit(w.s), q)
    const right = unit(cross(q, look.ax.u)), up = cross(right, q)
    track.push({ x: dot(d, right) * R2D / radius, y: dot(d, up) * R2D / radius })
  }
  return {
    time: new Date(t), hit, sepDeg: sep, bodyRadiusDeg: radius, speedDegS: speed,
    durationS: hit ? 2 * Math.sqrt(reach * reach - sep * sep) / speed : 0,
    rangeKm: range, sizeArcsec: satRadius * 7200, alt: p.alt, az: p.az, track,
  }
}

// ── Search ──────────────────────────────────────────────────────────────────

/**
 * All Sun and Moon transits whose center line comes within `radiusKm`.
 * @param orbit a provider from orbits.js
 */
export function findTransits({ orbit, sat, lat, lng, altM = 0, start = Date.now(), days = 14, radiusKm = 50, bodies = ['Sun', 'Moon'] }) {
  if (![lat, lng].every(Number.isFinite)) return []
  const o = placeEcef(lat, lng, altM), ax = axes(lat, lng)
  start = Math.max(start, orbit.from + 60000)
  const end = Math.min(start + days * DAY, orbit.to - 60000)
  const out = []

  const elevation = ms => {
    const s = orbit.ecef(ms)
    return s ? altAz(sub(s, o), ax).alt : -90
  }

  const scanPass = (t0, t1) => {
    for (const name of bodies) {
      const mid = (t0 + t1) / 2
      if (altAz(sub(bodyEcef[name](mid), o), ax).alt < MIN_ALT - 3) continue
      const ctx = { orbit, body: bodyEcef[name] }
      const miss = ms => {
        const s = orbit.ecef(ms), g = s && shadowPoint(s, bodyEcef[name](ms), altM)
        return g ? len(sub(g, o)) : 1e6
      }
      // The line sweeps at 7+ km/s; a pass has one closest approach per body,
      // occasionally two near the horizon, so check every dip on a 5 s grid
      const n = Math.max(3, Math.ceil((t1 - t0) / 5000)), st = (t1 - t0) / n
      const d = Array.from({ length: n + 1 }, (_, i) => miss(t0 + i * st))
      for (let i = 0; i <= n; i++) {
        if (d[i] > radiusKm + 60 || d[i] > (d[i - 1] ?? Infinity) || d[i] >= (d[i + 1] ?? Infinity)) continue
        const tc = minimize(miss, t0 + Math.max(0, i - 1) * st, t0 + Math.min(n, i + 1) * st)
        const lineKm = miss(tc)
        if (lineKm > radiusKm) continue
        const here = circumstances(ctx, name, sat.sizeM, tc, lat, lng, altM)
        if (!here || here.alt < MIN_ALT) continue
        out.push(describe(ctx, name, sat, tc, here, { lat, lng, altM, lineKm }))
      }
    }
  }

  let up = elevation(start) > 0, t0 = start
  for (let ms = start + 60000; ms <= end; ms += 60000) {
    const above = elevation(ms) > 0
    if (above && !up) t0 = ms - 60000
    if (!above && up) scanPass(t0, ms)
    up = above
  }
  if (up) scanPass(t0, end)
  return out.sort((a, b) => a.time - b.time)
}

function describe(ctx, name, sat, tc, here, { lat, lng, altM, lineKm }) {
  const point = ms => { const s = ctx.orbit.ecef(ms), g = s && shadowPoint(s, ctx.body(ms), altM); if (!g) return null; const p = toGeo(g); return [p.lng, p.lat] }
  const best = point(tc)
  const center = circumstances(ctx, name, sat.sizeM, tc, best[1], best[0], altM)

  // Ground track and edges, about 120 km each way
  const path = [], left = [], right = []
  for (let i = -10; i <= 10; i++) {
    const p = point(tc + i * 1700), q = point(tc + i * 1700 + 100)
    if (!p || !q) continue
    const c = circumstances(ctx, name, sat.sizeM, tc + i * 1700, p[1], p[0], altM)
    if (!c || c.alt < 2) continue
    path.push(p)
    const k = Math.cos(p[1] * D2R), dx = (q[0] - p[0]) * k, dy = q[1] - p[1], n = Math.hypot(dx, dy) || 1
    const px = dy / n, py = -dx / n
    const at = km => [p[0] + px * km / (111.32 * k), p[1] + py * km / 110.9]
    const edge = sign => {
      let lo = 0, hi = 4
      const inside = km => { const e = at(km * sign), r = circumstances(ctx, name, sat.sizeM, tc + i * 1700, e[1], e[0], altM); return r.hit }
      while (hi < 80 && inside(hi)) { lo = hi; hi *= 1.7 }
      for (let j = 0; j < 9; j++) { const m = (lo + hi) / 2; if (inside(m)) lo = m; else hi = m }
      return at(lo * sign)
    }
    left.push(edge(1)); right.push(edge(-1))
  }
  const band = left.length > 1 ? [...left, ...right.slice().reverse(), left[0]] : null
  const mid = Math.floor(left.length / 2)
  const sunAlt = altAz(sub(bodyEcef.Sun(tc), placeEcef(lat, lng)), axes(lat, lng)).alt
  return {
    id: `${sat.id}-${name}-${Math.round(tc / 1000)}`,
    satId: sat.id, satName: sat.name, sizeM: sat.sizeM, body: name, ...here,
    lineKm,
    widthKm: band ? kmBetween(left[mid], right[mid]) : 0,
    best: { lng: best[0], lat: best[1], bearing: bearingTo([lng, lat], best), durationS: center?.durationS ?? 0, time: center?.time ?? here.time, track: center?.track },
    path, band, sunAlt,
    moonLit: name === 'Moon' ? A.Illumination('Moon', new Date(tc)).phase_fraction : null,
    leadDays: Math.max(0, (tc - ctx.orbit.epochMs) / DAY), source: ctx.orbit.source,
  }
}

function kmBetween([l1, p1], [l2, p2]) {
  const s = Math.sin((p2 - p1) * D2R / 2) ** 2 + Math.cos(p1 * D2R) * Math.cos(p2 * D2R) * Math.sin((l2 - l1) * D2R / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(s))
}
function bearingTo([l1, p1], [l2, p2]) {
  const a = p1 * D2R, b = p2 * D2R, dl = (l2 - l1) * D2R
  return (Math.atan2(Math.sin(dl) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl)) * R2D + 360) % 360
}
