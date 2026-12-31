import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import mapboxgl from 'mapbox-gl'
import * as turf from '@turf/turf'
import 'mapbox-gl/dist/mapbox-gl.css'

import { getPath, localCircumstances, nearestCentral, shadowOutline } from './localEclipse'
import { tzAt, loadStays } from './placeData'
import { FEATURED } from './featured'
import { useCatalog } from './useCatalog'
import { useLunarCatalog } from './useLunarCatalog'
import { buildLunarZones } from './lunarVisibility'
import { initLayers, applyLayerVisibility, EMPTY_POLY, EMPTY_LINE, EMPTY_FC, EMPTY_ISS_PATH } from './mapLayers'
import { meteorGeoJSON, SHOWERS, peakDate } from './MeteorShowers'
import { ALL_TRANSITS } from './PlanetaryTransits'
import { findEvents } from './ConjunctionsPanel'
import { computeElongations } from './solarSystemEvents'
import { fullMoonsInRange } from './MoonsPanel'
import { perihelionsInRange } from './CometsPanel'
import { EventPinsProvider, useEventPins, toEvent } from './eventPins'
import { useSimTime } from '../time/TimeContext'
import { useOverlays, OVERLAY_DEFAULTS } from './OverlaysContext'
import { getNightPolygon, getDayPolygon } from './daynight'
import { sanitizePolygon, sanitizeLine } from './polarGeometry'
import { ShadeLayer } from './shadeLayer'
import { NO_FILTERS } from './hotelFilters'
import { sunAltitude } from './skyFrame'
import SunIndicator from './SunIndicator'
import MoonIndicator from './MoonIndicator'
import IssIndicator from './IssIndicator'
import {
  prepareSatellite, getIssGroundTrackPhases, issPathGeoJSON,
  getIssVisibilityRadiusKm, getIssVisibilityStatus, SATELLITES,
} from './issEngine'
import Viewer from './Viewer'
import RainViewerLayers from './RainViewerLayers'
import AuroraLayer from './AuroraLayer'
import BortleLegend from './BortleLegend'
import WeatherLegend from './WeatherLegend'
import HotelLayer from './HotelLayer'
import Panel from './Panel'
import Explore, { ExploreButton } from './Explore'
import ShadeKey from './ShadeKey'
import TimeDock from '../time/TimeDock'
import ErrorBoundary from '../components/ErrorBoundary'
import './eclipse.css'
import './app.css'

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN
const NO_METEOR = { shower: null, peakDate: null }
const LUNAR_ZONES = ['pen', 'part', 'tot', 'enttot', 'entpart', 'entecl']
const isPhone = () => window.matchMedia('(max-width: 760px)').matches

/** "Tangier, Tangier-Tetouan-Al Hoceima, Morocco" becomes "Tangier, Morocco". */
function shortName(f) {
  const ctx = k => (f.id.startsWith(k) ? f : f.context?.find(c => c.id.startsWith(k)))
  const country = ctx('country'), region = ctx('region')
  const big = ['us', 'ca', 'au', 'br'].includes((country?.short_code ?? country?.properties?.short_code ?? '').toLowerCase())
  const name = c => c?.text_en ?? c?.text
  const parts = [name(ctx('place')) ?? name(region), big && region ? name(region) : name(country)]
  return parts.filter((p, i) => p && p !== parts[i - 1]).join(', ')
}

