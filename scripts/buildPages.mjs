// Writes a plain HTML page per city and per eclipse into dist/, plus the
// sitemap. These load instantly, need no map, and are what search engines read.
// Runs as part of `npm run build`.
import fs from 'node:fs'
import path from 'node:path'
import { FEATURED } from '../src/eclipse/featured.js'
import { localCircumstances, centralView, distanceKm, getElements } from '../src/eclipse/localEclipse.js'
import { tzAt, clockTime, clockTimeSec, longDate, duration, bookingUrl, moroccoChanged } from '../src/eclipse/placeData.js'
import { compass } from '../src/eclipse/skyFrame.js'

const SITE = 'https://syzygy.jakobiwells.com'
const MAX_CITIES = 160
const dist = path.resolve('dist')
const read = f => JSON.parse(fs.readFileSync(path.join(dist, f)))
const catalog = read('eclipseCatalog.json')
const hotelIndex = new Set(read('hotels/index.json'))
const font = fs.readdirSync(path.join(dist, 'assets')).find(f => /next-latin-wght-normal.*woff2$/.test(f))
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const slugify = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const both = km => `${Math.round(km)} km (${Math.round(km / 1.60934)} mi)`
const urls = [SITE + '/']

const CSS = `@font-face{font-family:A;src:url(/assets/${font}) format("woff2");font-weight:200 800;font-display:swap}
*{box-sizing:border-box;margin:0}body{font:17px/1.55 A,system-ui,sans-serif;color:#14171f;background:#fff}
a{color:#2c4fb0;text-underline-offset:3px}header,main,footer{max-width:720px;margin:0 auto;padding:0 20px}
header{padding-block:18px;display:flex;justify-content:space-between}header a{font-weight:700;color:inherit;text-decoration:none}
.sky{color:#fff;background:linear-gradient(#0b102c,#2b2f60 58%,#7c3f30 88%,#d97b3e)}.sky.ring{background:linear-gradient(#1b4380,#7f9cc4)}
.sky div{max-width:720px;margin:0 auto;padding:44px 20px 40px}h1{font-size:clamp(28px,6vw,42px);line-height:1.1;text-wrap:balance}
.sky .big{font-size:clamp(44px,11vw,76px);font-weight:750;line-height:1;margin:26px 0 10px}.sky p{font-size:19px;max-width:32em}
h2{font-size:23px;line-height:1.25;margin:36px 0 8px}p+p{margin-top:10px}table{width:100%;border-collapse:collapse;margin-top:10px}
td,th{text-align:left;padding:9px 10px 9px 0;border-bottom:1px solid #dfe2e8;font-weight:400;vertical-align:top}thead th{color:#565d6f;font-size:15px}
td:last-child,.num{font-variant-numeric:tabular-nums;font-weight:600}.wide{overflow-x:auto}.btn{display:inline-block;margin:22px 10px 0 0;padding:12px 18px;border-radius:9px;background:#1c2550;color:#fff;font-weight:600;text-decoration:none}
.btn.alt{background:#fff;color:#14171f;box-shadow:inset 0 0 0 1px #c4c9d4}.note{background:#fdf3dc;border-radius:8px;padding:12px 14px;margin-top:16px}.small{color:#565d6f;font-size:15px}
footer{padding-block:48px;color:#565d6f;font-size:15px}`

