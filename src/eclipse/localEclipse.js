/**
 * Exact solar eclipse circumstances for any point on Earth.
 *
 * Builds Besselian elements (the shadow cone's position over time) from
 * astronomy-engine's Sun and Moon, fits them with short polynomials, and
 * solves everything else from those: local contact times, duration, sun
 * height, the center line, the path edges and the moving shadow. One local
 * lookup takes microseconds, so hundreds of hotels can be rated at once.
 *
 * Runs in the browser and in Node (scripts/buildPages.mjs uses it too).
 */
import * as A from 'astronomy-engine'

const D2R = Math.PI / 180
const R2D = 180 / Math.PI
const HOUR = 3600_000

const AU_ER = 149597870.7 / 6378.137      // astronomical unit in Earth radii
const SUN_R = 109.1222                    // Sun radius in Earth radii
const K1 = 0.272488                       // Moon radius, penumbral (NASA)
const K2 = 0.272281                       // Moon radius, umbral (NASA)
const E2 = 0.00669438                     // Earth's flattening
const POLAR = 0.99664719
const MOON_LIGHT_DAYS = 1.28 / 86400

// ── Delta T ─────────────────────────────────────────────────────────────────
// astronomy-engine's built-in prediction is about 7 s too high for the 2020s
// (Earth has spun faster than expected), which shifts paths ~3 km. Use the
// measured values and ease back to the long-range formula by 2150.
const DT_TABLE = [
  [2005, 64.7], [2010, 66.1], [2015, 67.6], [2018, 69.0], [2021, 69.36],
  [2024, 69.18], [2027, 69.1], [2035, 70.0], [2050, 75.0],
]
function deltaT(ut) {
  const y = 2000 + (ut - 14) / 365.24217
  const em = A.DeltaT_EspenakMeeus(ut)
  const first = DT_TABLE[0], last = DT_TABLE[DT_TABLE.length - 1]
  if (y < first[0] || y > 2150) return em
  if (y > last[0]) return last[1] + (em - last[1]) * (y - last[0]) / (2150 - last[0])
  for (let i = 1; i < DT_TABLE.length; i++) {
    const [y1, v1] = DT_TABLE[i]
    if (y <= y1) {
      const [y0, v0] = DT_TABLE[i - 1]
      return v0 + (v1 - v0) * (y - y0) / (y1 - y0)
    }
  }
  return em
}
A.SetDeltaTFunction(deltaT)

/** Seconds between the catalog's time scale (TD) and UTC at a given UTC ms. */
export function deltaTSeconds(ms) {
  return deltaT((ms - Date.UTC(2000, 0, 1, 12)) / 86400000)
}

// ── Besselian elements ──────────────────────────────────────────────────────

function sampleElements(ms) {
  const time = A.MakeTime(new Date(ms))
  const rot = A.Rotation_EQJ_EQD(time)
  const s = A.RotateVector(rot, A.GeoVector('Sun', time, true))
  const m = A.RotateVector(rot, A.GeoVector('Moon', time.AddDays(-MOON_LIGHT_DAYS), false))
  const S = [s.x * AU_ER, s.y * AU_ER, s.z * AU_ER]
  const M = [m.x * AU_ER, m.y * AU_ER, m.z * AU_ER]
  const G = [S[0] - M[0], S[1] - M[1], S[2] - M[2]]
  const g = Math.hypot(...G)
  const a = Math.atan2(G[1], G[0])
  const d = Math.asin(G[2] / g)
  const rm = Math.hypot(...M)
  const am = Math.atan2(M[1], M[0])
  const dm = Math.asin(M[2] / rm)
  const x = rm * Math.cos(dm) * Math.sin(am - a)
  const y = rm * (Math.sin(dm) * Math.cos(d) - Math.cos(dm) * Math.sin(d) * Math.cos(am - a))
  const z = rm * (Math.sin(dm) * Math.sin(d) + Math.cos(dm) * Math.cos(d) * Math.cos(am - a))
  const f1 = Math.asin((SUN_R + K1) / g)
  const f2 = Math.asin((SUN_R - K2) / g)
  return {
    x, y,
    d: d * R2D,
    mu: A.SiderealTime(time) * 15 - a * R2D,
    l1: (z + K1 / Math.sin(f1)) * Math.tan(f1),
    l2: (z - K2 / Math.sin(f2)) * Math.tan(f2),
    tf1: Math.tan(f1), tf2: Math.tan(f2),
  }
}

