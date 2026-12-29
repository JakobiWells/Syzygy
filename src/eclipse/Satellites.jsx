import { useEffect, useMemo, useState } from 'react'
import { useSimTime } from '../time/TimeContext'
import { useOverlays } from './OverlaysContext'
import { SATELLITES, satById, findVisiblePasses } from './issEngine'
import { loadOrbit } from './orbits'
import { findTransits } from './transitEngine'
import { compass } from './skyFrame'
import { clockTime, clockTimeSec, shortDate } from './placeData'
import { dist, imperial } from './units'

const REACH = imperial ? [[8, '5 mi'], [40, '25 mi'], [97, '60 mi'], [161, '100 mi']] : [[10, '10 km'], [40, '40 km'], [100, '100 km'], [160, '160 km']]

// How far off a prediction can be, measured on four years of station orbits:
// 1 day under 1 s, 3 days about 2 s, 5 days about 5 s (often far more), a week 12 s+
function confidence(days) {
  if (days <= 2) return { tone: 'good', text: 'Timing is good to about a second.' }
  if (days <= 5) return { tone: 'fair', text: 'Could shift by several seconds, enough to miss it. Check again a day or two before.' }
  return { tone: 'poor', text: 'Early estimate. It could shift by a minute and many miles, so check again two days before.' }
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

function Transit({ t, tz, open, onOpen, onGo }) {
  const c = confidence(t.leadDays)
  const body = t.body.toLowerCase()
  return (
    <li className={open ? 'is-open' : ''}>
      <button onClick={onOpen} aria-expanded={open}>
        <TransitDisc t={t} />
        <strong>{t.satName} crosses the {body}</strong>
        <span>{shortDate(+t.time, tz)}, {clockTimeSec(+t.time, tz)}</span>
        <span className={t.hit ? 'yes' : ''}>{t.hit ? `Visible from your spot for ${t.durationS.toFixed(1)} s` : `Go ${dist(t.lineKm - t.widthKm / 2 > 0.1 ? t.lineKm : 0.2)} ${compass(t.best.bearing)} to see it`}</span>
      </button>
      {open && (
        <div className="transit-more">
          <p className={`conf conf-${c.tone}`}>{c.text}</p>
          <dl className="mini">
            <div><dt>Best spot</dt><dd>{t.best.lat.toFixed(4)}, {t.best.lng.toFixed(4)}</dd></div>
            <div><dt>Time there</dt><dd>{clockTimeSec(+t.best.time, tz)}, lasts {t.best.durationS.toFixed(2)} s</dd></div>
            <div><dt>You can stand within</dt><dd>{dist(t.widthKm / 2)} of the center line</dd></div>
            <div><dt>{t.body}</dt><dd>{Math.round(t.alt)}° up, {compass(t.az)}</dd></div>
            <div><dt>{t.satName}</dt><dd>{dist(t.rangeKm)} away, {t.sizeArcsec.toFixed(0)} arcseconds wide</dd></div>
            {t.body === 'Moon' && <div><dt>Moon</dt><dd>{Math.round(t.moonLit * 100)}% lit, {t.sunAlt > -6 ? 'daytime sky' : 'night sky'}</dd></div>}
          </dl>
          {t.body === 'Sun' && <p className="warn">Only through a certified solar filter, on your eyes and on any lens.</p>}
          <button className="btn btn-main" onClick={onGo}>Show it on the map</button>
        </div>
      )}
    </li>
  )
}

export default function Satellites({ place, onTransitPaths, onFly }) {
  const { setSimTime, pause } = useSimTime()
  const { overlays, setOverlaysBulk } = useOverlays()
  const [satId, setSatId] = useState('iss')
  const [mode, setMode] = useState('transits')
  const [reach, setReach] = useState(REACH[1][0])
  const [orbit, setOrbit] = useState({ state: 'loading' })
  const [open, setOpen] = useState(null)
  const sat = satById(satId)

  useEffect(() => {
    let on = true
    setOrbit({ state: 'loading' })
    loadOrbit(satId).then(p => on && setOrbit({ state: 'ready', p, satId })).catch(() => on && setOrbit({ state: 'error' }))
    return () => { on = false }
  }, [satId])

  const ready = orbit.state === 'ready' && orbit.satId === satId
  const transits = useMemo(() => (ready && place && mode === 'transits'
    ? findTransits({ orbit: orbit.p, sat, lat: place.lat, lng: place.lng, radiusKm: reach, days: 14 }) : []), [ready, orbit.p, place?.lat, place?.lng, reach, mode, satId])
  const passes = useMemo(() => (ready && place && mode === 'passes'
    ? findVisiblePasses({ orbit: orbit.p, sat, lat: place.lat, lng: place.lng, days: 10 }) : []), [ready, orbit.p, place?.lat, place?.lng, mode, satId])

  useEffect(() => {
    const list = mode === 'transits' ? transits : []
    const fc = features => ({ type: 'FeatureCollection', features })
    const props = t => ({ transitType: t.body === 'Sun' ? 'solar' : 'lunar' })
    onTransitPaths(list.length ? {
      lines: fc(list.map(t => ({ type: 'Feature', properties: props(t), geometry: { type: 'LineString', coordinates: t.path } }))),
      bands: fc(list.filter(t => t.band).map(t => ({ type: 'Feature', properties: props(t), geometry: { type: 'Polygon', coordinates: [t.band] } }))),
    } : null)
    return () => onTransitPaths(null)
  }, [transits, mode])

  const jump = (time, center, zoom) => { pause(); setSimTime(new Date(time)); onFly(center, zoom) }
  const last = ready ? Math.min(orbit.p.to, Date.now() + 14 * 86400000) : null

  return (
    <div className="sats">
      <div className="segment" role="group" aria-label="Satellite">
        {SATELLITES.map(s => <button key={s.id} aria-pressed={s.id === satId} onClick={() => { setSatId(s.id); setOpen(null) }}>{s.longName}</button>)}
      </div>
      <div className="segment" role="group" aria-label="What to look for">
        <button aria-pressed={mode === 'transits'} onClick={() => setMode('transits')}>Crossing the sun or moon</button>
        <button aria-pressed={mode === 'passes'} onClick={() => setMode('passes')}>Visible at night</button>
      </div>
      <label className="check"><input type="checkbox" checked={!!overlays[sat.overlayKey]} onChange={e => setOverlaysBulk({ [sat.overlayKey]: e.target.checked })} /> Show {sat.name} on the map</label>

      {!place && <p className="lead">Pick a spot first: search for a place or tap the map.</p>}
      {place && orbit.state === 'loading' && <p className="muted">Getting the latest orbit</p>}
      {place && orbit.state === 'error' && <p className="warn">Couldn't get the latest orbit. Check your connection and open this again.</p>}

      {place && ready && mode === 'transits' && (
        <>
          <p>From {place.name?.split(',')[0] ?? 'your spot'}, through {shortDate(last, place.tz)}. How far would you travel?</p>
          <div className="segment" role="group" aria-label="Travel distance">
            {REACH.map(([km, l]) => <button key={km} aria-pressed={reach === km} onClick={() => setReach(km)}>{l}</button>)}
          </div>
          {!transits.length && <p className="lead">No crossings within {REACH.find(r => r[0] === reach)[1]} in that time. Try a longer distance, or check back in a week.</p>}
          <ul className="transits">
            {transits.map(t => (
              <Transit key={t.id} t={t} tz={place.tz} open={open === t.id} onOpen={() => setOpen(o => (o === t.id ? null : t.id))}
                onGo={() => jump(t.best.time, [t.best.lng, t.best.lat], 9.5)} />
            ))}
          </ul>
        </>
      )}
      {place && ready && mode === 'passes' && (
        <>
          {!passes.length && <p className="lead">No visible passes from here in the next 10 days.</p>}
          <ul className="passes">
            {passes.map(p => (
              <li key={p.id}>
                <button onClick={() => { setOverlaysBulk({ [sat.overlayKey]: true }); jump(p.maxTime, [place.lng, place.lat], 4) }}>
                  <strong>{shortDate(+p.start, place.tz)}, {clockTime(+p.start, place.tz)}</strong>
                  <span>Rises in the {p.startDir}, highest in the {p.maxDir}, {p.fades ? 'fades out' : 'sets'} in the {p.endDir}</span>
                  <b>{Math.round(p.maxAlt)}°</b>
                </button>
              </li>
            ))}
          </ul>
          {passes.length > 0 && <p className="muted">The number is how high it gets. Above 40° is an easy, bright pass.</p>}
        </>
      )}
      {ready && <p className="muted">Orbit data: {orbit.p.source}.</p>}
    </div>
  )
}