const page = ({ url, title, description, body }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${url}"><link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${SITE}/share.png"><meta name="twitter:card" content="summary_large_image">
<style>${CSS}</style></head><body><header><a href="/">Syzygy</a><a href="/">Open the map</a></header>${body}
<footer>Times are calculated for the city center and are good to a few seconds. Cloud records: NASA POWER, 2001 onward. Hotels: Overture Maps. Cities: GeoNames.</footer></body></html>`

function write(url, html) {
  const dir = path.join(dist, url)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), html)
  urls.push(SITE + url)
}

const hotelCells = new Map()
function hotelsNear(entry, lat, lng, km = 30) {
  const out = []
  for (let a = Math.floor(lat - 0.3); a <= Math.floor(lat + 0.3); a++) for (let b = Math.floor(lng - 0.4); b <= Math.floor(lng + 0.4); b++) {
    const cell = `${a}_${b}`
    if (!hotelIndex.has(cell)) continue
    if (!hotelCells.has(cell)) hotelCells.set(cell, read(`hotels/${cell}.json`))
    for (const h of hotelCells.get(cell)) { const d = distanceKm([lng, lat], [h[1], h[2]]); if (d <= km) out.push([d, h]) }
  }
  return out.sort((x, y) => x[0] - y[0])
}

for (const f of FEATURED) {
  const entry = catalog.find(e => e.cat === f.cat)
  const ring = f.kind === 'annular'
  const word = ring ? 'the ring of fire' : 'totality'
  const kind = ring ? 'Ring of fire eclipse' : 'Total solar eclipse'
  const all = read(`cities/${f.cat}.json`).map(([name, country, lng, lat, pop, seconds, alt, clear]) => ({ name, country, lng, lat, pop, seconds, alt, clear }))
  const used = new Set()
  const cities = all.slice(0, MAX_CITIES)
  for (const c of cities) {
    let s = slugify(c.name)
    if (!s || used.has(s)) s = `${s || 'place'}-${slugify(c.country)}`
    if (used.has(s)) s += `-${Math.abs(Math.round(c.lat * 10))}`
    used.add(s)
    c.url = `/eclipse/${f.slug}/${s}`
  }
  const longest = Math.max(...all.map(c => c.seconds), entry.durationS)
  const year = f.name.split(', ')[1]

  for (const c of cities) {
    const r = localCircumstances(entry, c.lat, c.lng), tz = tzAt(c.lat, c.lng)
    const d = duration(r.duration, true)
    const rank = all.filter(o => o.seconds > c.seconds).length + 1
    const better = all.filter(o => o !== c && o.seconds > c.seconds * 1.05 + 3).map(o => ({ ...o, km: distanceKm([c.lng, c.lat], [o.lng, o.lat]) })).filter(o => o.km < 250)
      .sort((a, b) => (b.seconds - c.seconds) / (b.km + 40) - (a.seconds - c.seconds) / (a.km + 40)).slice(0, 5)
    const near = cities.filter(o => o !== c).map(o => ({ ...o, km: distanceKm([c.lng, c.lat], [o.lng, o.lat]) })).sort((a, b) => a.km - b.km).slice(0, 6)
    const hotels = hotelsNear(entry, c.lat, c.lng)
    const inPath = hotels.filter(([, h]) => { const v = centralView(entry, h[2], h[1]); return v.seconds && !v.edge })
    const map = `/?e=se-${f.cat}&amp;at=${c.lat},${c.lng}`
    const name = `${c.name}, ${c.country}`
    const row = (l, m) => `<tr><td>${l}</td><td>${clockTimeSec(m.ms, tz)}</td></tr>`
    write(c.url, page({
      url: SITE + c.url,
      title: `${c.name} eclipse ${year}: ${duration(r.duration)} of ${ring ? 'ring of fire' : 'totality'}, exact times and weather`,
      description: `${c.name} sees ${d} of ${word} on ${f.name}, starting at ${clockTime(r.second.ms, tz)} local time.${c.clear != null ? ` Skies are mostly clear on ${c.clear}% of days at that time of year.` : ''}`,
      body: `<div class="sky${ring ? ' ring' : ''}"><div><h1>${kind} in ${esc(name)}</h1><p class="big">${d}</p><p>of ${word} on ${longDate(r.max.ms, tz)}, from ${clockTimeSec(r.second.ms, tz)} to ${clockTimeSec(r.third.ms, tz)} local time.</p></div></div><main>
${moroccoChanged(r.max.ms, tz) ? '<p class="note">Morocco dropped its extra hour in September 2026, so many older guides list times one hour too late.</p>' : ''}
<h2>Timetable</h2><table>${row('Moon first touches the sun', r.start)}${row(`${ring ? 'Ring' : 'Totality'} begins`, r.second)}${row('Midpoint', r.max)}${row(`${ring ? 'Ring' : 'Totality'} ends`, r.third)}${row('Moon leaves the sun', r.end)}</table>
<a class="btn" href="${map}">Check your exact spot on the map</a>
<h2>Will it be cloudy?</h2><p>${c.clear != null ? `At eclipse time in early to mid ${longDate(r.max.ms, tz).split(' ')[1]}, skies here have been mostly clear on <strong>${c.clear}% of days</strong> since 2001. ${c.clear >= 80 ? 'That is about as good as eclipse weather gets.' : c.clear >= 55 ? 'Good odds, but have a backup plan for a cloudy morning.' : 'Clouds are a real risk, so stay ready to drive.'}` : 'No cloud record is available for this spot yet.'}</p>
<h2>Where to look</h2><p>The sun will be ${Math.round(r.max.alt)}° above the horizon in the ${compass(r.max.az)}. ${r.max.alt < 15 ? 'That is low, so find a spot with a clear view that way.' : r.max.alt > 70 ? 'That is almost straight up, so any open spot works.' : 'Most open spots will have a clear view.'}</p>
<h2>How good is ${esc(c.name)}?</h2><p>${r.duration / longest > 0.985 ? `This is about as long as ${ring ? 'the ring' : 'totality'} gets anywhere. It's` : `You get ${Math.round(100 * r.duration / longest)}% of the longest ${ring ? 'ring' : 'totality'} anywhere. It's`} number ${rank} of ${all.length} cities and towns in the path, longest first.</p>
${better.length ? `<p>Longer nearby:</p><table><thead><tr><th>Place</th><th>Distance</th><th>Lasts</th></tr></thead>${better.map(o => `<tr><td>${o.url ? `<a href="${o.url}">${esc(o.name)}</a>` : esc(o.name)}</td><td>${both(o.km)}</td><td>${duration(o.seconds)}</td></tr>`).join('')}</table>` : ''}
${hotels.length ? `<h2>Where to stay</h2><p>${hotels.length.toLocaleString('en-US')} places to stay within ${both(30)}. ${inPath.length === hotels.length ? 'All of them are' : `${inPath.length.toLocaleString('en-US')} are`} in the path. The closest to the center:</p><table><thead><tr><th>Name</th><th>Type</th><th>${ring ? 'Ring' : 'Totality'}</th></tr></thead>${inPath.slice(0, 8).map(([, h]) => `<tr><td>${h[4] ? `<a href="https://${esc(h[4])}" rel="nofollow noopener">${esc(h[0])}</a>` : esc(h[0])}</td><td>${h[3]}</td><td>${duration(centralView(entry, h[2], h[1]).seconds)}</td></tr>`).join('')}</table>
<a class="btn" href="${map}">See them all on the map</a><a class="btn alt" rel="nofollow noopener" href="${esc(bookingUrl({ city: name, eclipseMs: r.max.ms, tz }))}">Check dates</a>` : ''}
<h2>Eye safety</h2><p>${ring ? 'Wear certified eclipse glasses the entire time. The sun is never fully covered during a ring of fire eclipse.' : `Wear certified eclipse glasses at all times except during totality itself, from ${clockTimeSec(r.second.ms, tz)} to ${clockTimeSec(r.third.ms, tz)}.`}</p>
<h2>Nearby cities</h2><table>${near.map(o => `<tr><td><a href="${o.url}">${esc(o.name)}, ${esc(o.country)}</a></td><td>${duration(o.seconds)}</td></tr>`).join('')}</table>
<p><a href="/eclipse/${f.slug}">All cities in the path</a></p></main>`,
    }))
  }

  const top = [...cities].sort((a, b) => b.seconds - a.seconds)
  const ms = getElements(entry).greatestMs
  write(`/eclipse/${f.slug}`, page({
    url: `${SITE}/eclipse/${f.slug}`,
    title: `${kind} of ${f.name}: every city in the path, with times and weather`,
    description: `Compare ${cities.length} cities for the ${f.name} eclipse: how long ${word} lasts, when it starts, and the odds of clear sky.`,
    body: `<div class="sky${ring ? ' ring' : ''}"><div><h1>${kind} of ${f.name}</h1><p class="big">${duration(longest, true)}</p><p>of ${word} at its longest. The path crosses ${esc(f.where)}. The middle of the eclipse is at ${clockTime(ms, 'UTC')} UTC.</p></div></div><main>
<a class="btn" href="/?e=se-${f.cat}">Open the interactive map</a>
<h2>Cities in the path, longest first</h2><div class="wide"><table><thead><tr><th>City</th><th>Starts (local)</th><th>Clear days</th><th>Lasts</th></tr></thead>
${top.map(c => { const r = localCircumstances(entry, c.lat, c.lng); return `<tr><td><a href="${c.url}">${esc(c.name)}</a>, ${esc(c.country)}</td><td class="num">${clockTime(r.second.ms, tzAt(c.lat, c.lng))}</td><td>${c.clear != null ? c.clear + '%' : ''}</td><td>${duration(c.seconds)}</td></tr>` }).join('\n')}</table></div>
<h2>Other upcoming eclipses</h2><table>${FEATURED.filter(o => o !== f).map(o => `<tr><td><a href="/eclipse/${o.slug}">${o.name}</a></td><td>${o.kind === 'annular' ? 'Ring of fire' : 'Total'}, ${o.where}</td></tr>`).join('')}</table></main>`,
  }))
}

fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`)
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`)
console.log(`${urls.length} pages in the sitemap`)