// Least-squares polynomial through (h, v) samples
function polyfit(hs, vs, deg) {
  const n = deg + 1
  const M = Array.from({ length: n }, () => new Array(n + 1).fill(0))
  for (let i = 0; i < hs.length; i++) {
    const p = Array.from({ length: n }, (_, k) => hs[i] ** k)
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) M[r][c] += p[r] * p[c]
      M[r][n] += p[r] * vs[i]
    }
  }
  for (let i = 0; i < n; i++) {
    let piv = i
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r
    ;[M[i], M[piv]] = [M[piv], M[i]]
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const f = M[r][i] / M[i][i]
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]
    }
  }
  return M.map((row, i) => row[n] / row[i])
}

const poly = (c, h) => {
  let v = 0
  for (let i = c.length - 1; i >= 0; i--) v = v * h + c[i]
  return v
}

/**
 * UTC ms of a catalog entry. The catalog uses the TD time scale (which runs
 * ahead of UTC) and, before Oct 15 1582, the Julian calendar.
 */
export function catalogPeakMs(entry) {
  const neg = entry.date.startsWith('-')
  const [ay, m, d] = (neg ? entry.date.slice(1) : entry.date).split('-').map(Number)
  const y = neg ? -ay : ay
  const [h, mi, s] = (entry.time ?? '12:00:00').split(':').map(Number)
  let julianShift = 0
  if (y * 10000 + m * 100 + d < 15821015) {
    const c = Math.floor((m <= 2 ? y - 1 : y) / 100)
    julianShift = 2 - c + Math.floor(c / 4)      // days from Julian to Gregorian
  }
  const dt = new Date(0)
  dt.setUTCFullYear(y, m - 1, d - julianShift)
  dt.setUTCHours(h, mi || 0, s || 0, 0)
  const td = dt.getTime()
  return td - deltaTSeconds(td) * 1000
}

const _elements = new Map()

/** Shadow elements for a catalog solar eclipse. Cached per eclipse. */
export function getElements(entry) {
  if (!entry || entry.kind === 'lunar') return null
  if (_elements.has(entry.cat)) return _elements.get(entry.cat)
  const t0 = catalogPeakMs(entry)
  const hs = [-3.5, -2.8, -2.1, -1.4, -0.7, 0, 0.7, 1.4, 2.1, 2.8, 3.5]
  const rows = hs.map(h => sampleElements(t0 + h * HOUR))
  for (let i = 1; i < rows.length; i++) {
    while (rows[i].mu - rows[i - 1].mu < -180) rows[i].mu += 360
    while (rows[i].mu - rows[i - 1].mu > 180) rows[i].mu -= 360
  }
  const col = k => rows.map(r => r[k])
  const el = {
    cat: entry.cat, t0,
    x: polyfit(hs, col('x'), 4), y: polyfit(hs, col('y'), 4),
    d: polyfit(hs, col('d'), 2), mu: polyfit(hs, col('mu'), 1),
    l1: polyfit(hs, col('l1'), 3), l2: polyfit(hs, col('l2'), 3),
    tf1: rows[5].tf1, tf2: rows[5].tf2,
  }
  // Greatest eclipse: axis closest to Earth's center
  let lo = -2, hi = 2
  const r2 = h => poly(el.x, h) ** 2 + poly(el.y, h) ** 2
  for (let i = 0; i < 60; i++) {
    const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3
    if (r2(a) < r2(b)) hi = b; else lo = a
  }
  el.hGreatest = (lo + hi) / 2
  el.greatestMs = t0 + el.hGreatest * HOUR
  _elements.set(entry.cat, el)
  return el
}

// ── Local circumstances ─────────────────────────────────────────────────────

function observer(lat, lng, altM = 0) {
  const phi = lat * D2R
  const u = Math.atan(POLAR * Math.tan(phi))
  const h = altM / 6378137
  return {
    rs: POLAR * Math.sin(u) + h * Math.sin(phi),
    rc: Math.cos(u) + h * Math.cos(phi),
    sinPhi: Math.sin(phi), cosPhi: Math.cos(phi), lng,
  }
}

// Shadow geometry seen by one observer at hour h
function stateAt(el, ob, h) {
  const d = poly(el.d, h) * D2R
  const H = (poly(el.mu, h) + ob.lng) * D2R
  const sd = Math.sin(d), cd = Math.cos(d), sH = Math.sin(H), cH = Math.cos(H)
  const zeta = ob.rs * sd + ob.rc * cH * cd
  const u = poly(el.x, h) - ob.rc * sH
  const v = poly(el.y, h) - (ob.rs * cd - ob.rc * cH * sd)
  return {
    u, v, m: Math.hypot(u, v),
    L1: poly(el.l1, h) - zeta * el.tf1,
    L2: poly(el.l2, h) - zeta * el.tf2,
    d, H,
  }
}

