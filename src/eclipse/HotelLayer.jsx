import { useEffect, useRef, useState } from 'react'
import { distanceKm } from './localEclipse'
import { hotelsInBounds, duration, useStays } from './placeData'
import { matches, countIn, activeCount, NO_FILTERS } from './hotelFilters'

const SRC = 'hotels'
const MIN_ZOOM = 8          // single hotels from here in, towns with counts before that
const EMPTY = { type: 'FeatureCollection', features: [] }

/** Towns far enough apart to label at this zoom. Each counts hotels in the smaller towns around it, but not ones a flight away. */
function groupTowns(towns, zoom, all) {
  const px = 512 * 2 ** zoom / 360, out = []
  for (const t of towns) {                       // best bases first
    const y = Math.log(Math.tan(Math.PI / 4 + t.lat * Math.PI / 360)) * 180 / Math.PI
    const near = out.find(g => Math.abs(g.lng - t.lng) * px < 108 && Math.abs(g.y - y) * px < 25)
    if (near) { if (distanceKm([near.lng, near.lat], [t.lng, t.lat]) < 300) near.n += t.n }
    else if (t.name) out.push({ ...t, y })
  }
  return zoom < 4 && !all ? out.filter(g => g.n >= 15) : out
}

/** A stretchable pill with a bed on it, drawn once so no image file is needed. */
function pillImage() {
  const c = Object.assign(document.createElement('canvas'), { width: 88, height: 52 }), g = c.getContext('2d')
  g.scale(2, 2)
  g.beginPath(); g.roundRect(1, 1, 42, 24, 12); g.fillStyle = '#1c2550'; g.fill()
  g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke()
  g.strokeStyle = '#ffc24a'; g.lineWidth = 1.7; g.lineCap = g.lineJoin = 'round'
  g.stroke(new Path2D('M10 8v10M10 15.500h12V18M22 15.500V13a2 2 0 0 0-2-2h-5v4.500'))
  g.beginPath(); g.arc(12.6, 12.2, 1.3, 0, 7); g.fillStyle = '#ffc24a'; g.fill()
  return g.getImageData(0, 0, 88, 52)
}

/**
 * Places to stay. Zoomed out, the towns with the most hotels in the path; up
 * close, every hotel: filled dots see totality, hollow ones are outside the path.
 */
