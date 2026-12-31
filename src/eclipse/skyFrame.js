/**
 * Shared geometry for satellites, the Sun and the Moon, all in one
 * Earth-fixed frame (km). Angles in and out are degrees, times are UTC ms.
 */
import * as A from 'astronomy-engine'

export const D2R = Math.PI / 180
export const R2D = 180 / Math.PI
export const DAY = 86400000
const AU = 149597870.7
export const EQ_KM = 6378.137
export const POL_KM = 6356.752314
const ECC2 = 1 - (POL_KM / EQ_KM) ** 2

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const len = a => Math.hypot(a[0], a[1], a[2])
export const unit = a => { const n = len(a); return [a[0] / n, a[1] / n, a[2] / n] }
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const angle = (a, b) => Math.atan2(len(cross(a, b)), dot(a, b)) * R2D

/** Rotate an equator-of-date vector into the Earth-fixed frame. */
export const spin = ([x, y, z], theta) => {
  const c = Math.cos(theta), s = Math.sin(theta)
  return [x * c + y * s, y * c - x * s, z]
}

/** J2000 (EME2000) vector to Earth-fixed, including precession and nutation. */
export function j2000ToEcef([x, y, z], ms) {
  const time = A.MakeTime(new Date(ms))
  const v = A.RotateVector(A.Rotation_EQJ_EQD(time), new A.Vector(x, y, z, time))
  return spin([v.x, v.y, v.z], A.SiderealTime(time) * 15 * D2R)
}

const GRID = 600000

/** Apparent Sun or Moon position. Interpolates between exact 10-minute samples. */
function makeBody(name) {
  const cache = new Map()
  const exact = ms => {
    let v = cache.get(ms)
    if (!v) {
      const time = A.MakeTime(new Date(ms))
      const src = name === 'Moon' ? time.AddDays(-1.28 / 86400) : time
      const g = A.RotateVector(A.Rotation_EQJ_EQD(time), A.GeoVector(name, src, name === 'Sun'))
      v = [g.x * AU, g.y * AU, g.z * AU]
      if (cache.size > 6000) cache.clear()
      cache.set(ms, v)
    }
    return v
  }
  return ms => {
    const i = Math.floor(ms / GRID) * GRID, f = (ms - i) / GRID
    const p0 = exact(i - GRID), p1 = exact(i), p2 = exact(i + GRID), p3 = exact(i + 2 * GRID)
    const v = [0, 1, 2].map(k =>              // Catmull-Rom
      p1[k] + 0.5 * f * (p2[k] - p0[k] + f * (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k] + f * (3 * (p1[k] - p2[k]) + p3[k] - p0[k]))))
    return spin(v, A.SiderealTime(A.MakeTime(new Date(ms))) * 15 * D2R)
  }
}
export const bodyEcef = { Sun: makeBody('Sun'), Moon: makeBody('Moon') }

export function placeEcef(lat, lng, altM = 0) {
  const p = lat * D2R, l = lng * D2R
  const N = EQ_KM / Math.sqrt(1 - ECC2 * Math.sin(p) ** 2), h = altM / 1000
  return [(N + h) * Math.cos(p) * Math.cos(l), (N + h) * Math.cos(p) * Math.sin(l), (N * (1 - ECC2) + h) * Math.sin(p)]
}

/** Earth-fixed point to { lng, lat, altKm }. */
export function toGeo([x, y, z]) {
  const p = Math.hypot(x, y)
  let lat = Math.atan2(z, p * (1 - ECC2)), N = EQ_KM
  for (let i = 0; i < 5; i++) {
    N = EQ_KM / Math.sqrt(1 - ECC2 * Math.sin(lat) ** 2)
    lat = Math.atan2(z + ECC2 * N * Math.sin(lat), p)
  }
  const altKm = Math.abs(lat) < 1.4 ? p / Math.cos(lat) - N : z / Math.sin(lat) - N * (1 - ECC2)
  return { lng: Math.atan2(y, x) * R2D, lat: lat * R2D, altKm }
}

/** Local east, north and up directions at a place. */
export function axes(lat, lng) {
  const p = lat * D2R, l = lng * D2R
  return {
    e: [-Math.sin(l), Math.cos(l), 0],
    n: [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)],
    u: [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)],
  }
}

export function altAz(v, ax) {
  const d = unit(v)
  return { alt: Math.asin(dot(d, ax.u)) * R2D, az: (Math.atan2(dot(d, ax.e), dot(d, ax.n)) * R2D + 360) % 360 }
}

export const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
export const compass = az => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8]

/** Height of the sun in degrees from a place, without the lift from air. */
export const sunAltitude = (ms, lat, lng) => altAz(sub(bodyEcef.Sun(ms), placeEcef(lat, lng)), axes(lat, lng)).alt

/** Sunrise and sunset on the local day around `ms`, or null when the sun stays up or down. */
export function daylight(ms, lat, lng) {
  const start = Math.floor((ms + lng * 240000) / 86400000) * 86400000 - lng * 240000
  let rise = null, set = null, was = sunAltitude(start, lat, lng) > -0.83
  for (let t = start + 240000; t <= start + 86400000; t += 240000) {
    const up = sunAltitude(t, lat, lng) > -0.83
    if (up && !was) rise ??= t
    if (!up && was) set = t
    was = up
  }
  return rise && set && set > rise ? { rise, set } : null
}