function sunAltAz(ob, s) {
  const sinAlt = ob.sinPhi * Math.sin(s.d) + ob.cosPhi * Math.cos(s.d) * Math.cos(s.H)
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D
  const az = Math.atan2(-Math.cos(s.d) * Math.sin(s.H),
    Math.sin(s.d) * ob.cosPhi - Math.cos(s.d) * Math.cos(s.H) * ob.sinPhi) * R2D
  return { alt, az: (az + 360) % 360 }
}

function hourOfMax(el, ob) {
  let lo = -3.3, hi = 3.3
  // Coarse scan first: separation can have shallow side minima near the limb
  let best = 0, bm = Infinity
  for (let h = lo; h <= hi; h += 0.3) {
    const m = stateAt(el, ob, h).m
    if (m < bm) { bm = m; best = h }
  }
  lo = best - 0.3; hi = best + 0.3
  for (let i = 0; i < 34; i++) {
    const a = lo + (hi - lo) * 0.382, b = lo + (hi - lo) * 0.618
    if (stateAt(el, ob, a).m < stateAt(el, ob, b).m) hi = b; else lo = a
  }
  return (lo + hi) / 2
}

function contact(el, ob, hMax, dir, radius) {
  let inside = hMax, outside = hMax + dir * 0.02
  let step = 0.02
  const f = h => { const s = stateAt(el, ob, h); return s.m - radius(s) }
  while (f(outside) < 0) {
    inside = outside; step *= 1.6; outside += dir * step
    if (Math.abs(outside - hMax) > 4) return null
  }
  for (let i = 0; i < 26; i++) {
    const mid = (inside + outside) / 2
    if (f(mid) < 0) inside = mid; else outside = mid
  }
  return (inside + outside) / 2
}

function overlapFraction(sep, moonR) {   // fraction of a unit-radius sun covered
  if (sep >= 1 + moonR) return 0
  if (sep <= Math.abs(1 - moonR)) return moonR >= 1 ? 1 : moonR * moonR
  const a = Math.acos((sep * sep + 1 - moonR * moonR) / (2 * sep))
  const b = Math.acos((sep * sep + moonR * moonR - 1) / (2 * sep * moonR))
  return (a - Math.sin(2 * a) / 2 + moonR * moonR * (b - Math.sin(2 * b) / 2)) / Math.PI
}

function view(ob, s) {
  const sunR = (s.L1 + s.L2) / 2
  const moonR = (s.L1 - s.L2) / (s.L1 + s.L2)
  // Angle from celestial north to the zenith, so drawings can put "up" up
  const q = Math.atan2(Math.sin(s.H) * ob.cosPhi,
    ob.sinPhi * Math.cos(s.d) - Math.sin(s.d) * ob.cosPhi * Math.cos(s.H))
  const e = s.u / sunR, n = s.v / sunR
  return {
    moonR, sep: s.m / sunR,
    // As seen by someone facing the sun: +x is right, +y is up, in sun radii
    x: -(e * Math.cos(q) - n * Math.sin(q)),
    y: e * Math.sin(q) + n * Math.cos(q),
    obscuration: overlapFraction(s.m / sunR, moonR),
  }
}

/**
 * What one place sees.
 * kind: 'total' | 'annular' | 'partial' | 'none'
 * visible: false when the sun is down for the whole event
 */