async function placeName(lat, lng) {
  try {
    const res = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?types=place,region,country&language=en&access_token=${TOKEN}`)
    const f = (await res.json()).features?.[0]
    if (f) return shortName(f)
  } catch { /* fall back to coordinates */ }
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(2)}°${lng >= 0 ? 'E' : 'W'}`
}

// ── Path geometry ───────────────────────────────────────────────────────────

const unwrap = coords => coords.reduce((out, [lng, lat]) => {
  let l = lng
  const prev = out[out.length - 1]?.[0]
  if (prev !== undefined) { while (l - prev > 180) l -= 360; while (prev - l > 180) l += 360 }
  out.push([l, lat])
  return out
}, [])

const ring = path => {
  const n = unwrap(path.north), s = unwrap(path.south)
  while (s[0][0] - n[0][0] > 180) s.forEach(p => { p[0] -= 360 })
  while (n[0][0] - s[0][0] > 180) s.forEach(p => { p[0] += 360 })
  return [...n, ...s.reverse(), n[0]]
}

function pathFeatures(entry) {
  const path = getPath(entry)
  if (!path) return null
  // A hybrid eclipse is ring-shaped at the ends and total in the middle
  const runs = { total: [], annular: [] }
  path.center.forEach((p, i) => {
    const k = path.total[i] ? 'total' : 'annular'
    if (i && path.total[i] === path.total[i - 1]) runs[k][runs[k].length - 1].push(p)
    else runs[k].push(i ? [path.center[i - 1], p] : [p])
  })
  const lines = list => ({ type: 'FeatureCollection', features: list.filter(r => r.length > 1).map(r => sanitizeLine(unwrap(r))).filter(Boolean) })
  return {
    band: sanitizePolygon(turf.polygon([ring(path)])),
    north: sanitizeLine(unwrap(path.north)), south: sanitizeLine(unwrap(path.south)),
    center: sanitizeLine(unwrap(path.center)), total: lines(runs.total), annular: lines(runs.annular),
  }
}

// ─── URL pin resolution ─────────────────────────────────────────────────────
// Pin ids are compact and self-describing: se-<cat>, le-<cat>, ms-<id>-<year>,
// tr-<id>, el-<id>, cj-<id>, op-<id>. Resolve back to full events on load.

function resolvePinId(id, catalog, lunarCatalog) {
  const dash = id.indexOf('-')
  if (dash < 0) return null
  const prefix = id.slice(0, dash)
  const rest = id.slice(dash + 1)
  switch (prefix) {
    case 'se': { const e = catalog.find(e => String(e.cat) === rest);      return e ? toEvent('eclipse', e) : null }
    case 'le': { const e = lunarCatalog.find(e => String(e.cat) === rest); return e ? toEvent('eclipse', e) : null }
    case 'ms': {
      const m = rest.match(/^(.+)-(-?\d+)$/)
      const shower = m && SHOWERS.find(s => s.id === m[1])
      return shower ? toEvent('meteor', { shower, peakDate: peakDate(shower, Number(m[2])) }) : null
    }
    case 'tr': { const t = ALL_TRANSITS.find(t => t.id === rest); return t ? toEvent('transit', t) : null }
    case 'el': {
      // elong-<planet>-<year>-<month>: recompute around that year
      const ym = rest.match(/-(\d{4})-\d{1,2}$/)
      if (!ym) return null
      try {
        const start = new Date(Date.UTC(Number(ym[1]) - 1, 9, 1))
        const e = computeElongations(start, 14).find(e => e.id === rest)
        return e ? toEvent('elongation', e) : null
      } catch { return null }
    }
    case 'cj':
    case 'op': {
      const kind = prefix === 'cj' ? 'conjunction' : 'opposition'
      const ym = rest.match(/(-?\d{1,4})-\d{2}-\d{2}$/)
      if (!ym) return null
      try {
        const start = new Date(Date.UTC(Number(ym[1]) - 1, 0, 1))
        const e = findEvents(kind, kind === 'conjunction' ? 0 : 180, start, 4).find(e => e.id === rest)
        return e ? toEvent(kind, e) : null
      } catch { return null }
    }
    case 'mo': {
      // mo-YYYY-MM-DD: recompute full moons for that year
      const y = Number(rest.slice(0, 4))
      if (!isFinite(y)) return null
      try {
        const m = fullMoonsInRange(y, y)
          .map(m => toEvent('moon', m))
          .find(e => e.id === id)
        return m ?? null
      } catch { return null }
    }
    case 'cm': {
      // cm-<cometId>-<year>
      const m = rest.match(/^(.+)-(\d{4})$/)
      if (!m) return null
      try {
        const y = Number(m[2])
        const evt = perihelionsInRange(y, y)
          .map(p => toEvent('comet', p))
          .find(e => e.id === id)
        return evt ?? null
      } catch { return null }
    }
    default: return null
  }
}

// ─── Page ────────────────────────────────────────────────────────────────────

function Planner() {
  const [params, setParams] = useSearchParams()
  const { catalog } = useCatalog()
  const { catalog: lunarCatalog } = useLunarCatalog()
  const { simTime, setSimTime, pause } = useSimTime()
  const { overlays, projection, setOverlaysBulk } = useOverlays()
  const { pins, focused, addPin, focusPin, hiddenIds } = useEventPins()

  const holder = useRef(null)
  const mapRef = useRef(null)
  const marker = useRef(null)
  const greatestMarker = useRef(null)
  const terrain = useRef(null)
  const lastNight = useRef(0)
  const [ready, setReady] = useState(false)
  const [mapError, setMapError] = useState(null)
  const [place, setPlace] = useState(null)
  const [transitPaths, setTransitPaths] = useState(null)
  const [hotel, setHotel] = useState(null)
  const [weatherStatus, setWeatherStatus] = useState(null)
  const [filters, setFilters] = useState(NO_FILTERS)      // shared by the hotel list and the map
  const [sunny, setSunny] = useState(null)                // which hotels the hills don't block, once asked
  const [viewer, setViewer] = useState(() => (isPhone() ? 'closed' : 'card'))
  const [viewerTab, setViewerTab] = useState('sky')
  const [exploring, setExploring] = useState(null)      // which Explore tab is open

  const map = ready ? mapRef.current : null
  const shown = focused && !hiddenIds.has(focused.id) ? focused : null
  const eclipse = shown?.kind === 'eclipse' ? shown.payload : null
  const solar = eclipse && eclipse.kind !== 'lunar' ? eclipse : null
  const meteor = shown?.kind === 'meteor' ? shown.payload : NO_METEOR
  const planetTransit = shown?.kind === 'transit' ? shown.payload : null
  const geo = useMemo(() => (solar ? pathFeatures(solar) : null), [solar?.cat])

  // ── Address bar: event, spot and any changed layers, so links can be shared ──

  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || !catalog || !lunarCatalog) return
    restored.current = true
    pause()
    const layers = params.get('layers')
    if (layers) setOverlaysBulk(Object.fromEntries(layers.split('.').filter(k => k in OVERLAY_DEFAULTS).map(k => [k, !OVERLAY_DEFAULTS[k]])))

    const ids = (params.get('e') ?? params.get('pins') ?? '').split('.').filter(Boolean)
    const events = ids.map(id => resolvePinId(id, catalog, lunarCatalog)).filter(Boolean)
    const main = events.find(e => e.id === params.get('focus')) ?? events[0]
      ?? resolvePinId(`se-${params.get('eclipse')}`, catalog, lunarCatalog)
      ?? nextEclipse(catalog)
    events.forEach(e => e !== main && addPin(e, false))
    addPin(main, true)

    // ?at=lat,lng (or the older ?lat=&lng=)
    const [la, ln] = (params.get('at')?.split(',') ?? [params.get('lat'), params.get('lng')]).map(v => (v == null || v === '' ? NaN : Number(v)))
    if (Math.abs(la) <= 90 && Math.abs(ln) <= 180) goTo({ lat: la, lng: ln, name: params.get('name') }, main)
  }, [catalog, lunarCatalog])

  useEffect(() => {
    if (!restored.current || !pins.length) return
    const next = {}
    const ids = [focused?.id, ...pins.map(p => p.id).filter(id => id !== focused?.id)].filter(Boolean)
    next.e = ids.join('.')
    if (place) next.at = `${+place.lat.toFixed(5)},${+place.lng.toFixed(5)}`
    const changed = Object.keys(OVERLAY_DEFAULTS).filter(k => !!overlays[k] !== OVERLAY_DEFAULTS[k])
    if (changed.length) next.layers = changed.join('.')
    setParams(next, { replace: true })
  }, [pins, focused?.id, overlays, place?.lat, place?.lng])

  // ── Picking a spot ──

  const focusedRef = useRef(null)
  focusedRef.current = focused

  const loaded = useRef(false)            // m.loaded() goes false whenever tiles are on the way, so keep our own
  const goTo = useCallback((p, evt = focusedRef.current, { fly = true } = {}) => {
    const lng = ((p.lng + 540) % 360 + 360) % 360 - 180
    const spot = { lat: p.lat, lng, name: p.name ?? null, tz: tzAt(p.lat, lng) }
    setPlace(spot)
    setHotel(null)
    if (!spot.name) placeName(spot.lat, lng).then(name => setPlace(cur => (cur?.lat === spot.lat && cur.lng === lng ? { ...cur, name } : cur)))
    if (evt?.kind === 'eclipse' && evt.payload.kind !== 'lunar') {
      const r = localCircumstances(evt.payload, spot.lat, lng)
      if (r.kind !== 'none') { pause(); setSimTime(new Date(r.max.ms)) }
    }
    if (fly) {
      const m = mapRef.current
      const move = () => m?.flyTo({ center: [lng, spot.lat], zoom: Math.max(p.zoom ?? 9, m.getZoom() > 11 ? 0 : m.getZoom()), duration: 1400 })
      if (loaded.current) move(); else m?.once('load', move)
    }
  }, [])
  const goToRef = useRef(goTo)
  goToRef.current = goTo

  useEffect(() => {
    marker.current?.remove()
    marker.current = null
    if (!map || !place) return
    const el = document.createElement('div')
    el.className = 'spot-pin'
    marker.current = new mapboxgl.Marker({ element: el, anchor: 'bottom' }).setLngLat([place.lng, place.lat]).addTo(map)
  }, [map, place?.lat, place?.lng])

  // ── Map setup ──

  useEffect(() => {
    if (mapRef.current) return
    if (!TOKEN) { setMapError('The map needs a Mapbox token. Set VITE_MAPBOX_TOKEN and rebuild.'); return }
    mapboxgl.accessToken = TOKEN
    let m
    try {
      m = new mapboxgl.Map({ container: holder.current, style: 'mapbox://styles/mapbox/light-v11', center: [20, 25], zoom: isPhone() ? 1.2 : 2.4, attributionControl: false })
    } catch {
      setMapError('This browser can\'t show the map because WebGL is off. Turn on hardware acceleration in the browser settings, then reload.')
      return
    }
    mapRef.current = m
    m.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right')
    m.addControl(new mapboxgl.ScaleControl({ unit: navigator.language === 'en-US' ? 'imperial' : 'metric' }), 'bottom-left')
    m.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-left')
    m.on('error', e => console.warn('[map]', e.error?.message))
    m.on('load', () => { loaded.current = true; initLayers(m); setReady(true) })
    m.on('click', e => {
      const hotelLayers = ['hotel-dots', 'hotel-groups', 'hotel-names', 'stay-towns'].filter(id => m.getLayer(id))
      if (hotelLayers.length && m.queryRenderedFeatures(e.point, { layers: hotelLayers }).length) return   // HotelLayer handles it
      goToRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng }, undefined, { fly: false })
    })
    if (import.meta.env.DEV || params.has('debug')) window.__map = m
    const watch = new ResizeObserver(() => m.resize())      // the phone sheet changes the map's height
    watch.observe(holder.current)
    return () => { watch.disconnect(); m.remove(); mapRef.current = null }
  }, [])

  useEffect(() => { map?.setProjection(projection) }, [map, projection])

  // ── Eclipse path ──

  // Frame the stretch of the path where the hotels are, plus the longest eclipse
  const showWhole = () => loadStays(eclipse).then(stays => {
    const [lng, lat] = eclipse?.greatest ?? [0, 20], all = stays?.total ?? 0
    const middle = (from, value) => {
      let seen = 0, lo = from, hi = from
      for (const t of [...(stays?.towns ?? [])].sort((x, y) => value(x) - value(y))) {
        seen += t.n
        if (seen > all * 0.06 && seen - t.n <= all * 0.06) lo = Math.min(lo, value(t))
        if (seen > all * 0.94 && seen - t.n <= all * 0.94) hi = Math.max(hi, value(t))
      }
      return (lo + hi) / 2
    }
    const center = [middle(lng, t => lng + ((t.lng - lng + 540) % 360 - 180)), middle(lat, t => t.lat)]
    if (isPhone()) { center[0] += 7; center[1] -= 8 }           // keep the towns clear of the sky view
    if (!placeRef.current) mapRef.current?.flyTo({ center, zoom: isPhone() ? 1.7 : 2.7, duration: 1200 })
  })
  useEffect(() => {
    if (!map) return
    const set = (id, data) => map.getSource(id)?.setData(data ?? EMPTY_LINE)
    set('umbra-source', geo?.band ?? EMPTY_POLY)
    set('north-limit-source', geo?.north)
    set('south-limit-source', geo?.south)
    set('center-line-source', geo?.center)
    set('hybrid-annular-source', geo?.annular ?? EMPTY_FC)
    set('hybrid-total-source', geo?.total ?? EMPTY_FC)
    set('shadow-source', EMPTY_POLY)
    set('penumbra-source', EMPTY_POLY)
    const ringEclipse = solar?.type?.[0] === 'A'
    map.setPaintProperty('umbra-fill', 'fill-color', ringEclipse ? '#f2a100' : '#1c2550')
    map.setPaintProperty('umbra-fill', 'fill-opacity', ['interpolate', ['linear'], ['zoom'], 4, ringEclipse ? 0.18 : 0.2, 9, ringEclipse ? 0.12 : 0.1])
    map.setPaintProperty('center-line', 'line-color', ringEclipse ? '#c97a00' : '#f2a100')
    if (solar?.type?.[0] === 'P' && solar.greatest) {
      const km = Math.round(400 + (solar.mag ?? 0.5) * 3400)
      set('penumbra-source', sanitizePolygon(turf.circle(solar.greatest, km, { steps: 80, units: 'kilometers' })))
    }
    greatestMarker.current?.remove()
    greatestMarker.current = null
    if (!eclipse) return
    if (!placeRef.current) showWhole()
  }, [map, geo, eclipse?.cat])
  const placeRef = useRef(null)
  placeRef.current = place

  useEffect(() => {
    if (!map) return
    applyLayerVisibility(map, { showPath: overlays.eclipsePath, showCenter: overlays.eclipseCenter }, eclipse?.type, eclipse?.kind === 'lunar')
    const want = solar && geo && overlays.greatestEclipse
    if (want && !greatestMarker.current) {
      const el = document.createElement('div')
      el.className = 'greatest-pin'
      el.title = 'Longest totality'
      greatestMarker.current = new mapboxgl.Marker({ element: el }).setLngLat(solar.greatest).addTo(map)
    } else if (!want) {
      greatestMarker.current?.remove()
      greatestMarker.current = null
    }
  }, [map, geo, overlays.eclipsePath, overlays.eclipseCenter, overlays.greatestEclipse, eclipse?.cat])

  // Moving shadow
  useEffect(() => {
    if (!map) return
    const outline = solar ? shadowOutline(solar, +simTime) : null
    map.setLayoutProperty('shadow-fill', 'visibility', outline ? 'visible' : 'none')
    if (outline) map.getSource('shadow-source')?.setData(sanitizePolygon(turf.polygon([unwrap(outline)])) ?? EMPTY_POLY)
  }, [map, simTime, solar?.cat])

  // Lunar eclipse visibility zones
  useEffect(() => {
    if (!map) return
    const paint = zones => LUNAR_ZONES.forEach((key, i) => {
      const data = zones && [zones.somePen, zones.somePart, zones.someTot, zones.entireTot, zones.entirePart, zones.entireEcl][i]
      map.getSource(`lunar-${key}-source`)?.setData(data ?? EMPTY_POLY)
      for (const l of ['fill', 'outline']) map.setLayoutProperty(`lunar-${key}-${l}`, 'visibility', data ? 'visible' : 'none')
    })
    paint(null)
    if (eclipse?.kind !== 'lunar') return
    let on = true
    buildLunarZones(eclipse).then(z => on && paint(z)).catch(e => console.warn('[lunar zones]', e))
    return () => { on = false }
  }, [map, eclipse?.cat])

  // Other pinned solar eclipses: outline only, for comparing paths
  useEffect(() => {
    if (!map) return
    const features = pins
      .filter(p => p.kind === 'eclipse' && p.id !== focused?.id && !hiddenIds.has(p.id) && p.payload.kind !== 'lunar')
      .flatMap(p => {
        const g = pathFeatures(p.payload)
        return g ? [[g.center, 'center'], [g.north, 'limit'], [g.south, 'limit']].filter(([f]) => f).map(([f, part]) => ({ ...f, properties: { id: p.id, part } })) : []
      })
    map.getSource('pinned-paths-source')?.setData({ type: 'FeatureCollection', features })
  }, [map, pins, focused?.id, hiddenIds])

  // ── Night, terrain shadow and simple overlays ──

  useEffect(() => {
    if (!map) return
    const now = performance.now()
    if (now - lastNight.current < 100) return
    lastNight.current = now
    try { map.getSource('night-source')?.setData(getNightPolygon(simTime)) } catch { /* skip this frame */ }
  }, [map, simTime])

  const [shade, setShade] = useState(null)        // what the shade map reports while it's on
  const shadeOn = !!overlays.terrainShadow
  const [mid, setMid] = useState(null)            // map center, for the shade map's day when no place is picked
  const here = useMemo(() => (hotel && solar ? { ...hotel, tz: tzAt(hotel.lat, hotel.lng) } : place), [hotel?.id, solar?.cat, place])
  const spot = here ?? (mid && { ...mid, tz: tzAt(mid.lat, mid.lng) })
  useEffect(() => {
    if (!map || !shadeOn) return
    const layer = terrain.current = new ShadeLayer()
    layer.onStatus = setShade
    layer.setDate(simTime)
    map.addLayer(layer, map.getStyle().layers.find(l => l.type === 'symbol')?.id)
    const move = () => layer.moving(), settle = () => layer.settled()
    const stop = () => { layer.stopped(); const c = map.getCenter(); setMid({ lat: c.lat, lng: c.lng }) }
    stop()
    map.on('move', move); map.on('moveend', stop); map.on('idle', settle)
    return () => { map.off('move', move); map.off('moveend', stop); map.off('idle', settle); terrain.current = null; setShade(null); if (map.getLayer('shade')) map.removeLayer('shade') }
  }, [map, shadeOn])
  useEffect(() => { terrain.current?.setDate(simTime) }, [simTime, shadeOn])
  useEffect(() => { terrain.current?.setSpot(here ? [here.lng, here.lat] : null) }, [here?.lat, here?.lng, shadeOn])
  const sunAlt = useMemo(() => (shadeOn && spot ? sunAltitude(+simTime, spot.lat, spot.lng) : 0), [shadeOn, Math.floor(+simTime / 20000), spot?.lat, spot?.lng])

  // Shade only makes sense up close and in daylight, so go there
  const [peek, setPeek] = useState(0)
  const toggleShade = async (on = !shadeOn) => {
    setOverlaysBulk({ terrainShadow: on })
    if (!on) return
    let at = here
    if (!at && mapRef.current.getZoom() < 10) {
      const best = (await loadStays(solar))?.towns.find(t => t.name)
      if (best) { at = { lat: best.lat, lng: best.lng, name: `${best.name}, ${best.country}` }; goTo({ ...at, zoom: 12.5 }) }
      else if (solar?.greatest) { at = { lat: solar.greatest[1], lng: solar.greatest[0] }; goTo({ ...at, zoom: 12.5 }) }
    } else if (at && mapRef.current.getZoom() < (hotel ? 15 : 12)) fly([at.lng, at.lat], hotel ? 15.3 : 13)
    if (at && solar && sunAltitude(+simTime, at.lat, at.lng) < 1) { pause(); setSimTime(new Date(localCircumstances(solar, at.lat, at.lng).max.ms)) }
    if (isPhone()) setTimeout(() => setPeek(n => n + 1), 60)       // make room for the map and time bar
  }

  const activeSats = SATELLITES.filter(s => overlays[s.overlayKey])
  useEffect(() => {
    if (!map) return
    const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
    vis('night-fill', overlays.night)
    vis('equator-line', overlays.equator)
    vis('tropics-line', overlays.tropics)
    vis('timezones-line', overlays.timezones)
    vis('city-lights-raster', overlays.cityLights)
    vis('sqm-raster', overlays.lightPollution)
    for (const s of SATELLITES) for (const l of ['past-line', 'future-line', 'vis-fill', 'vis-line']) vis(`sat-${s.id}-${l}`, overlays[s.overlayKey])
  }, [map, overlays])

  // ── Satellites ──

  useEffect(() => {
    if (!map) return
    let on = true
    const draw = () => {
      if (!on) return
      for (const sat of SATELLITES) {
        const live = overlays[sat.overlayKey]
        const track = live ? getIssGroundTrackPhases(simTime, sat) : { past: [], future: [] }
        map.getSource(`sat-${sat.id}-past-source`)?.setData(track.past.length ? issPathGeoJSON(track.past) : EMPTY_ISS_PATH)
        map.getSource(`sat-${sat.id}-future-source`)?.setData(track.future.length ? issPathGeoJSON(track.future) : EMPTY_ISS_PATH)
        const st = live ? getIssVisibilityStatus(simTime, place?.lat, place?.lng, 10, sat) : null
        let zone = EMPTY_POLY
        if (st?.pos) {
          zone = turf.circle([st.pos.lng, st.pos.lat], Math.max(10, getIssVisibilityRadiusKm(st.pos.altKm, 10)), { steps: 64, units: 'kilometers' })
          zone.properties = { status: st.status }
        }
        map.getSource(`sat-${sat.id}-vis-source`)?.setData(zone)
      }
    }
    draw()
    const hour = Math.floor(+simTime / 3600000)
    if (satHour.current !== `${hour}|${activeSats.length}`) {
      satHour.current = `${hour}|${activeSats.length}`
      activeSats.forEach(s => prepareSatellite(s, +simTime).then(draw))
    }
    return () => { on = false }
  }, [map, simTime, overlays.satIss, overlays.satTiangong, overlays.satHst, place?.lat, place?.lng])
  const satHour = useRef('')

  useEffect(() => {
    if (!map) return
    map.getSource('transit-path-source')?.setData(transitPaths?.lines ?? EMPTY_FC)
    map.getSource('transit-band-source')?.setData(transitPaths?.bands ?? EMPTY_FC)
    if (!transitPaths?.best) return
    const el = Object.assign(document.createElement('div'), { className: 'greatest-pin', title: 'Best spot' })
    const pin = new mapboxgl.Marker({ element: el }).setLngLat([transitPaths.best.lng, transitPaths.best.lat]).addTo(map)
    return () => pin.remove()
  }, [map, transitPaths])

  // ── Meteor showers and planet transits ──

  useEffect(() => {
    if (!map) return
    const set = (id, make) => { let d = EMPTY_FC; try { d = make() ?? EMPTY_FC } catch { /* leave empty */ } map.getSource(id)?.setData(d) }
    set('planetary-transit-source', () => planetTransit && getDayPolygon(new Date(planetTransit.peak)))
    set('meteor-source', () => meteor.shower && meteorGeoJSON(meteor.shower, meteor.peakDate))
    if (meteor.shower) map.flyTo({ center: [0, Math.max(-60, Math.min(60, meteor.shower.dec))], zoom: 1.5, duration: 1200 })
  }, [map, focused?.id])

  // With `also`, frame both points clear of whatever panel is open
  const fly = (at, zoom = 3, also) => (also
    ? mapRef.current?.fitBounds(new mapboxgl.LngLatBounds(at, at).extend(also), { padding: isPhone() ? { top: 80, bottom: 120, left: 40, right: 40 } : { top: 80, bottom: 120, left: 80, right: 470 }, maxZoom: zoom, duration: 1200 })
    : mapRef.current?.flyTo({ center: at, zoom, duration: 1200 }))
  const nearest = useMemo(() => (solar && place ? nearestCentral(solar, place.lat, place.lng) : null), [solar?.cat, place?.lat, place?.lng])

  return (
    <div className="app">
      <div ref={holder} className="map" />
      <main className="map-overlays">
        {overlays.subSolar && <SunIndicator map={map} onFlyTo={fly} />}
        {overlays.subLunar && <MoonIndicator map={map} onFlyTo={fly} />}
        {activeSats.map(s => <IssIndicator key={s.id} sat={s} map={map} onFlyTo={c => fly(c, 4)} lat={place?.lat} lng={place?.lng} />)}
        <RainViewerLayers map={map} mapLoaded={ready} radarVisible={!!overlays.weatherRadar} onStatus={setWeatherStatus} />
        <div className="legends">
          <AuroraLayer map={map} mapLoaded={ready} visible={!!overlays.aurora} />
          {overlays.lightPollution && <BortleLegend />}
          <WeatherLegend overlays={overlays} weatherStatus={weatherStatus} />
        </div>
        <HotelLayer map={map} eclipse={solar} visible={overlays.hotels && !exploring} selected={hotel} onSelect={setHotel} onTown={p => goTo(p)} filters={filters} onFilters={setFilters} near={place} sunny={sunny} />
        <TimeDock event={focused} place={here} eclipse={solar} day={shadeOn ? spot : null} />
        <div className="map-actions">
          <button className="map-btn" aria-pressed={!!overlays.terrainShadow} onClick={() => toggleShade()}>
            <svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d="M2 16 8 6l3.500 5.500L13.500 9 18 16zM15 5.500h.01" /><circle cx="15" cy="4.500" r="1.800" /></svg>Shade map
          </button>
          <ExploreButton open={!!exploring} onClick={() => setExploring(t => (t ? null : 'satellites'))} />
        </div>
        {shade && <ShadeKey {...shade} sunAlt={sunAlt} time={simTime} name={(hotel ? hotel.name : here?.name?.split(',')[0]) ?? 'This spot'} tz={spot?.tz ?? 'UTC'} onZoom={zoom => (here ? fly([here.lng, here.lat], zoom) : mapRef.current?.easeTo({ zoom }))} onClose={() => toggleShade(false)} />}
        <Explore
          tab={exploring} onTab={setExploring}
          place={place} catalog={catalog} lunarCatalog={lunarCatalog}
          onTransitPaths={setTransitPaths} onFly={fly}
          onPlace={p => goTo(p)}
        />
        <Viewer place={here} eclipse={eclipse} state={viewer} onState={setViewer} tab={viewerTab} onTab={setViewerTab} dock={<TimeDock event={focused} place={here} eclipse={solar} />} />
        {mapError && <div className="map-error" role="alert">{mapError}</div>}
      </main>
      <Panel
        event={focused} eclipse={eclipse} solar={solar} place={place} nearest={nearest} peek={peek}
        catalog={catalog} lunarCatalog={lunarCatalog}
        filters={filters} onFilters={setFilters} onList={setSunny}
        hotel={hotel} onHotel={h => {
          setHotel(h)
          if (h && !place && solar) { pause(); setSimTime(new Date(localCircumstances(solar, h.lat, h.lng).max.ms)) }
          if (h) fly([h.lng, h.lat], Math.max(14, mapRef.current?.getZoom() ?? 14))
        }}
        onPlace={(p, opts) => goTo(p, undefined, opts)}
        onShade={ms => { pause(); setSimTime(new Date(ms)); toggleShade(true) }}
        onExplore={what => {
          if (what === 'sky' || what === 'system') { setViewerTab(what); setViewer('full') }
          else if (what === 'shade') toggleShade(true)
          else setExploring(what)
        }} onClear={() => { setPlace(null); setHotel(null); placeRef.current = null; showWhole() }}
      />
    </div>
  )
}

/** The next eclipse worth traveling for: total or hybrid, else ring-shaped. */
function nextEclipse(catalog) {
  const today = new Date().toISOString().slice(0, 10)
  const upcoming = catalog.filter(e => !e.date.startsWith('-') && e.date >= today)
  return toEvent('eclipse', upcoming.find(e => FEATURED.some(f => f.cat === e.cat && f.kind === 'total')) ?? upcoming.find(e => 'TH'.includes(e.type[0])) ?? upcoming[0])
}

export default function EclipsePage() {
  return <EventPinsProvider><Planner /></EventPinsProvider>
}