export default function HotelLayer({ map, eclipse, visible, selected, onSelect, onTown, filters, onFilters, near, sunny }) {
  const stays = useStays(eclipse)
  const town = useRef(onTown)
  town.current = onTown
  const byId = useRef(new Map())
  const pick = useRef(onSelect)
  pick.current = onSelect
  const [far, setFar] = useState(true)
  const [list, setList] = useState([])           // everything in view, before filters

  useEffect(() => {
    if (!map || map.getSource(SRC)) return
    map.addSource(SRC, {
      type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 46, clusterMaxZoom: 13,
      clusterProperties: { inside: ['+', ['case', ['>', ['get', 's'], 0], 1, 0]] },
    })
    map.addLayer({
      id: 'hotel-groups', type: 'circle', source: SRC, filter: ['has', 'point_count'], minzoom: MIN_ZOOM,
      paint: {
        'circle-color': ['case', ['>', ['get', 'inside'], 0], '#1c2550', '#ffffff'],
        'circle-stroke-color': ['case', ['>', ['get', 'inside'], 0], '#ffffff', '#8a90a0'],
        'circle-stroke-width': 1.5, 'circle-radius': ['step', ['get', 'point_count'], 12, 25, 16, 150, 21],
      },
    })
    map.addLayer({
      id: 'hotel-counts', type: 'symbol', source: SRC, filter: ['has', 'point_count'], minzoom: MIN_ZOOM,
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 12, 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-allow-overlap': true },
      paint: { 'text-color': ['case', ['>', ['get', 'inside'], 0], '#ffffff', '#5a6072'] },
    })
    map.addLayer({
      id: 'hotel-dots', type: 'circle', source: SRC, filter: ['!', ['has', 'point_count']], minzoom: MIN_ZOOM,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 8],
        'circle-color': ['case', ['>', ['get', 's'], 0], '#1c2550', '#ffffff'],
        'circle-stroke-color': ['case', ['>', ['get', 's'], 0], '#ffffff', '#8a90a0'], 'circle-stroke-width': 2,
      },
    })
    map.addLayer({
      id: 'hotel-names', type: 'symbol', source: SRC, filter: ['!', ['has', 'point_count']], minzoom: 13,
      layout: {
        'text-field': ['format', ['get', 'n'], { 'font-scale': 1 }, '\n', {}, ['get', 'l'], { 'font-scale': 0.92 }],
        'text-size': 12, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-max-width': 11, 'text-optional': true,
      },
      paint: { 'text-color': '#14171f', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    })
    // The chosen hotel has its own dot and name, so a cluster can't swallow it
    map.addSource('hotel-chosen', { type: 'geojson', data: EMPTY })
    map.addLayer({ id: 'hotel-chosen', type: 'circle', source: 'hotel-chosen', paint: { 'circle-radius': 9, 'circle-color': '#f2a100', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } })
    map.addLayer({
      id: 'hotel-chosen-name', type: 'symbol', source: 'hotel-chosen',
      layout: { 'text-field': ['get', 'n'], 'text-size': 14, 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-anchor': 'bottom', 'text-offset': [0, -1], 'text-max-width': 14, 'text-allow-overlap': true },
      paint: { 'text-color': '#14171f', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
    })
    map.addImage('stay-pill', pillImage(), { pixelRatio: 2, stretchX: [[56, 64]], stretchY: [[24, 28]], content: [50, 8, 72, 44] })
    map.addSource('stays', { type: 'geojson', data: EMPTY })
    map.addLayer({
      id: 'stay-towns', type: 'symbol', source: 'stays', maxzoom: MIN_ZOOM,
      layout: {
        'icon-image': 'stay-pill', 'icon-text-fit': 'both', 'icon-allow-overlap': true, 'text-allow-overlap': true,
        'text-field': ['format', ['get', 'name'], {}, '  ', {}, ['get', 'count'], { 'text-color': '#ffd98a' }],
        'text-size': 13, 'text-anchor': 'bottom', 'text-offset': [0, -0.75], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-max-width': 30, 'symbol-sort-key': ['-', 0, ['get', 'n']],
      },
      paint: { 'text-color': '#ffffff' },
    })
    map.on('click', 'stay-towns', e => { const p = e.features[0].properties, [lng, lat] = e.features[0].geometry.coordinates; town.current({ lat, lng, name: `${p.name}, ${p.country}`, zoom: 10 }) })

    const onDot = e => { const h = byId.current.get(e.features[0].properties.id); if (h) pick.current(h) }
    const onGroup = e => {
      const f = e.features[0]
      map.getSource(SRC).getClusterExpansionZoom(f.properties.cluster_id, (err, zoom) => { if (!err) map.easeTo({ center: f.geometry.coordinates, zoom: zoom + 0.3 }) })
    }
    for (const id of ['hotel-dots', 'hotel-names']) map.on('click', id, onDot)
    map.on('click', 'hotel-groups', onGroup)
    for (const id of ['hotel-dots', 'hotel-groups', 'hotel-names', 'stay-towns']) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = '' })
    }
  }, [map])

  useEffect(() => {
    if (!map) return
    let on = true, run = 0
    const load = async () => {
      const mine = ++run
      const zoomedOut = map.getZoom() < MIN_ZOOM
      setFar(zoomedOut)
      if (!visible || !eclipse) { setList([]); return }
      if (zoomedOut) return
      const b = map.getBounds()
      const list = await hotelsInBounds(eclipse, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
      if (!on || mine !== run) return
      setList(list)
    }
    load()
    map.on('moveend', load)
    return () => { on = false; map.off('moveend', load) }
  }, [map, eclipse?.cat, visible])

  useEffect(() => {
    if (!map) return
    const shown = (activeCount(filters) ? list.filter(h => matches({ ...h, km: near ? distanceKm([near.lng, near.lat], [h.lng, h.lat]) : null }, filters, sunny)) : list)
    byId.current = new Map(shown.map(h => [h.id, h]))
    map.getSource(SRC)?.setData({
      type: 'FeatureCollection',
      features: shown.map(h => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [h.lng, h.lat] }, properties: { id: h.id, n: h.name, s: h.edge ? 0 : h.seconds, l: h.edge ? 'On the edge of the path' : h.seconds ? duration(h.seconds) : 'Outside the path' } })),
    })
  }, [map, list, filters, sunny, near?.lat, near?.lng])

  useEffect(() => {
    if (!map) return
    let last = null
    const towns = stays?.towns.map(t => ({ ...t, n: countIn(t, filters) })).filter(t => t.n)
    const draw = () => {
      const step = Math.round(map.getZoom() * 2) / 2
      if (step === last) return
      last = step
      map.getSource('stays')?.setData(!visible || !stays ? EMPTY : {
        type: 'FeatureCollection',
        features: groupTowns(towns, step, activeCount(filters) > 0).map(t => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [t.lng, t.lat] }, properties: { name: t.name, country: t.country, n: t.n, count: t.n.toLocaleString() } })),
      })
    }
    draw()
    map.on('zoom', draw)
    return () => map.off('zoom', draw)
  }, [map, stays, visible, filters])

  useEffect(() => {
    map?.getSource('hotel-chosen')?.setData(selected ? { type: 'Feature', geometry: { type: 'Point', coordinates: [selected.lng, selected.lat] }, properties: { n: selected.name } } : EMPTY)
    if (map?.getLayer('hotel-names')) map.setFilter('hotel-names', ['all', ['!', ['has', 'point_count']], ['!=', ['get', 'id'], selected?.id ?? '']])
  }, [map, selected?.id])

  if (!visible || !eclipse || (far && !stays)) return null
  const on = activeCount(filters)
  return (
    <div className="hotel-key">
      {far
        ? <span><i className="dot dot-in" />{matchMedia('(max-width: 760px)').matches ? 'Places to stay. Tap one.' : 'Places to stay in the path. Click a town.'}</span>
        : <><span><i className="dot dot-in" />Hotel in the path</span>{!on && <span><i className="dot dot-out" />Outside it</span>}</>}
      {on > 0 && <button className="link" onClick={() => onFilters(NO_FILTERS)}>Clear {on === 1 ? '1 filter' : `${on} filters`}</button>}
    </div>
  )
}
