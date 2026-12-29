import { useEffect, useMemo, useState } from 'react'
import { useSimTime } from '../time/TimeContext'
import { useOverlays } from './OverlaysContext'
import { SATELLITES, findVisiblePasses } from './issEngine'
import { loadOrbit } from './orbits'
import { findTransits } from './transitEngine'
import { compass } from './skyFrame'
import { clockTime, clockTimeSec, shortDate } from './placeData'
import { dist, imperial } from './units'
import SearchBox from './SearchBox'
import { groundElevation } from './terrainHorizon'

const REACH = imperial ? [[40, '25 mi'], [97, '60 mi'], [161, '100 mi'], [241, '150 mi']] : [[40, '40 km'], [100, '100 km'], [160, '160 km'], [240, '240 km']]
const DAYS = 14

// How far off the time can be (8 in 10 land inside this), by days ahead. The
// station's numbers come from scoring 96 past NASA forecasts against where it
// really was. The others use catalog orbits, scored the same way.
const DRIFT = {
  NASA: [[0, 0.3], [2, 0.7], [3, 1.3], [5, 2.6], [7, 7.4], [10, 12], [14, 30]],
  CelesTrak: [[0, 0.3], [2, 0.8], [3, 1], [5, 3.6], [7, 10], [10, 20], [14, 45]],
}
function drift(t) {
  const table = DRIFT[t.source] ?? DRIFT.CelesTrak
  const days = Math.min(t.leadDays, 14)
  const i = Math.max(1, table.findIndex(([d]) => d >= days))
  const [d0, s0] = table[i - 1], [d1, s1] = table[i]
  return s0 + (s1 - s0) * (days - d0) / (d1 - d0)
}
function Confidence({ t }) {
  const s = drift(t), tone = s < 1.5 ? 'good' : s < 8 ? 'fair' : 'poor'
  return (
    <p className={`conf conf-${tone}`}>
      {tone === 'good'
        ? 'Good to about a second.'
        : `The time can still move by about ${Math.round(s)} seconds, and the path by ${dist(Math.max(0.3, s * 0.2))}. Check again ${tone === 'fair' ? 'the day before' : 'two days before'}.`}
      {t.satId === 'tiangong' && t.leadDays > 3 && ' An engine burn could change it more, since those aren\'t announced.'}
    </p>
  )
}

