// Cities inside each upcoming eclipse path, with exact durations and clear-sky
// odds, for the suggestions list and the city pages.
// City data: GeoNames (CC BY 4.0). Run after buildClouds.py.
// Usage: npm i --no-save all-the-cities && node scripts/buildCities.mjs
import fs from 'node:fs'
import cities from 'all-the-cities'
import { FEATURED } from '../src/eclipse/featured.js'
import { localCircumstances, centralView, getPath, distanceKm } from '../src/eclipse/localEclipse.js'

const root = new URL('../public/', import.meta.url)
const catalog = JSON.parse(fs.readFileSync(new URL('eclipseCatalog.json', root)))
fs.mkdirSync(new URL('cities/', root), { recursive: true })
const country = new Intl.DisplayNames(['en'], { type: 'region' })
// GeoNames transliterations that differ from the names travelers use
const COMMON = { Qina: 'Qena', Idfu: 'Edfu', Jirja: 'Girga', Suhaj: 'Sohag', Isna: 'Esna', Sevilla: 'Seville', 'Al Mukalla': 'Mukalla', 'At Ta\'if': 'Taif', Sanaa: "Sana'a", Makkah: 'Mecca' }
const LATIN = new Set(['EG', 'SA', 'YE', 'LY', 'SO', 'DZ', 'TN', 'MA'])
const cityName = c => {
  const plain = LATIN.has(c.country) ? c.name.normalize('NFD').replace(/[\u0300-\u036f\u02bb-\u02bf]/g, '').replace(/[ţṭ]/g, 't').replace(/[şṣ]/g, 's').replace(/[‘’`]/g, "'").replace(/^'/, '') : c.name
  return COMMON[plain] ?? plain
}
const NAMES = { PS: 'Palestine', MM: 'Myanmar' }

for (const { cat, slug } of FEATURED) {
  const entry = catalog.find(e => e.cat === cat)
  const path = getPath(entry)
  const cloudFile = new URL(`clouds/${cat}.json`, root)
  const clouds = fs.existsSync(cloudFile) ? JSON.parse(fs.readFileSync(cloudFile)) : {}
  const reach = 40 + Math.max(...path.center.map((p, i) => Math.max(distanceKm(p, path.north[i]), distanceKm(p, path.south[i]))))
  const rows = []
  for (const c of cities) {
    if (c.population < 5000) continue
    const [lng, lat] = c.loc.coordinates.map(v => +v.toFixed(4))
    if (!path.center.some(p => distanceKm(p, [lng, lat]) < reach + 120)) continue
    const { seconds, edge } = centralView(entry, lat, lng)
    if (!seconds || edge) continue            // skip places too close to the edge to promise
    const r = localCircumstances(entry, lat, lng)
    const odds = clouds[`${Math.floor(lat)}_${Math.floor(lng)}`] ?? null
    rows.push([cityName(c), NAMES[c.country] ?? country.of(c.country), lng, lat, c.population, Math.round(seconds), Math.round(r.max.alt), odds ? odds[1] : null])
  }
  rows.sort((a, b) => b[4] - a[4])
  fs.writeFileSync(new URL(`cities/${cat}.json`, root), JSON.stringify(rows))
  console.log(slug, rows.length, 'places in the path;', rows.slice(0, 6).map(r => r[0]).join(', '))
}
