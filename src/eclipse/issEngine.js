/**
 * Satellites on the map: position, ground track, visibility and visible
 * passes. Orbit data comes from orbits.js, geometry from skyFrame.js, and
 * Sun/Moon crossings are in transitEngine.js.
 */
import { loadOrbit, loadArchive, orbitAt, orbitVersion } from './orbits'
import { sub, len, angle, bodyEcef, placeEcef, toGeo, axes, altAz, compass, DAY } from './skyFrame'

export const ISS_LAUNCH_MS = Date.UTC(1998, 10, 20)
const EARTH_R = 6371

export const SATELLITES = [
  { id: 'iss', name: 'ISS', longName: 'Space Station', launchMs: ISS_LAUNCH_MS, sizeM: 109, baseMag: -1.8, color: '#0ea5e9', darkColor: '#0369a1', overlayKey: 'satIss' },
  { id: 'tiangong', name: 'Tiangong', longName: 'Tiangong', launchMs: Date.UTC(2021, 3, 29), sizeM: 55, baseMag: -0.6, color: '#ec4899', darkColor: '#be185d', overlayKey: 'satTiangong' },
  { id: 'hst', name: 'Hubble', longName: 'Hubble', launchMs: Date.UTC(1990, 3, 24), sizeM: 13, baseMag: 2.0, color: '#8b5cf6', darkColor: '#6d28d9', overlayKey: 'satHst' },
]
export const DEFAULT_SAT = SATELLITES[0]
export const satById = id => SATELLITES.find(s => s.id === id) ?? DEFAULT_SAT

/** Load whatever orbit data a moment needs. Resolves even if it fails. */
export async function prepareSatellite(sat, ms = Date.now()) {
  try {
    await loadOrbit(sat.id)
    if (sat.id === 'iss' && !orbitAt('iss', ms) && ms < Date.now()) await loadArchive()
  } catch (e) {
    console.warn(`[satellites] ${sat.name}:`, e.message)
  }
  return orbitAt(sat.id, ms)
}

const posAt = (ms, sat) => orbitAt(sat.id, ms)?.ecef(ms) ?? null

let _pos = null
export function getIssPosition(date, sat = DEFAULT_SAT) {
  const ms = +date
  if (_pos?.ms === ms && _pos.id === sat.id && _pos.v === orbitVersion) return _pos.r
  const p = posAt(ms, sat)
  const r = p ? toGeo(p) : null
  _pos = { ms, id: sat.id, v: orbitVersion, r }
  return r
}

export function getIssLookAngles(date, lat, lng, sat = DEFAULT_SAT) {
  const p = posAt(+date, sat)
  if (!p) return null
  const v = sub(p, placeEcef(lat, lng))
  return { ...altAz(v, axes(lat, lng)), rangeKm: len(v) }
}

// ── Ground track ────────────────────────────────────────────────────────────

const STEP = 15000
const trackCache = new Map()
function trackPoint(ms, orbit) {
  const key = `${orbit.epochMs}:${orbit.periodMin}:${ms}`
  if (!trackCache.has(key)) {
    if (trackCache.size > 50000) trackCache.clear()
    const p = orbit.ecef(ms)
    trackCache.set(key, p ? (g => [g.lng, g.lat])(toGeo(p)) : null)
  }
  return trackCache.get(key)
}

function split(coords) {
  const out = []
  let seg = []
  for (const c of coords) {
    if (seg.length && Math.abs(c[0] - seg[seg.length - 1][0]) > 180) { if (seg.length > 1) out.push(seg); seg = [] }
    seg.push(c)
  }
  if (seg.length > 1) out.push(seg)
  return out
}

/** Half an orbit behind and half ahead. */
export function getIssGroundTrackPhases(date, sat = DEFAULT_SAT) {
  const t = +date, orbit = orbitAt(sat.id, t)
  if (!orbit) return { past: [], future: [] }
  const half = orbit.periodMin * 30000, now = toGeo(orbit.ecef(t))
  const past = [], future = [[now.lng, now.lat]]
  for (let ms = Math.ceil((t - half) / STEP) * STEP; ms <= t + half; ms += STEP) {
    const c = trackPoint(ms, orbit)
    if (c) (ms <= t ? past : future).push(c)
  }
  past.push([now.lng, now.lat])
  return { past: split(past), future: split(future) }
}

export const issPathGeoJSON = segs => ({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: segs ?? [] } })

// ── Visibility ──────────────────────────────────────────────────────────────

