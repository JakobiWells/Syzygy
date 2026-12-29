/**
 * Where each satellite is. Loads the best orbit data available and hands back
 * providers: { ecef(ms) -> [x, y, z] km, from, to, epochMs, periodMin, source }.
 *
 * A provider only answers inside the window where it's trustworthy. A low
 * orbit can't be predicted more than a couple of weeks out, so later dates
 * return null instead of a made-up position.
 */
import { propagate, twoline2satrec, gstime } from 'satellite.js'
import { DAY, spin, j2000ToEcef } from './skyFrame'

const REFRESH_MS = 6 * 3600_000
const TLE_REACH = 14 * DAY
const ARCHIVE_REACH = 7 * DAY
const MU = 398600.4418

export function tleProvider(line1, line2, reach = TLE_REACH) {
  const rec = twoline2satrec(line1.trim(), line2.trim())
  const epochMs = (rec.jdsatepoch - 2440587.5) * DAY
  return {
    kind: 'tle', source: 'CelesTrak', epochMs, from: epochMs - reach, to: epochMs + reach,
    periodMin: 2 * Math.PI / rec.no,
    ecef(ms) {
      const t = new Date(ms), p = propagate(rec, t)?.position
      return p ? spin([p.x, p.y, p.z], gstime(t)) : null
    },
  }
}

/** Smooth path through NASA's state vectors (quintic, using gravity for curvature). */
export function ephemerisProvider({ rows }) {
  const t = rows.map(r => r[0])
  const acc = r => { const d = Math.hypot(r[1], r[2], r[3]); return -MU / (d * d * d) }
  const r0 = Math.hypot(rows[0][1], rows[0][2], rows[0][3]), v2 = rows[0][4] ** 2 + rows[0][5] ** 2 + rows[0][6] ** 2
  const a = 1 / (2 / r0 - v2 / MU)
  return {
    kind: 'ephemeris', source: 'NASA', epochMs: t[0] * 1000, from: t[0] * 1000, to: t[t.length - 1] * 1000,
    periodMin: 2 * Math.PI * Math.sqrt(a ** 3 / MU) / 60,
    ecef(ms) {
      const s = ms / 1000
      if (s < t[0] || s > t[t.length - 1]) return null
      let lo = 0, hi = t.length - 1
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= s) lo = m; else hi = m }
      const A = rows[lo], B = rows[hi], h = t[hi] - t[lo]
      const u = (s - t[lo]) / h, u3 = u * u * u, u4 = u3 * u, u5 = u4 * u
      const h1 = 10 * u3 - 15 * u4 + 6 * u5
      const h2 = u - 6 * u3 + 8 * u4 - 3 * u5, h3 = 0.5 * u * u - 1.5 * u3 + 1.5 * u4 - 0.5 * u5
      const h4 = -4 * u3 + 7 * u4 - 3 * u5, h5 = 0.5 * u3 - u4 + 0.5 * u5
      const ka = acc(A), kb = acc(B)
      const p = [1, 2, 3].map(i =>
        A[i] * (1 - h1) + B[i] * h1 + h * (A[i + 3] * h2 + B[i + 3] * h4) + h * h * (ka * A[i] * h3 + kb * B[i] * h5))
      return j2000ToEcef(p, ms)
    },
  }
}

// ── Loading ─────────────────────────────────────────────────────────────────

const live = new Map()      // satId -> { provider, at, promise }
let archive = null, archivePromise = null
const archiveProviders = new Map()
export let orbitVersion = 0

export function loadOrbit(satId) {
  const s = live.get(satId) ?? {}
  if (s.provider && Date.now() - s.at < REFRESH_MS) return Promise.resolve(s.provider)
  if (s.promise) return s.promise
  s.promise = fetch(`/api/orbit?sat=${satId}`)
    .then(r => { if (!r.ok) throw new Error(`Orbit data request failed (${r.status})`); return r.json() })
    .then(d => {
      s.provider = d.kind === 'ephemeris' ? ephemerisProvider(d) : tleProvider(d.line1, d.line2)
      s.at = Date.now()
      orbitVersion++
      return s.provider
    })
    .finally(() => { s.promise = null })
  live.set(satId, s)
  return s.promise
}

/** Past ISS orbits, back to 1998. Large, so only loaded when the clock is in the past. */
export function loadArchive() {
  archivePromise ??= import('./issArchive.json')
    .then(m => { archive = m.default ?? m; orbitVersion++ })
    .catch(e => { archivePromise = null; throw e })
  return archivePromise
}

function fromArchive(ms) {
  if (!archive) return null
  let lo = 0, hi = archive.length - 1
  while (lo < hi) { const m = (lo + hi) >> 1; if (archive[m][0] < ms) lo = m + 1; else hi = m }
  const best = lo > 0 && ms - archive[lo - 1][0] < Math.abs(archive[lo][0] - ms) ? archive[lo - 1] : archive[lo]
  if (Math.abs(best[0] - ms) > ARCHIVE_REACH) return null
  if (!archiveProviders.has(best[0])) archiveProviders.set(best[0], tleProvider(best[1], best[2], ARCHIVE_REACH))
  return archiveProviders.get(best[0])
}

/** The provider to use at a moment, or null when the position isn't knowable. */
export function orbitAt(satId, ms) {
  const p = live.get(satId)?.provider
  if (p && ms >= p.from && ms <= p.to) return p
  return satId === 'iss' ? fromArchive(ms) : null
}

export const liveOrbit = satId => live.get(satId)?.provider ?? null
