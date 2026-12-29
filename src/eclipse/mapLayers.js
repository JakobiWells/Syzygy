// Everything drawn on the map that isn't an HTML marker: sources, layers and
// their styling. EclipsePage feeds these with data.
import { SATELLITES } from './issEngine'

// ─── Static overlay GeoJSON ────────────────────────────────────────────────

const lng360 = Array.from({ length: 361 }, (_, i) => -180 + i)

const EQUATOR_DATA = {
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: lng360.map(lng => [lng, 0]) },
}

const TROPIC_LAT = 23.436
const TROPICS_DATA = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'LineString', coordinates: lng360.map(lng => [lng,  TROPIC_LAT]) } },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: lng360.map(lng => [lng, -TROPIC_LAT]) } },
  ],
}

// Solar time-zone meridians every 15°
const TIMEZONE_DATA = {
  type: 'FeatureCollection',
  features: Array.from({ length: 25 }, (_, i) => {
    const lng = -180 + i * 15
    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: Array.from({ length: 19 }, (_, j) => [lng, -90 + j * 10]) },
    }
  }),
}

// ─── Map layer management ──────────────────────────────────────────────────

// Polar cap GeoJSON — rings of lat/lng sampled densely so the globe chord-rendering
// stays on the surface. 700 km covers the worst rendering artifacts above ~83° N/S.
function polarCapGeoJSON(poleLat, radiusKm) {
  const steps = 120
  const R = 6371
  const angRad = radiusKm / R
  const coords = Array.from({ length: steps + 1 }, (_, i) => {
    const θ = (i / steps) * 2 * Math.PI
    const lat = Math.asin(
      Math.sin(poleLat * Math.PI / 180) * Math.cos(angRad) +
      Math.cos(poleLat * Math.PI / 180) * Math.sin(angRad) * Math.cos(θ)
    ) * 180 / Math.PI
    const lng = (poleLat > 0 ? 0 : 180) + Math.atan2(
      Math.sin(θ) * Math.sin(angRad) * Math.cos(poleLat * Math.PI / 180),
      Math.cos(angRad) - Math.sin(poleLat * Math.PI / 180) * Math.sin(lat * Math.PI / 180)
    ) * 180 / Math.PI
    return [lng, lat]
  })
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [coords] } }
}

const NORTH_POLE_CAP = polarCapGeoJSON(90,  700)
const SOUTH_POLE_CAP = polarCapGeoJSON(-90, 900)

export const EMPTY_POLY   = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[]] } }
export const EMPTY_LINE   = { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } }
export const EMPTY_FC     = { type: 'FeatureCollection', features: [] }
export const EMPTY_ISS_PATH = { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: [] } }