/** Ground radius (km) inside which the satellite is above a given height in the sky. */
export function getIssVisibilityRadiusKm(altKm, minAlt = 0) {
  const e = minAlt * Math.PI / 180
  return EARTH_R * Math.max(0, Math.acos(Math.min(1, EARTH_R / (EARTH_R + altKm) * Math.cos(e))) - e)
}

function sunlit(p, ms) {
  const r = len(p)
  return angle(bodyEcef.Sun(ms), p) < 180 - Math.asin(EARTH_R / r) * 180 / Math.PI
}
const sunAltAt = (ms, o, ax) => altAz(sub(bodyEcef.Sun(ms), o), ax).alt

let _vis = null
export function getIssVisibilityStatus(date, lat, lng, minAlt = 10, sat = DEFAULT_SAT) {
  const key = `${+date}|${lat}|${lng}|${minAlt}|${sat.id}|${orbitVersion}`
  if (_vis?.key === key) return _vis.r
  const r = status(+date, lat, lng, minAlt, sat)
  _vis = { key, r }
  return r
}
function status(ms, lat, lng, minAlt, sat) {
  const pos = getIssPosition(ms, sat), p = posAt(ms, sat)
  if (!pos) return { status: 'unavailable', label: `${sat.name} orbit isn't known this far out`, pos: null }
  if (!sunlit(p, ms)) return { status: 'not-sunlit', label: `${sat.name} is in Earth's shadow`, pos }
  if (lat == null || lng == null) return { status: 'sunlit', label: `${sat.name} is in sunlight`, pos }
  const o = placeEcef(lat, lng), ax = axes(lat, lng), look = altAz(sub(p, o), ax)
  if (look.alt < minAlt) return { status: 'out-of-range', label: 'Too low to see from your spot', pos, look }
  if (sunAltAt(ms, o, ax) > -6) return { status: 'daylight', label: 'Your sky is too bright', pos, look }
  return { status: 'visible', label: 'Visible from your spot', pos, look }
}

// ── Visible passes ──────────────────────────────────────────────────────────

/** Passes you can see with your own eyes: satellite lit, your sky dark. */
export function findVisiblePasses({ orbit, sat, lat, lng, start = Date.now(), days = 10, minAlt = 10 }) {
  const o = placeEcef(lat, lng), ax = axes(lat, lng)
  start = Math.max(start, orbit.from)
  const end = Math.min(start + days * DAY, orbit.to)
  const alt = ms => { const p = orbit.ecef(ms); return p ? altAz(sub(p, o), ax).alt : -90 }
  const seen = ms => { const p = orbit.ecef(ms); return !!p && altAz(sub(p, o), ax).alt >= minAlt && sunlit(p, ms) && sunAltAt(ms, o, ax) <= -6 }
  const flip = (a, b) => {            // moment visibility changes between a and b
    const va = seen(a)
    while (b - a > 200) { const m = (a + b) / 2; if (seen(m) === va) a = m; else b = m }
    return (a + b) / 2
  }
  const out = []
  let prev = seen(start), begin = prev ? start : null
  for (let ms = start + 20000; ms <= end; ms += 20000) {
    // Nothing to see in daylight, so skip ahead cheaply
    if (!prev && sunAltAt(ms, o, ax) > 0) { ms += 600000; continue }
    const now = seen(ms)
    if (now && !prev) begin = flip(ms - 20000, ms)
    if (!now && prev && begin != null) {
      const stop = flip(ms - 20000, ms)
      let peak = begin
      for (let i = 0; i <= 60; i++) { const t = begin + (stop - begin) * i / 60; if (alt(t) > alt(peak)) peak = t }
      const at = t => { const p = orbit.ecef(t), v = sub(p, o); return { time: new Date(t), ...altAz(v, ax), rangeKm: len(v) } }
      const a = at(begin), b = at(peak), c = at(stop)
      if (stop - begin > 20000) out.push({
        id: `${sat.id}-${Math.round(begin / 1000)}`, satId: sat.id, satName: sat.name,
        start: a.time, end: c.time, maxTime: b.time, maxAlt: b.alt,
        startDir: compass(a.az), maxDir: compass(b.az), endDir: compass(c.az),
        durationSec: Math.round((stop - begin) / 1000),
        fades: c.alt > minAlt + 1,     // ends by entering Earth's shadow, not by setting
        magnitude: sat.baseMag + 5 * Math.log10(b.rangeKm / 420),
      })
      begin = null
    }
    prev = now
  }
  return out
}
