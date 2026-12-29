// Lists the 1-degree map cells near upcoming eclipse paths, with the moment of
// maximum eclipse in each, for buildHotels.py and buildClouds.py.
// Usage: node scripts/exportCells.mjs > cells.json
import fs from 'node:fs'
import { getPath, distanceKm, localCircumstances } from '../src/eclipse/localEclipse.js'
import { FEATURED } from '../src/eclipse/featured.js'

const REACH_KM = 350
const catalog = JSON.parse(fs.readFileSync(new URL('../public/eclipseCatalog.json', import.meta.url)))
const out = {}
for (const cat of FEATURED.filter(f => f.hotels).map(f => f.cat)) {
  const entry = catalog.find(e => e.cat === cat)
  const path = getPath(entry)
  const cells = new Set()
  path.center.forEach((p, i) => {
    const reach = REACH_KM + Math.max(distanceKm(p, path.north[i]), distanceKm(p, path.south[i]))
    const dLat = Math.ceil(reach / 111)
    for (let la = Math.floor(p[1]) - dLat; la <= Math.floor(p[1]) + dLat; la++) {
      const dLng = Math.ceil(reach / (111 * Math.max(0.2, Math.cos(la * Math.PI / 180))))
      for (let ln = Math.floor(p[0]) - dLng; ln <= Math.floor(p[0]) + dLng; ln++) {
        const lng = ((ln + 540) % 360 + 360) % 360 - 180
        if (distanceKm(p, [lng + 0.5, la + 0.5]) <= reach) cells.add(`${la}_${lng}`)
      }
    }
  })
  out[cat] = {}
  for (const c of cells) {
    const [la, ln] = c.split('_').map(Number)
    const r = localCircumstances(entry, la + 0.5, ln + 0.5)
    out[cat][c] = r.maxVisible ? Math.round(r.max.ms / 1000) : 0
  }
}
console.log(JSON.stringify(out))
