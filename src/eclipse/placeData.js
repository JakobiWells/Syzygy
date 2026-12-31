/** Facts about a place: time zone, clear-sky odds, nearby cities, hotels. */
import { useEffect, useState } from 'react'
import tzLookup from '@photostructure/tz-lookup'
import { centralView, localCircumstances, distanceKm } from './localEclipse.js'
import { FEATURED } from './featured.js'

// ── Time ────────────────────────────────────────────────────────────────────

export const tzAt = (lat, lng) => { try { return tzLookup(lat, lng) } catch { return 'UTC' } }

// Morocco went back to GMT for good on Sept 20, 2026. Browsers that haven't
// been updated since still add an hour, so don't rely on them for it.
const MOROCCO_GMT = Date.UTC(2026, 8, 20, 1)
export const moroccoChanged = (ms, tz) => (tz === 'Africa/Casablanca' || tz === 'Africa/El_Aaiun') && ms >= MOROCCO_GMT

const formatters = new Map()
function format(ms, tz, opts, locale = 'en-US') {
  const timeZone = moroccoChanged(ms, tz) ? 'UTC' : tz
  const key = `${locale}|${timeZone}|${JSON.stringify(opts)}`
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(locale, { ...opts, timeZone }))
  return formatters.get(key).format(ms)
}
export const clockTime = (ms, tz) => format(ms, tz, { hour: 'numeric', minute: '2-digit' })
export const clockTimeSec = (ms, tz) => format(ms, tz, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
export const longDate = (ms, tz) => format(ms, tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', ...(ms < -62135596800000 && { era: 'short' }) })
export const shortDate = (ms, tz) => format(ms, tz, { weekday: 'short', month: 'short', day: 'numeric' })
export const isoDate = (ms, tz) => format(ms, tz, {}, 'en-CA')

export function duration(seconds, long = false) {
  if (!seconds) return ''
  const s = Math.round(seconds), m = Math.floor(s / 60), r = s % 60
  if (long) return [m && `${m} min`, (r || !m) && `${r} s`].filter(Boolean).join(' ')
  return m ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`
}

// ── Static data files, loaded once ──────────────────────────────────────────

const files = new Map()
function getJson(url) {
  if (!files.has(url)) {
    files.set(url, fetch(url).then(r => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null))
      .catch(() => { files.delete(url); return null }))
  }
  return files.get(url)
}

const cellOf = (lat, lng) => `${Math.floor(lat)}_${Math.floor(((lng + 540) % 360 + 360) % 360 - 180)}`

/** Cities in the path of an upcoming eclipse (empty when there's no list). */
export async function loadCities(cat) {
  const rows = await getJson(`/cities/${cat}.json`)
  return (rows ?? []).map(([name, country, lng, lat, pop, seconds, alt, clear]) => ({ name, country, lng, lat, pop, seconds, alt, clear }))
}

// ── Clear-sky odds ──────────────────────────────────────────────────────────

const FIRST_YEAR = 2001
const CLEAR = 30        // "mostly clear" means under this % cloud
const liveOdds = new Map()

/**
 * { clear: % of days mostly clear, cloud: average %, hourly: bool } or null.
 * Bundled for upcoming paths (at the eclipse's own hour); elsewhere asks NASA
 * POWER for daily records.
 */
export async function skyOdds(entry, lat, lng) {
  const bundled = (await getJson(`/clouds/${entry.cat}.json`))?.[cellOf(lat, lng)]
  if (bundled) return { cloud: bundled[0], clear: bundled[1], hourly: true }
  const r = localCircumstances(entry, lat, lng)
  if (!r?.visible) return null
  const day = new Date(r.max.ms)
  const key = `${cellOf(lat, lng)}|${day.getUTCMonth()}-${day.getUTCDate()}`
  if (!liveOdds.has(key)) liveOdds.set(key, dailyOdds(lat, lng, day).catch(() => { liveOdds.delete(key); return null }))
  return liveOdds.get(key)
}

async function dailyOdds(lat, lng, day) {
  const last = new Date().getUTCFullYear() - 1
  const res = await fetch('https://power.larc.nasa.gov/api/temporal/daily/point?parameters=CLOUD_AMT&community=RE' +
    `&longitude=${lng.toFixed(2)}&latitude=${lat.toFixed(2)}&start=${FIRST_YEAR}0101&end=${last}1231&format=JSON`)
  if (!res.ok) throw new Error(`NASA POWER ${res.status}`)
  const d = (await res.json()).properties.parameter.CLOUD_AMT
  const vals = []
  for (let y = FIRST_YEAR; y <= last; y++) {
    for (let k = -5; k <= 5; k++) {
      const v = d[new Date(Date.UTC(y, day.getUTCMonth(), day.getUTCDate() + k)).toISOString().slice(0, 10).replaceAll('-', '')]
      if (v >= 0) vals.push(v)
    }
  }
  if (vals.length < 60) return null
  return {
    cloud: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
    clear: Math.round(100 * vals.filter(v => v < CLEAR).length / vals.length),
    hourly: false,
  }
}

export function useSkyOdds(entry, place) {
  const [odds, setOdds] = useState({ loading: false, value: null })
  useEffect(() => {
    if (!entry || !place) return
    let on = true
    setOdds({ loading: true, value: null })
    skyOdds(entry, place.lat, place.lng).then(value => on && setOdds({ loading: false, value }))
    return () => { on = false }
  }, [entry?.cat, place?.lat, place?.lng])
  return odds
}

// ── Night sky darkness ──────────────────────────────────────────────────────

export const BORTLE = ['', 'pristine', 'very dark', 'rural', 'rural edge', 'suburban', 'bright suburban', 'urban edge', 'city', 'inner city']
let bortleMap = null

/** Bortle class 1 (darkest) to 9 at a place, from a world map image where gray = class. */
export function useBortle(place) {
  const [v, setV] = useState(null)
  useEffect(() => {
    let on = true
    bortleMap ??= new Promise((ok, no) => {
      const img = new Image()
      img.onerror = () => { bortleMap = null; no() }
      img.onload = () => {
        const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0)
        ok((lat, lng) => ctx.getImageData(Math.min(c.width - 1, Math.floor((lng + 180) / 360 * c.width)), Math.min(c.height - 1, Math.floor((90 - lat) / 180 * c.height)), 1, 1).data[0])
      }
      img.src = '/bortle_2025.png'
    })
    bortleMap.then(at => on && setV(at(place.lat, place.lng) || null)).catch(() => {})
    return () => { on = false }
  }, [place.lat, place.lng])
  return v
}

// ── Hotels ──────────────────────────────────────────────────────────────────

const rated = new Map()

/** Every place to stay in one map cell, each with its totality length. */
async function hotelCell(entry, cell) {
  const key = `${entry.cat}|${cell}`
  if (rated.has(key)) return rated.get(key)
  const index = await getJson('/hotels/index.json')
  if (!index?.includes(cell)) { rated.set(key, []); return [] }
  const rows = (await getJson(`/hotels/${cell}.json`)) ?? []
  const list = rows.map(([name, lng, lat, type, web, phone, stars = 0, flags = 0], i) => ({
    id: `${cell}.${i}`, name, lng, lat, type, web, phone, stars, flags, ...centralView(entry, lat, lng),
  }))
  rated.set(key, list)
  return list
}

function cellsIn(w, s, e, n) {
  const out = []
  for (let la = Math.floor(s); la <= Math.floor(n); la++)
    for (let ln = Math.floor(w); ln <= Math.floor(e); ln++) out.push(cellOf(la, ln))
  return out
}

const stays = new Map()

/**
 * Where to stay for a whole eclipse: { total, towns, popular }, or null when
 * there's no hotel data for it. Built by scripts/buildStays.mjs.
 */
export function loadStays(entry) {
  if (!FEATURED.some(f => f.cat === entry?.cat && f.hotels)) return Promise.resolve(null)
  if (!stays.has(entry.cat)) {
    stays.set(entry.cat, getJson(`/hotels/stays-${entry.cat}.json`).then(d => d && {
      total: d.total,
      towns: d.towns.map(([name, country, lng, lat, n, seconds, , facets]) => ({ name, country, lng, lat, n, seconds, facets })),
      popular: d.popular.map(([id, name, lng, lat, type, web, phone, where, stars, flags]) => ({ id, name, lng, lat, type, web, phone, where, stars, flags, ...centralView(entry, lat, lng) })),
    }))
  }
  return stays.get(entry.cat)
}

export function useStays(entry) {
  const [state, setState] = useState(null)
  useEffect(() => { let on = true; setState(null); loadStays(entry).then(v => on && setState(v)); return () => { on = false } }, [entry?.cat])
  return state
}

/** Address, rooms, check-in times and the like for one hotel. Only its own page needs these. */
export async function hotelDetails(id) {
  const [cell, i] = id.split('.')
  return (await getJson(`/hotels/more/${cell}.json`))?.[i] ?? {}
}

/** All hotels in a map view. */
export async function hotelsInBounds(entry, [w, s, e, n]) {
  const lists = await Promise.all(cellsIn(w, s, e, n).map(c => hotelCell(entry, c)))
  return lists.flat()
}

/** All hotels within `km` of a place, nearest first. */
export async function hotelsNear(entry, lat, lng, km = 40) {
  const dLat = km / 111, dLng = km / (111 * Math.max(0.15, Math.cos(lat * Math.PI / 180)))
  const all = await hotelsInBounds(entry, [lng - dLng, lat - dLat, lng + dLng, lat + dLat])
  return all.map(h => ({ ...h, km: distanceKm([lng, lat], [h.lng, h.lat]) }))
    .filter(h => h.km <= km).sort((a, b) => a.km - b.km)
}

/**
 * Where "Check dates" goes. One function so commission links can be switched
 * on in one place once a partner account exists.
 */
export function bookingUrl({ name, city, eclipseMs, tz }) {
  const q = new URLSearchParams({
    ss: [name, city].filter(Boolean).join(', '),
    checkin: isoDate(eclipseMs - 86400000, tz),       // arrive the day before
    checkout: isoDate(eclipseMs + 86400000, tz),
    group_adults: 2, no_rooms: 1,
  })
  return `https://www.booking.com/searchresults.html?${q}`
}

// ── Saved spots ─────────────────────────────────────────────────────────────

const KEY = 'syzygy-spots'
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? [] } catch { return [] } }