export function localCircumstances(entry, lat, lng, altM = 0) {
  const el = getElements(entry)
  if (!el) return null
  const ob = observer(lat, lng, altM)
  const hMax = hourOfMax(el, ob)
  const s = stateAt(el, ob, hMax)
  const at = h => el.t0 + h * HOUR
  const moment = h => {
    if (h == null) return null
    const st = stateAt(el, ob, h)
    return { ms: at(h), ...sunAltAz(ob, st), ...view(ob, st) }
  }
  if (s.m >= s.L1) return { kind: 'none', visible: false, max: moment(hMax), duration: 0, magnitude: 0, obscuration: 0 }

  const c1 = contact(el, ob, hMax, -1, st => st.L1)
  const c4 = contact(el, ob, hMax, 1, st => st.L1)
  const central = s.m < Math.abs(s.L2)
  const c2 = central ? contact(el, ob, hMax, -1, st => Math.abs(st.L2)) : null
  const c3 = central ? contact(el, ob, hMax, 1, st => Math.abs(st.L2)) : null
  const max = moment(hMax)
  const HORIZON = -0.83
  const start = moment(c1), end = moment(c4)
  const kind = central ? (s.L2 < 0 ? 'total' : 'annular') : 'partial'
  return {
    kind,
    visible: max.alt > HORIZON || start?.alt > HORIZON || end?.alt > HORIZON,
    maxVisible: max.alt > HORIZON,
    magnitude: central ? (s.L1 - s.L2) / (s.L1 + s.L2) : (s.L1 - s.m) / (s.L1 + s.L2),
    obscuration: max.obscuration,
    duration: central ? (c3 - c2) * 3600 : 0,
    marginKm: (Math.abs(s.L2) - s.m) * 6378,       // inside the path edge (negative: outside)
    start, second: moment(c2), max, third: moment(c3), end,
  }
}

// The moon's mountains and valleys blur the real path edge by a kilometer or so
export const EDGE_KM = 2

/** Fast check used for lists: { seconds of totality/annularity, edge: too close to call }. */
export function centralView(entry, lat, lng) {
  const el = getElements(entry)
  if (!el) return { seconds: 0, edge: false }
  const ob = observer(lat, lng)
  const h = hourOfMax(el, ob)
  const s = stateAt(el, ob, h)
  const margin = (Math.abs(s.L2) - s.m) * 6378
  if (margin < -EDGE_KM || sunAltAz(ob, s).alt < -0.83) return { seconds: 0, edge: false }
  const edge = margin < EDGE_KM
  if (margin <= 0) return { seconds: 0, edge }
  const r = st => Math.abs(st.L2)
  return { seconds: (contact(el, ob, h, 1, r) - contact(el, ob, h, -1, r)) * 3600, edge }
}

/** Sun and Moon as seen from a place at any moment (null when not eclipsing). */
export function viewAt(entry, lat, lng, ms) {
  const el = getElements(entry)
  if (!el) return null
  const h = (ms - el.t0) / HOUR
  if (Math.abs(h) > 3.5) return null
  const ob = observer(lat, lng)
  const s = stateAt(el, ob, h)
  return { ms, ...sunAltAz(ob, s), ...view(ob, s), total: s.m < -s.L2, annular: s.m < s.L2 }
}

// ── Path on the ground ──────────────────────────────────────────────────────

function axisPoint(el, h) {
  const x = poly(el.x, h), y = poly(el.y, h), d = poly(el.d, h) * D2R
  const r1 = Math.sqrt(1 - E2 * Math.cos(d) ** 2)
  const eta1 = y / r1
  const z2 = 1 - x * x - eta1 * eta1
  if (z2 < 0) return null
  const zeta1 = Math.sqrt(z2)
  const sd1 = Math.sin(d) / r1, cd1 = Math.sqrt(1 - E2) * Math.cos(d) / r1
  const sinP = eta1 * cd1 + zeta1 * sd1
  const phi1 = Math.asin(Math.max(-1, Math.min(1, sinP)))
  const theta = Math.atan2(x, zeta1 * cd1 - eta1 * sd1) * R2D
  let lng = theta - poly(el.mu, h)
  lng = ((lng + 540) % 360 + 360) % 360 - 180
  return [lng, Math.atan(Math.tan(phi1) / Math.sqrt(1 - E2)) * R2D]
}

function destination([lng, lat], km, brg) {
  const a = km / 6371, p = lat * D2R, b = brg * D2R
  const sinP2 = Math.sin(p) * Math.cos(a) + Math.cos(p) * Math.sin(a) * Math.cos(b)
  const lng2 = lng * D2R + Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(p), Math.cos(a) - Math.sin(p) * sinP2)
  return [((lng2 * R2D + 540) % 360 + 360) % 360 - 180, Math.asin(sinP2) * R2D]
}

function bearing([l1, p1], [l2, p2]) {
  const a = p1 * D2R, b = p2 * D2R, dl = (l2 - l1) * D2R
  return Math.atan2(Math.sin(dl) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl)) * R2D
}

export function distanceKm([l1, p1], [l2, p2]) {
  const s = Math.sin((p2 - p1) * D2R / 2) ** 2 +
    Math.cos(p1 * D2R) * Math.cos(p2 * D2R) * Math.sin((l2 - l1) * D2R / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)))
}