export function initLayers(map) {
  // Fills go under place names so cities stay readable
  const labels = map.getStyle().layers.find(l => l.type === 'symbol')?.id

  // Polar caps — solid fills that sit beneath the night layer to mask globe rendering
  // artifacts (chord interpolation causes geometry to dip below the surface near poles).
  map.addSource('north-pole-source', { type: 'geojson', data: NORTH_POLE_CAP })
  map.addLayer({ id: 'north-pole-cap', type: 'fill', source: 'north-pole-source',
    paint: { 'fill-color': '#cfd6de', 'fill-opacity': 1 } })

  map.addSource('south-pole-source', { type: 'geojson', data: SOUTH_POLE_CAP })
  map.addLayer({ id: 'south-pole-cap', type: 'fill', source: 'south-pole-source',
    paint: { 'fill-color': '#f6f6f4', 'fill-opacity': 1 } })

  map.addSource('night-source', { type: 'geojson', data: EMPTY_POLY })
  map.addLayer({ id: 'night-fill', type: 'fill', source: 'night-source',
    paint: { 'fill-color': '#1c2550', 'fill-opacity': 0.13 } }, labels)

  // NASA Black Marble VIIRS DNB annual composite — city lights (max zoom 8, NASA data limit)
  map.addSource('city-lights-source', {
    type: 'raster',
    tiles: ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'],
    tileSize: 256,
    maxzoom: 8,
    attribution: 'NASA Black Marble / GIBS',
  })
  map.addLayer({
    id: 'city-lights-raster',
    type: 'raster',
    source: 'city-lights-source',
    paint: { 'raster-opacity': 0.75, 'raster-fade-duration': 400 },
    layout: { visibility: 'none' },
  })

  // Light pollution gradient — same NASA Black Marble source, luminance remapped via
  // raster-color to the app's dark→cool-gray→warm-amber palette.
  // raster-color-mix computes luminance in 0-1 range (shader normalises RGB channels to 0-1),
  // so raster-color-range must be [0, 1] and stops must match.
  map.addLayer({
    id: 'sqm-raster',
    type: 'raster',
    source: 'city-lights-source',
    paint: {
      'raster-color-mix':   [0.2126, 0.7152, 0.0722, 0],  // standard luminance weights
      'raster-color-range': [0, 1],
      'raster-color': [
        'interpolate', ['linear'], ['raster-value'],
        0,     'rgba(4,8,18,0.88)',          // class 1 — pristine dark sky (dark navy)
        0.015, 'rgba(8,18,42,0.85)',         // class 2
        0.05,  'rgba(18,36,56,0.81)',        // class 3
        0.11,  'rgba(28,50,52,0.77)',        // class 4 — teal-gray transition
        0.22,  'rgba(50,60,38,0.74)',        // class 5 — olive neutral
        0.35,  'rgba(90,72,34,0.76)',        // class 6 — warm gray
        0.55,  'rgba(142,108,46,0.82)',      // class 7 — amber
        0.78,  'rgba(192,155,82,0.90)',      // class 8
        1.0,   'rgba(232,208,148,0.96)',     // class 9 — city core (bright cream)
      ],
      'raster-fade-duration': 400,
    },
    layout: { visibility: 'none' },
  })

  map.addSource('equator-source', { type: 'geojson', data: EQUATOR_DATA })
  map.addLayer({ id: 'equator-line', type: 'line', source: 'equator-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#22c55e', 'line-width': 1.25, 'line-opacity': 0.55 } })

  map.addSource('tropics-source', { type: 'geojson', data: TROPICS_DATA })
  map.addLayer({ id: 'tropics-line', type: 'line', source: 'tropics-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#f0a500', 'line-width': 1, 'line-opacity': 0.5, 'line-dasharray': [4, 4] } })

  map.addSource('timezones-source', { type: 'geojson', data: TIMEZONE_DATA })
  map.addLayer({ id: 'timezones-line', type: 'line', source: 'timezones-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#888', 'line-width': 0.75, 'line-opacity': 0.35, 'line-dasharray': [2, 5] } })

  // Per-satellite ground track (past/future) + visibility ring, one set each
  for (const s of SATELLITES) {
    map.addSource(`sat-${s.id}-past-source`, { type: 'geojson', data: EMPTY_ISS_PATH })
    map.addLayer({ id: `sat-${s.id}-past-line`, type: 'line', source: `sat-${s.id}-past-source`,
      layout: { visibility: 'none' },
      paint: { 'line-color': s.darkColor, 'line-width': 2.25, 'line-opacity': 0.82 } })

    map.addSource(`sat-${s.id}-future-source`, { type: 'geojson', data: EMPTY_ISS_PATH })
    map.addLayer({ id: `sat-${s.id}-future-line`, type: 'line', source: `sat-${s.id}-future-source`,
      layout: { visibility: 'none' },
      paint: { 'line-color': s.color, 'line-width': 2, 'line-opacity': 0.72, 'line-dasharray': [2, 3] } })

    map.addSource(`sat-${s.id}-vis-source`, { type: 'geojson', data: EMPTY_POLY })
    map.addLayer({ id: `sat-${s.id}-vis-fill`, type: 'fill', source: `sat-${s.id}-vis-source`,
      layout: { visibility: 'none' },
      paint: {
        'fill-color': [
          'match', ['get', 'status'],
          'visible', '#22c55e',
          'daylight', '#f59e0b',
          'not-sunlit', '#64748b',
          'stale-tle', '#7c3aed',
          'out-of-range', s.color,
          s.color,
        ],
        'fill-opacity': [
          'match', ['get', 'status'],
          'not-sunlit', 0.07,
          'visible', 0.16,
          0.1,
        ],
      } })
    map.addLayer({ id: `sat-${s.id}-vis-line`, type: 'line', source: `sat-${s.id}-vis-source`,
      layout: { visibility: 'none' },
      paint: {
        'line-color': [
          'match', ['get', 'status'],
          'visible', '#16a34a',
          'daylight', '#d97706',
          'not-sunlit', '#64748b',
          'stale-tle', '#7c3aed',
          'out-of-range', s.color,
          s.color,
        ],
        'line-width': 1.5,
        'line-opacity': 0.65,
        'line-dasharray': [3, 3],
      } })
  }

  // Satellite transit ground paths — solar transits red, lunar blue
  // (same convention as transit-finder)
  const transitColor = ['match', ['get', 'transitType'], 'lunar', '#2563eb', '#dc2626']
  map.addSource('transit-band-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'transit-band-fill', type: 'fill', source: 'transit-band-source',
    paint: { 'fill-color': transitColor, 'fill-opacity': 0.15 } })
  map.addLayer({ id: 'transit-band-outline', type: 'line', source: 'transit-band-source',
    paint: { 'line-color': transitColor, 'line-width': 1, 'line-opacity': 0.55, 'line-dasharray': [3, 2] } })
  map.addSource('transit-path-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'transit-path-line', type: 'line', source: 'transit-path-source',
    paint: { 'line-color': transitColor, 'line-width': 2, 'line-opacity': 0.9 } })

  // Planetary transit daytime visibility zone
  map.addSource('planetary-transit-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'planetary-transit-fill', type: 'fill', source: 'planetary-transit-source',
    paint: { 'fill-color': '#fbbf24', 'fill-opacity': 0.13 } })
  map.addLayer({ id: 'planetary-transit-outline', type: 'line', source: 'planetary-transit-source',
    paint: { 'line-color': '#fbbf24', 'line-width': 1.5, 'line-opacity': 0.5, 'line-dasharray': [4, 3] } })

  // Pinned (non-focused) eclipse footprints: dashed center line + solid
  // shadow-corridor outline, in grey so the focused eclipse stands apart
  map.addSource('pinned-paths-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'pinned-limits-line', type: 'line', source: 'pinned-paths-source',
    filter: ['==', ['get', 'part'], 'limit'],
    paint: { 'line-color': '#8a8a85', 'line-width': 1.25, 'line-opacity': 0.75 } })
  map.addLayer({ id: 'pinned-paths-line', type: 'line', source: 'pinned-paths-source',
    filter: ['==', ['get', 'part'], 'center'],
    paint: { 'line-color': '#8a8a85', 'line-width': 1.5, 'line-opacity': 0.65, 'line-dasharray': [2, 2] } })

  // Meteor shower visibility zones (rendered largest→smallest so inner zones override outer)
  map.addSource('meteor-source', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  map.addLayer({ id: 'meteor-fill', type: 'fill', source: 'meteor-source',
    paint: {
      'fill-color': ['match', ['get', 'zone'],
        'best', '#7c3aed',
        'good', '#a855f7',
        '#d8b4fe',
      ],
      'fill-opacity': ['match', ['get', 'zone'],
        'best', 0.45,
        'good', 0.28,
        0.12,
      ],
    },
  })

  // Lunar eclipse visibility zones (6 layers, painted outside-in)
  const LUNAR_ZONE_STYLES = [
    { key: 'pen',     fill: '#94a3b8', line: '#64748b', fo: 0.03, lo: 0.10 },
    { key: 'part',    fill: '#818cf8', line: '#6366f1', fo: 0.05, lo: 0.13 },
    { key: 'tot',     fill: '#c084fc', line: '#a855f7', fo: 0.07, lo: 0.16 },
    { key: 'enttot',  fill: '#e879f9', line: '#d946ef', fo: 0.09, lo: 0.19 },
    { key: 'entpart', fill: '#f43f5e', line: '#e11d48', fo: 0.12, lo: 0.22 },
    { key: 'entecl',  fill: '#dc2626', line: '#991b1b', fo: 0.16, lo: 0.28 },
  ]
  for (const { key, fill, line, fo, lo } of LUNAR_ZONE_STYLES) {
    map.addSource(`lunar-${key}-source`, { type: 'geojson', data: EMPTY_POLY })
    map.addLayer({ id: `lunar-${key}-fill`, type: 'fill', source: `lunar-${key}-source`,
      layout: { visibility: 'none' },
      paint: { 'fill-color': fill, 'fill-opacity': fo } })
    map.addLayer({ id: `lunar-${key}-outline`, type: 'line', source: `lunar-${key}-source`,
      layout: { visibility: 'none' },
      paint: { 'line-color': line, 'line-width': 1, 'line-opacity': lo } })
  }

  map.addSource('umbra-source',          { type: 'geojson', data: EMPTY_POLY })
  map.addSource('north-limit-source',    { type: 'geojson', data: EMPTY_LINE })
  map.addSource('south-limit-source',    { type: 'geojson', data: EMPTY_LINE })
  map.addSource('center-line-source',    { type: 'geojson', data: EMPTY_LINE })
  map.addSource('shadow-source',         { type: 'geojson', data: EMPTY_POLY })
  map.addSource('hybrid-annular-source', { type: 'geojson', data: EMPTY_FC })
  map.addSource('hybrid-total-source',   { type: 'geojson', data: EMPTY_LINE })
  map.addSource('penumbra-source',       { type: 'geojson', data: EMPTY_POLY })

  // Penumbra — beneath everything else (partial eclipse shadow region)
  map.addLayer({ id: 'penumbra-fill', type: 'fill', source: 'penumbra-source',
    layout: { visibility: 'none' },
    paint: { 'fill-color': '#f0a500', 'fill-opacity': 0.05 } })

  map.addLayer({ id: 'penumbra-outline', type: 'line', source: 'penumbra-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#d97706', 'line-width': 1.5, 'line-opacity': 0.45, 'line-dasharray': [3, 4] } })

  map.addLayer({ id: 'umbra-fill', type: 'fill', source: 'umbra-source',
    paint: { 'fill-color': '#1c2550', 'fill-opacity': 0.2 } }, labels)

  map.addLayer({ id: 'north-limit', type: 'line', source: 'north-limit-source',
    paint: { 'line-color': '#1c2550', 'line-width': 1.25, 'line-opacity': 0.7 } })

  map.addLayer({ id: 'south-limit', type: 'line', source: 'south-limit-source',
    paint: { 'line-color': '#1c2550', 'line-width': 1.25, 'line-opacity': 0.7 } })

  // Hybrid eclipse: annular ends (amber) and total middle (dark, dashed)
  map.addLayer({ id: 'hybrid-annular', type: 'line', source: 'hybrid-annular-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#d97706', 'line-width': 2.5, 'line-opacity': 0.9 } })

  map.addLayer({ id: 'hybrid-total', type: 'line', source: 'hybrid-total-source',
    layout: { visibility: 'none' },
    paint: { 'line-color': '#1a1a1a', 'line-width': 2, 'line-dasharray': [5, 4], 'line-opacity': 0.8 } })

  map.addLayer({ id: 'center-line', type: 'line', source: 'center-line-source',
    paint: { 'line-color': '#f2a100', 'line-width': 2.5 } })

  map.addLayer({ id: 'shadow-fill', type: 'fill', source: 'shadow-source',
    layout: { visibility: 'none' },
    // Fades out up close, where it would only black out the map
    paint: { 'fill-color': '#0b1030', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.72, 5, 0.4, 7.5, 0] } }, labels)

}

export function applyLayerVisibility(map, { showPath, showCenter }, eclipseType, isLunar = false) {
  const vis = v => v ? 'visible' : 'none'
  const isHybrid  = eclipseType?.[0] === 'H'
  const isPartial = !isLunar && eclipseType?.[0] === 'P'

  ;['umbra-fill','north-limit','south-limit'].forEach(id => {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis(!isLunar && showPath && !isPartial))
  })

  if (map.getLayer('center-line'))
    map.setLayoutProperty('center-line', 'visibility', vis(!isLunar && showCenter && !isHybrid && !isPartial))

  if (map.getLayer('hybrid-annular'))
    map.setLayoutProperty('hybrid-annular', 'visibility', vis(!isLunar && showCenter && isHybrid))
  if (map.getLayer('hybrid-total'))
    map.setLayoutProperty('hybrid-total', 'visibility', vis(!isLunar && showCenter && isHybrid))

  if (map.getLayer('penumbra-fill'))
    map.setLayoutProperty('penumbra-fill', 'visibility', vis(isPartial))
  if (map.getLayer('penumbra-outline'))
    map.setLayoutProperty('penumbra-outline', 'visibility', vis(isPartial))
}

