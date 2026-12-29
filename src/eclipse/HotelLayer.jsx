import { useEffect, useRef, useState } from 'react'
import { hotelsInBounds, duration } from './placeData'

const SRC = 'hotels'
const MIN_ZOOM = 8.5
const EMPTY = { type: 'FeatureCollection', features: [] }

/** All hotels in view: filled dots see totality, hollow ones are outside the path. */
export default function HotelLayer({ map, eclipse, visible, selected, onSelect }) {
  const byId = useRef(new Map())
  const pick = useRef(onSelect)
  pick.current = onSelect
  const [far, setFar] = useState(true)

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
    map.addLayer({
      id: 'hotel-chosen', type: 'circle', source: SRC, filter: ['==', ['get', 'id'], ''],
      paint: { 'circle-radius': 13, 'circle-color': 'transparent', 'circle-stroke-color': '#f2a100', 'circle-stroke-width': 3 },
    })

    const onDot = e => { const h = byId.current.get(e.features[0].properties.id); if (h) pick.current(h) }
    const onGroup = e => {
      const f = e.features[0]
      map.getSource(SRC).getClusterExpansionZoom(f.properties.cluster_id, (err, zoom) => { if (!err) map.easeTo({ center: f.geometry.coordinates, zoom: zoom + 0.3 }) })
    }
    for (const id of ['hotel-dots', 'hotel-names']) map.on('click', id, onDot)
    map.on('click', 'hotel-groups', onGroup)
    for (const id of ['hotel-dots', 'hotel-groups', 'hotel-names']) {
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
      if (!visible || !eclipse) { map.getSource(SRC)?.setData(EMPTY); return }
      if (zoomedOut) return
      const b = map.getBounds()
      const list = await hotelsInBounds(eclipse, [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
      if (!on || mine !== run) return
      byId.current = new Map(list.map(h => [h.id, h]))
      map.getSource(SRC)?.setData({
        type: 'FeatureCollection',
        features: list.map(h => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [h.lng, h.lat] }, properties: { id: h.id, n: h.name, s: h.edge ? 0 : h.seconds, l: h.edge ? 'On the edge of the path' : h.seconds ? duration(h.seconds) : 'Outside the path' } })),
      })
    }
    load()
    map.on('moveend', load)
    return () => { on = false; map.off('moveend', load) }
  }, [map, eclipse?.cat, visible])

  useEffect(() => { map?.getLayer('hotel-chosen') && map.setFilter('hotel-chosen', ['==', ['get', 'id'], selected?.id ?? '']) }, [map, selected?.id])

  if (!visible || !eclipse || far) return null
  return (
    <div className="hotel-key">
      <span><i className="dot dot-in" />Hotel in the path</span>
      <span><i className="dot dot-out" />Outside it</span>
    </div>
  )
}