function TransitDisc({ t }) {
  const sun = t.body === 'Sun'
  const far = Math.max(1.15, ...t.track.map(p => Math.hypot(p.x, p.y)))
  const near = Math.min(...t.track.map(p => Math.hypot(p.x, p.y)))
  const r = near > 3 ? 7 : 30 / Math.min(far, 2.2)
  const pts = near > 3
    ? (() => { const c = t.track[8], n = Math.hypot(c.x, c.y), k = 2.7 / n; return t.track.map(p => [(p.x - c.x + c.x * k) * r, -(p.y - c.y + c.y * k) * r]) })()
    : t.track.map(p => [p.x * r, -p.y * r])
  return (
    <svg className="transit-disc" viewBox="-36 -36 72 72" role="img" aria-label={t.hit ? `Path across the ${t.body}` : `Path misses the ${t.body}`}>
      <rect x="-36" y="-36" width="72" height="72" rx="14" fill={sun ? '#4b86c4' : '#141a3e'} />
      <circle r={r} fill={sun ? '#ffd45e' : '#dfe3ee'} />
      <polyline points={pts.map(p => p.map(v => v.toFixed(1)).join()).join(' ')} fill="none" stroke={sun ? (t.hit ? '#14171f' : '#fff') : '#f2a100'} strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function Transit({ t, tz, open, onOpen, onGo, onUse }) {
  const body = t.body.toLowerCase()
  return (
    <li className={open ? 'is-open' : ''}>
      <button onClick={onOpen} aria-expanded={open}>
        <TransitDisc t={t} />
        <strong>{t.satName} crosses the {body}</strong>
        <span>{shortDate(+t.time, tz)}, {clockTimeSec(+t.time, tz)}</span>
        <span className={t.hit ? 'yes' : ''}>{t.hit ? `Visible from your spot for ${t.durationS.toFixed(2)} s` : `Go ${dist(t.lineKm)} ${compass(t.best.bearing)} to see it`}</span>
      </button>
      {open && (
        <div className="transit-more">
          <Confidence t={t} />
          <dl className="mini">
            <div><dt>Best spot</dt><dd>{t.best.lat.toFixed(4)}, {t.best.lng.toFixed(4)}</dd></div>
            <div><dt>Time there</dt><dd>{clockTimeSec(+t.best.time, tz)}, lasts {t.best.durationS.toFixed(2)} s</dd></div>
            <div><dt>Path width</dt><dd>{dist(t.widthKm)}, center line {dist(t.lineKm)} from you</dd></div>
            <div><dt>From your spot</dt><dd>{t.hit ? `crosses ${t.sepDeg.toFixed(2)}° from the middle` : `misses by ${(t.sepDeg - t.bodyRadiusDeg).toFixed(2)}°`}</dd></div>
            <div><dt>{t.body}</dt><dd>{Math.round(t.alt)}° up, {compass(t.az)}</dd></div>
            <div><dt>{t.satName}</dt><dd>{dist(t.rangeKm)} away, {t.sizeArcsec.toFixed(0)} arcseconds wide</dd></div>
            {t.body === 'Moon' && <div><dt>Moon</dt><dd>{Math.round(t.moonLit * 100)}% lit, {t.sunAlt > -6 ? 'daytime sky' : 'night sky'}</dd></div>}
          </dl>
          {t.body === 'Sun' && <p className="warn">Only through a certified solar filter, on your eyes and on any lens.</p>}
          <div className="actions">
            <button className="btn btn-main" onClick={onGo}>Show it on the map</button>
            {t.lineKm > 0.5 && <button className="btn" onClick={onUse}>Use the best spot</button>}
          </div>
        </div>
      )}
    </li>
  )
}

export default function Satellites({ place, onTransitPaths, onFly, onPlace }) {
  const { setSimTime, pause } = useSimTime()
  const { overlays, setOverlaysBulk } = useOverlays()
  const [satId, setSatId] = useState('all')
  const [mode, setMode] = useState('transits')
  const [reach, setReach] = useState(REACH[1][0])
  const [orbits, setOrbits] = useState({})        // satId -> provider, or 'error'
  const [open, setOpen] = useState(null)
  const [ground, setGround] = useState(null)      // { key, m }: height matters, a mile up moves a path by miles

  const here = place && `${place.lat},${place.lng}`
  useEffect(() => {
    if (!place) return
    let on = true
    groundElevation(place.lat, place.lng).then(m => on && setGround({ key: here, m }))
    return () => { on = false }
  }, [here])
  const altM = ground && ground.key === here ? ground.m ?? 0 : null

  useEffect(() => {
    let on = true
    SATELLITES.forEach(s => loadOrbit(s.id).catch(() => 'error').then(p => on && setOrbits(o => ({ ...o, [s.id]: p }))))
    return () => { on = false }
  }, [])

  const picked = SATELLITES.filter(s => satId === 'all' || s.id === satId)
  const loading = altM == null || picked.some(s => !orbits[s.id])
  const failed = picked.filter(s => orbits[s.id] === 'error')
  const run = fn => (place && altM != null ? picked.filter(s => orbits[s.id]?.ecef).flatMap(s => fn({ orbit: orbits[s.id], sat: s, lat: place.lat, lng: place.lng, altM })) : [])
  const deps = [orbits, altM, satId, place?.lat, place?.lng, mode]
  const transits = useMemo(() => (mode === 'transits' ? run(o => findTransits({ ...o, radiusKm: reach, days: DAYS })).sort((a, b) => a.time - b.time) : []), [...deps, reach])
  const passes = useMemo(() => (mode === 'passes' ? run(o => findVisiblePasses({ ...o, days: 10 })).sort((a, b) => a.start - b.start) : []), deps)

  // Draw the open one on the map, or all of them when none is open
  useEffect(() => {
    const list = transits.filter(t => !open || t.id === open)
    const fc = features => ({ type: 'FeatureCollection', features })
    const props = t => ({ transitType: t.body === 'Sun' ? 'solar' : 'lunar' })
    onTransitPaths(list.length ? {
      lines: fc(list.map(t => ({ type: 'Feature', properties: props(t), geometry: { type: 'LineString', coordinates: t.path } }))),
      best: open && list[0]?.best,
      bands: fc(list.filter(t => t.band).map(t => ({ type: 'Feature', properties: props(t), geometry: { type: 'Polygon', coordinates: [t.band] } }))),
    } : null)
    return () => onTransitPaths(null)
  }, [transits, open])

  const jump = (time, center, zoom, also) => { pause(); setSimTime(new Date(time)); onFly(center, zoom, also) }
  const height = altM == null ? '' : imperial ? `${(Math.round(altM * 3.28084 / 10) * 10).toLocaleString('en-US')} ft` : `${Math.round(altM)} m`
  const show = picked.every(s => overlays[s.overlayKey])

  if (!place) {
    return (
      <div className="sats">
        <p className="lead">Where are you watching from?</p>
        <p>See when the Space Station, Tiangong or Hubble crosses the sun or moon near you.</p>
        <SearchBox onPick={onPlace} onLocate={onPlace} />
      </div>
    )
  }
  return (
    <div className="sats">
      <div className="segment" role="group" aria-label="What to look for">
        <button aria-pressed={mode === 'transits'} onClick={() => setMode('transits')}>Crossing the sun or moon</button>
        <button aria-pressed={mode === 'passes'} onClick={() => setMode('passes')}>Visible at night</button>
      </div>
      <div className="segment" role="group" aria-label="Satellite">
        {[{ id: 'all', name: 'All' }, ...SATELLITES].map(s => <button key={s.id} aria-pressed={s.id === satId} onClick={() => { setSatId(s.id); setOpen(null) }}>{s.name}</button>)}
      </div>
      {mode === 'transits' && (
        <div className="segment" role="group" aria-label="How far you would travel">
          {REACH.map(([km, l]) => <button key={km} aria-pressed={reach === km} onClick={() => { setReach(km); setOpen(null) }}>{l}</button>)}
        </div>
      )}
      <p className="muted" role="status">
        {loading ? 'Getting the latest orbits'
          : mode === 'transits' ? `${transits.length} within ${REACH.find(r => r[0] === reach)[1]} of ${place.name?.split(',')[0] ?? 'your spot'} in the next two weeks`
            : `${passes.length} from ${place.name?.split(',')[0] ?? 'your spot'} in the next 10 days`}
      </p>
      {!loading && ground.m == null && <p className="warn">Couldn't look up the ground height here, so this assumes sea level. Paths may be off by a few miles in the mountains.</p>}
      {failed.length > 0 && <p className="warn">No orbit data right now for {failed.map(s => s.name).join(' and ')}. Open this again in a minute.</p>}

      {mode === 'transits' && !loading && !transits.length && <p className="lead">Nothing close enough. Try a longer distance, or check back in a week.</p>}
      {mode === 'transits' && (
        <ul className="transits">
          {transits.map(t => (
            <Transit key={t.id} t={t} tz={place.tz} open={open === t.id} onOpen={() => setOpen(o => (o === t.id ? null : t.id))}
              onGo={() => jump(t.best.time, [t.best.lng, t.best.lat], 11, [place.lng, place.lat])}
              onUse={() => onPlace({ lat: t.best.lat, lng: t.best.lng })} />
          ))}
        </ul>
      )}
      {mode === 'passes' && (
        <>
          <ul className="passes">
            {passes.map(p => (
              <li key={p.id}>
                <button onClick={() => { setOverlaysBulk({ [SATELLITES.find(s => s.id === p.satId).overlayKey]: true }); jump(p.maxTime, [place.lng, place.lat], 4) }}>
                  <strong>{p.satName}, {shortDate(+p.start, place.tz)}, {clockTime(+p.start, place.tz)}</strong>
                  <span>Appears in the {p.startDir}, highest in the {p.maxDir}, {p.fades ? 'fades out' : 'sets'} in the {p.endDir}</span>
                  <b>{Math.round(p.maxAlt)}°</b>
                </button>
              </li>
            ))}
          </ul>
          {passes.length > 0 && <p className="muted">The number is how high it gets. Above 40° is an easy, bright pass.</p>}
        </>
      )}
      <label className="check"><input type="checkbox" checked={show} onChange={e => setOverlaysBulk(Object.fromEntries(picked.map(s => [s.overlayKey, e.target.checked])))} /> Show {satId === 'all' ? 'them' : picked[0].name} on the map now</label>
      <p className="muted">{height && `Worked out for ground at ${height}. `}Orbits: NASA for the station, CelesTrak for the others.</p>
    </div>
  )
}