export function useSavedSpots() {
  const [spots, setSpots] = useState(read)
  const save = next => { setSpots(next); try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ } }
  const same = (a, b) => Math.abs(a.lat - b.lat) < 0.002 && Math.abs(a.lng - b.lng) < 0.002
  return {
    spots,
    has: p => !!p && spots.some(s => same(s, p)),
    toggle: p => save(spots.some(s => same(s, p)) ? spots.filter(s => !same(s, p)) : [...spots, { name: p.name, lat: p.lat, lng: p.lng }].slice(-12)),
    remove: p => save(spots.filter(s => !same(s, p))),
  }
}

// ── Calendar file ───────────────────────────────────────────────────────────

export function calendarFile(r, place, title) {
  const z = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
  const esc = s => s.replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n')
  const lines = [`Partial phase begins ${clockTimeSec(r.start.ms, place.tz)}`]
  if (r.second) lines.push(`${r.kind === 'total' ? 'Totality' : 'Ring of fire'} ${clockTimeSec(r.second.ms, place.tz)} to ${clockTimeSec(r.third.ms, place.tz)} (${duration(r.duration)})`)
  else lines.push(`Maximum ${clockTimeSec(r.max.ms, place.tz)}, ${Math.round(r.obscuration * 100)}% covered`)
  lines.push(`Partial phase ends ${clockTimeSec(r.end.ms, place.tz)}`, 'Times are local. Use certified eclipse glasses except during totality.', window.location.href)
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Syzygy//Eclipse Planner//EN', 'BEGIN:VEVENT',
    `UID:${r.max.ms}-${place.lat.toFixed(3)}-${place.lng.toFixed(3)}@syzygy.jakobiwells.com`, `DTSTAMP:${z(Date.now())}`,
    `DTSTART:${z(r.start.ms)}`, `DTEND:${z(r.end.ms)}`, `SUMMARY:${esc(title)}`, `LOCATION:${esc(place.name)}`,
    `GEO:${place.lat.toFixed(5)};${place.lng.toFixed(5)}`, `DESCRIPTION:${esc(lines.join('\n'))}`,
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
}
