// Current orbit data for the satellites the site tracks, cached at the edge.
// ISS: NASA's own two-week trajectory, which includes planned engine burns.
// Others: the latest element set from CelesTrak, with a mirror as backup.
const NASA_ISS = 'https://nasa-public-data.s3.amazonaws.com/iss-coords/current/ISS_OEM/ISS.OEM_J2K_EPH.txt'
const CATNR = { iss: 25544, tiangong: 48274, hst: 20580 }

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'syzygy.jakobiwells.com' } })
  if (!res.ok) throw new Error(`${res.status} from ${url}`)
  return res.text()
}

export function parseOem(text) {
  const rows = []
  for (const line of text.split('\n')) {
    if (!/^\d{4}-/.test(line)) continue
    const p = line.trim().split(/\s+/)
    if (p.length < 7) continue
    rows.push([Date.parse(p[0] + 'Z') / 1000, ...p.slice(1, 4).map(v => +(+v).toFixed(3)), ...p.slice(4, 7).map(v => +(+v).toFixed(6))])
  }
  if (rows.length < 100) throw new Error('NASA trajectory file looks incomplete')
  return { kind: 'ephemeris', source: 'NASA', created: text.match(/CREATION_DATE\s*=\s*(\S+)/)?.[1] ?? null, rows }
}

const epochMs = l1 => {
  const yy = +l1.slice(18, 20), day = +l1.slice(20, 32)
  return Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (day - 1) * 86400000
}

async function elements(catnr) {
  const tries = [
    async () => (await get(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${catnr}&FORMAT=TLE`)).trim().split(/\r?\n/).slice(-2),
    async () => { const j = JSON.parse(await get(`https://tle.ivanstanojevic.me/api/tle/${catnr}`)); return [j.line1, j.line2] },
  ]
  let spare = null
  for (const t of tries) {
    try {
      const [line1, line2] = await t()
      if (!line1?.startsWith('1 ') || !line2?.startsWith('2 ')) continue
      const set = { kind: 'tle', source: 'CelesTrak', line1, line2, epoch: epochMs(line1) }
      // The mirror sometimes serves a planned orbit dated weeks ahead
      if (set.epoch < Date.now() + 86400000) return set
      spare = set
    } catch { /* try the next one */ }
  }
  if (spare) return spare
  throw new Error('No orbit data available')
}

export default async function handler(req, res) {
  const sat = new URL(req.url, 'http://x').searchParams.get('sat')
  if (!CATNR[sat]) return res.status(400).json({ error: 'Unknown satellite' })
  try {
    let data = null
    if (sat === 'iss') { try { data = parseOem(await get(NASA_ISS)) } catch { /* fall back to elements */ } }
    data ??= await elements(CATNR[sat])
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400')
    res.status(200).json(data)
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store')
    res.status(502).json({ error: e.message })
  }
}
