// Summarizes the bundled hotels for each upcoming eclipse into
// public/hotels/stays-<cat>.json: how many places to stay see the full show, the
// towns they cluster in (drawn on the zoomed-out map) and a short list of
// well-known ones, picked by hand in popularHotels.json. Open data has no guest
// ratings, so the site never claims any.
//
// Run after buildHotels.py, buildHotelDetails.py, buildClouds.py and buildCities.mjs.
import fs from 'node:fs'
import { centralView, distanceKm } from '../src/eclipse/localEclipse.js'
import { FEATURED } from '../src/eclipse/featured.js'
import { TYPES } from '../src/eclipse/hotelFilters.js'

const file = p => new URL(`../public/${p}`, import.meta.url)
const read = p => JSON.parse(fs.readFileSync(file(p)))
const catalog = read('eclipseCatalog.json')
const picks = JSON.parse(fs.readFileSync(new URL('popularHotels.json', import.meta.url)))
const cells = read('hotels/index.json')
// The town name in the data, and the name travelers know
const ALIAS = { Midoun: 'Djerba', 'San Pedro de Alcántara': 'Marbella' }
// How many hotels share each mix of type, stars, amenities and eclipse length (in
// tens of seconds), so filters can recount every town without loading its hotels
const flat = facets => [...facets].flatMap(([k, n]) => [...k.split(',').map(Number), n])
const PROBES = [0, 0.25, 0.5, 0.75, 1].flatMap(a => [0, 0.25, 0.5, 0.75, 1].map(b => [a, b]))

for (const { cat } of FEATURED.filter(f => f.hotels)) {
  const entry = catalog.find(e => e.cat === cat)
  const cities = read(`cities/${cat}.json`).map(([name, country, lng, lat, pop, seconds, , clear]) => ({ name, country, lng, lat, pop, seconds, clear, n: 0, facets: new Map() }))
  const byCell = Map.groupBy(cities, c => `${Math.floor(c.lat)}_${Math.floor(c.lng)}`)
  const spare = new Map(), found = new Map()
  let total = 0

  for (const cell of cells) {
    const [la, ln] = cell.split('_').map(Number)
    if (!PROBES.some(([a, b]) => centralView(entry, la + a, ln + b).seconds)) continue      // nowhere near the path
    const near = []
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near.push(...(byCell.get(`${la + a}_${ln + b}`) ?? []))
    read(`hotels/${cell}.json`).forEach(([name, lng, lat, type, web, phone, stars = 0, flags = 0], i) => {
      const facet = [TYPES.indexOf(type), stars, flags, 0]
      const v = centralView(entry, lat, lng)
      if (!v.seconds || v.edge) return
      total++
      facet[3] = Math.floor(v.seconds / 10)
      // Towns pull by size as well as distance, so names are ones people know
      let town = null, best = Infinity
      for (const c of near) {
        const km = distanceKm([lng, lat], [c.lng, c.lat])
        const pull = (km + 2) / Math.max(0.6, Math.log10(c.pop / 1000))
        if (km < 45 && pull < best) { best = pull; town = c }
      }
      const count = m => m.set(`${facet}`, (m.get(`${facet}`) ?? 0) + 1)
      if (town) { town.n++; count(town.facets) }
      else {
        const k = `${Math.round(lat * 2)}_${Math.round(lng * 2)}`
        const s = spare.get(k) ?? { n: 0, lat: 0, lng: 0, facets: new Map() }
        count(s.facets)
        spare.set(k, { ...s, n: s.n + 1, lat: s.lat + lat, lng: s.lng + lng })
      }
      const p = picks[cat].find(p => p[0] === name && Math.abs(p[1] - lat) < 0.012 && Math.abs(p[2] - lng) < 0.012)
      const old = found.get(p)
      if (p && (!old || (!old.web && web))) found.set(p, { id: `${cell}.${i}`, name: p[3] ?? name, where: p[4], lng, lat, type, web, phone, stars, flags, town, seconds: v.seconds })
    })
  }

  // Lead with places that have both a long eclipse and clear skies
  const top = Math.max(...cities.map(c => c.seconds))
  const score = h => (h.seconds / top) * 45 + (h.town?.clear ?? 40) * 0.55
  const popular = [...found.values()].sort((a, b) => score(b) - score(a))
  const missing = picks[cat].filter(p => !found.has(p)).map(p => p[0])
  if (missing.length) console.warn(cat, 'not found in the hotel data:', missing.join('; '))

  // Order towns by how good a base they make, so the best names win on a crowded map
  const picked = Map.groupBy(popular, h => h.town)
  const base = t => t[4] * (1 + (picked.get(cities.find(c => c.lng.toFixed(3) == t[2] && c.lat.toFixed(3) == t[3]))?.length ?? 0)) * ((t[5] || top / 2) / top * (t[6] ?? 40) / 100) ** 2
  const towns = [
    ...cities.filter(c => c.n).map(c => [ALIAS[c.name] ?? c.name, c.country, +c.lng.toFixed(3), +c.lat.toFixed(3), c.n, c.seconds, c.clear, flat(c.facets)]),
    ...[...spare.values()].map(s => ['', '', +(s.lng / s.n).toFixed(3), +(s.lat / s.n).toFixed(3), s.n, 0, null, flat(s.facets)]),
  ].sort((a, b) => base(b) - base(a))
  fs.writeFileSync(file(`hotels/stays-${cat}.json`), JSON.stringify({
    total, towns,
    popular: popular.map(h => [h.id, h.name, h.lng, h.lat, h.type, h.web, h.phone, h.where ?? [h.town?.name, h.town?.country].filter(Boolean).join(', '), h.stars, h.flags]),
  }))
  console.log(cat, `${total} places to stay in the path, ${towns.length} towns, ${popular.length} picks:`, popular.map(h => `${h.name} (${h.town?.name}, ${h.town?.clear}%)`).join('; '))
}