function inCentral(el, [lng, lat]) {
  const ob = observer(lat, lng)
  const s = stateAt(el, ob, hourOfMax(el, ob))
  return s.m < Math.abs(s.L2)
}

function edge(el, pt, brg) {
  let lo = 0, hi = 60
  while (hi < 1600 && inCentral(el, destination(pt, hi, brg))) { lo = hi; hi *= 1.6 }
  for (let i = 0; i < 13; i++) {
    const mid = (lo + hi) / 2
    if (inCentral(el, destination(pt, mid, brg))) lo = mid; else hi = mid
  }
  return destination(pt, lo, brg)
}

const _paths = new Map()

/**
 * Center line, path edges and per-point times.
 * Returns null for partial eclipses and the rare non-central ones.
 */
export function getPath(entry, n = 140) {
  if (!entry || entry.kind === 'lunar') return null
  if (_paths.has(entry.cat)) return _paths.get(entry.cat)
  const el = getElements(entry)
  const on = h => axisPoint(el, h) !== null
  let result = null
  if (on(el.hGreatest)) {
    const end = dir => {
      let a = el.hGreatest, b = a + dir * 3.4
      for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (on(m)) a = m; else b = m }
      return a
    }
    const h0 = end(-1), h1 = end(1)
    const center = [], times = [], north = [], south = [], total = []
    for (let i = 0; i <= n; i++) {
      // Cosine spacing: the shadow races near sunrise and sunset, so sample more there
      const h = h0 + (h1 - h0) * (1 - Math.cos(Math.PI * i / n)) / 2
      const p = axisPoint(el, h)
      if (!p) continue
      center.push(p); times.push(el.t0 + h * HOUR)
      total.push(stateAt(el, observer(p[1], p[0]), h).L2 < 0)
    }
    for (let i = 0; i < center.length; i++) {
      const a = center[Math.max(0, i - 1)], b = center[Math.min(center.length - 1, i + 1)]
      const brg = bearing(a, b)
      north.push(edge(el, center[i], brg - 90))
      south.push(edge(el, center[i], brg + 90))
    }
    result = { center, times, north, south, total, startMs: times[0], endMs: times[times.length - 1] }
  }
  _paths.set(entry.cat, result)
  return result
}

/** Outline of the dark shadow at one moment, or null when it's off the Earth. */
export function shadowOutline(entry, ms, steps = 40) {
  const el = getElements(entry)
  if (!el) return null
  const h = (ms - el.t0) / HOUR
  if (Math.abs(h) > 3.5) return null
  const c = axisPoint(el, h)
  if (!c) return null
  const inside = p => { const s = stateAt(el, observer(p[1], p[0]), h); return s.m < Math.abs(s.L2) }
  const ring = []
  for (let i = 0; i < steps; i++) {
    const brg = i / steps * 360
    let lo = 0, hi = 40
    while (hi < 1500 && inside(destination(c, hi, brg))) { lo = hi; hi *= 1.7 }
    for (let k = 0; k < 11; k++) {
      const mid = (lo + hi) / 2
      if (inside(destination(c, mid, brg))) lo = mid; else hi = mid
    }
    ring.push(destination(c, lo, brg))
  }
  ring.push(ring[0])
  return ring
}

/**
 * The closest place to stand for a total/annular view, and the closest point
 * on the center line, measured from a location.
 */
export function nearestCentral(entry, lat, lng) {
  const path = getPath(entry)
  if (!path) return null
  let bi = 0, bd = Infinity
  path.center.forEach((p, i) => { const d = distanceKm([lng, lat], p); if (d < bd) { bd = d; bi = i } })
  // Refine between neighbours
  let best = path.center[bi]
  for (const j of [bi - 1, bi + 1]) {
    const q = path.center[j]
    if (!q || Math.abs(q[0] - path.center[bi][0]) > 90) continue
    for (let f = 0.05; f < 1; f += 0.05) {
      const p = [path.center[bi][0] + (q[0] - path.center[bi][0]) * f, path.center[bi][1] + (q[1] - path.center[bi][1]) * f]
      const d = distanceKm([lng, lat], p)
      if (d < bd) { bd = d; best = p }
    }
  }
  const brg = bearing([lng, lat], best)
  let edgeKm = 0
  const el = getElements(entry)
  if (!inCentral(el, [lng, lat])) {
    let lo = 0, hi = bd
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      if (inCentral(el, destination([lng, lat], mid, brg))) hi = mid; else lo = mid
    }
    edgeKm = hi
  }
  return { center: best, centerKm: bd, edgeKm, bearing: (brg + 360) % 360 }
}
