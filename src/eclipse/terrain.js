/**
 * The ground around a place, from public AWS elevation tiles (Terrarium).
 *
 * loadPanorama() works out everything visible from a spot: for each direction it
 * walks outward, using fine tiles nearby and coarser ones far away, and keeps
 * whatever rises above what came before. It allows for Earth's curve and for
 * air bending light, so distant peaks sit at the right height.
 */
import { useEffect, useState } from 'react'

const D2R = Math.PI / 180, R2D = 180 / Math.PI
const EARTH_M = 6371000
const BEND = 1 - 0.13               // standard refraction lifts far things by 13% of the drop
const EYE_M = 2

// ── Tiles ───────────────────────────────────────────────────────────────────

const tiles = new Map()             // "z/x/y" -> promise of 256x256 elevations in meters, or null

export function elevationTile(z, x, y) {
  const n = 1 << z
  if (y < 0 || y >= n) return Promise.resolve(null)
  const key = `${z}/${((x % n) + n) % n}/${y}`
  if (tiles.has(key)) return tiles.get(key)
  if (tiles.size > 400) tiles.delete(tiles.keys().next().value)
  const tile = fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`)
    .then(r => (r.ok ? r.blob() : Promise.reject(new Error(`elevation ${r.status}`))))
    .then(b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
    .then(img => {
      const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 })
      const g = c.getContext('2d', { willReadFrequently: true })
      g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536)
      for (let i = 0; i < 65536; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768
      return out
    })
    .catch(() => { tiles.delete(key); return null })       // treated as sea level, retried next time
  tiles.set(key, tile)
  return tile
}

export const mercX = lng => (lng + 180) / 360
export const mercY = lat => 0.5 - Math.asinh(Math.tan(lat * D2R)) / (2 * Math.PI)

/** Ground height in meters at a place, or null if the terrain service is down. */
export async function groundElevation(lat, lng) {
  const n = 1 << 12, x = mercX(lng) * n, y = mercY(lat) * n
  const tile = await elevationTile(12, Math.floor(x), Math.floor(y))
  if (!tile) return null
  const e = tile[Math.floor((y % 1) * 256) * 256 + Math.floor((x % 1) * 256)]
  return e < -430 ? 0 : e             // lower than the Dead Sea means it's the sea floor
}

/** 3x3 tiles around a point as one grid with smooth lookups. */
async function patch(z, lat, lng) {
  const n = 1 << z, x0 = Math.floor(mercX(lng) * n) - 1, y0 = Math.floor(mercY(lat) * n) - 1
  const W = 768, grid = new Float32Array(W * W)
  const got = await Promise.all(Array.from({ length: 9 }, (_, i) => elevationTile(z, x0 + i % 3, y0 + Math.floor(i / 3))))
  got.forEach((t, i) => {
    if (!t) return
    for (let r = 0; r < 256; r++) grid.set(t.subarray(r * 256, r * 256 + 256), (Math.floor(i / 3) * 256 + r) * W + (i % 3) * 256)
  })
  const S = n * 256
  return {
    ok: got.some(Boolean),
    meters: 2 * Math.PI * EARTH_M * Math.cos(lat * D2R) / S,        // ground size of one pixel
    at(mx, my) {
      const gx = mx * S - x0 * 256 - 0.5, gy = my * S - y0 * 256 - 0.5
      const ix = gx | 0, iy = gy | 0
      if (gx < 0 || gy < 0 || ix > W - 2 || iy > W - 2) return 0
      const fx = gx - ix, fy = gy - iy, i = iy * W + ix
      return (grid[i] * (1 - fx) + grid[i + 1] * fx) * (1 - fy) + (grid[i + W] * (1 - fx) + grid[i + W + 1] * fx) * fy
    },
  }
}

// ── Panorama ────────────────────────────────────────────────────────────────

export const COLS = 2880, ROWS = 512        // 8 columns per degree
export const FLOOR = -10                    // lowest angle kept, degrees
export const NEAR_M = 40, FAR_LOG = Math.log(300000 / NEAR_M)

async function build(lat, lng) {
  const levels = await Promise.all([12, 10, 8].map(z => patch(z, lat, lng)))
  if (!levels.some(l => l.ok)) return null
  const tileKm = z => 40075000 * Math.cos(lat * D2R) / 2 ** z
  const reach = [tileKm(12), tileKm(10), tileKm(8)].map(m => m * 0.97)
  const mx0 = mercX(lng), my0 = mercY(lat)
  const ground = levels[0].at(mx0, my0)
  const eye = Math.max(ground, ground < -430 ? 0 : Math.min(ground, 0)) + EYE_M
  const wet = e => e <= 0 && ground > -5

  // Distances to test: tight steps nearby, longer ones far off
  const steps = []
  for (let d = NEAR_M; d < reach[2]; d += Math.max(15, d * 0.008)) steps.push(d)

  const ridge = new Float32Array(COLS)
  const seen = Array.from({ length: COLS })
  let top = 3
  for (let c = 0; c < COLS; c++) {
    if (c % 180 === 0) await new Promise(r => setTimeout(r))       // keep the page responsive
    const az = c / COLS * 2 * Math.PI, sin = Math.sin(az), cos = Math.cos(az)
    let best = -Infinity
    const hits = []
    for (const d of steps) {
      const a = d / EARTH_M
      const la = lat * D2R + a * cos - 0.5 * a * a * Math.tan(lat * D2R) * sin * sin
      const mx = mx0 + a * sin / Math.cos((la + lat * D2R) / 2) / (2 * Math.PI)
      const my = 0.5 - Math.asinh(Math.tan(la)) / (2 * Math.PI)
      const L = levels[d < reach[0] ? 0 : d < reach[1] ? 1 : 2]
      const raw = L.at(mx, my), water = wet(raw), e = water ? 0 : raw
      const slope = (e - eye - d * a / 2 * BEND) / d
      if (slope <= best) continue
      best = slope
      const px = L.meters / (2 * Math.PI * EARTH_M * Math.cos(lat * D2R))
      hits.push(Math.atan(slope) * R2D, d,
        water ? 0 : (L.at(mx + px, my) - L.at(mx - px, my)) / (2 * L.meters),       // rise toward the east
        water ? 0 : (L.at(mx, my - px) - L.at(mx, my + px)) / (2 * L.meters),       // and the north
        water ? 1 : 0)
    }
    ridge[c] = Math.atan(best) * R2D
    top = Math.max(top, ridge[c] + 0.3)
    seen[c] = hits
  }

  // Paint what's visible into a picture: distance, slopes, land or water
  const data = new Uint8Array(COLS * ROWS * 4), perDeg = ROWS / (top - FLOOR)
  for (let c = 0; c < COLS; c++) {
    const h = seen[c]
    let row = 0
    for (let i = 0; i < h.length; i += 5) {
      const to = Math.min(ROWS, Math.ceil((h[i] - FLOOR) * perDeg))
      const px = [255 * Math.log(h[i + 1] / NEAR_M) / FAR_LOG, 128 + 85 * h[i + 2], 128 + 85 * h[i + 3], h[i + 4] ? 0 : 255].map(v => Math.max(0, Math.min(255, Math.round(v))))
      for (; row < to; row++) data.set(px, (row * COLS + c) * 4)
    }
    for (; row < ROWS && row > 0; row++) data.copyWithin((row * COLS + c) * 4, ((row - 1) * COLS + c) * 4, ((row - 1) * COLS + c) * 4 + 4)
  }
  return { ridge, data, top, ground }
}

/**
 * Can each of these spots see past the hills toward its sun? `list` holds
 * { id, lat, lng, alt, az }; fills `out` with id -> true or false.
 */
export async function sunClears(list, out) {
  const z = 11, n = 256 * 2 ** z
  const height = async (mx, my) => {
    const x = mx * n, y = my * n, t = await elevationTile(z, Math.floor(x / 256), Math.floor(y / 256))
    return t ? Math.max(0, t[(Math.floor(y) & 255) * 256 + (Math.floor(x) & 255)]) : 0
  }
  await Promise.all(list.map(async s => {
    if (out.has(s.id)) return
    const rise = Math.tan(s.alt * D2R), per = 1 / (2 * Math.PI * EARTH_M * Math.cos(s.lat * D2R))
    const mx = mercX(s.lng), my = mercY(s.lat), sin = Math.sin(s.az * D2R), cos = Math.cos(s.az * D2R)
    const eye = await height(mx, my) + 5
    let clear = s.alt > 0
    // Nothing nearby is more than about 4 km higher, so stop once the line of sight is
    for (let d = 90; clear && d < 60000 && d * rise < 4000; d += Math.max(60, d * 0.03)) {
      if (await height(mx + sin * d * per, my - cos * d * per) - d * d / (2 * EARTH_M) * BEND > eye + d * rise) clear = false
    }
    out.set(s.id, clear)
  }))
}

const panoramas = new Map()
export function loadPanorama(lat, lng) {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`
  if (!panoramas.has(key)) {
    if (panoramas.size > 6) panoramas.delete(panoramas.keys().next().value)
    panoramas.set(key, build(lat, lng).catch(e => { console.warn('[terrain]', e); return null }).then(p => { if (!p) panoramas.delete(key); return p }))
  }
  return panoramas.get(key)
}

/** Height of the skyline in degrees toward a compass direction. */
export function skyline(pano, az) {
  const f = (((az % 360) + 360) % 360) / 360 * COLS, i = Math.floor(f)
  return pano.ridge[i % COLS] * (1 - f + i) + pano.ridge[(i + 1) % COLS] * (f - i)
}

export function usePanorama(lat, lng) {
  const key = lat == null ? null : `${lat.toFixed(3)},${lng.toFixed(3)}`
  const [state, setState] = useState({})
  useEffect(() => {
    if (!key) return
    let on = true
    loadPanorama(lat, lng).then(pano => on && setState({ key, pano }))
    return () => { on = false }
  }, [key])
  return state.key === key ? state.pano : null      // never show the last place's hills
}
