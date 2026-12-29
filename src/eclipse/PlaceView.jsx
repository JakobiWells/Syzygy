import { useEffect, useMemo, useState } from 'react'
import { useSimTime } from '../time/TimeContext'
import { localCircumstances, distanceKm, EDGE_KM } from './localEclipse'
import { clockTime, clockTimeSec, longDate, duration, useSkyOdds, loadCities, calendarFile, moroccoChanged, useBortle, BORTLE } from './placeData'
import { useTerrainHorizon } from './terrainHorizon'
import { compass } from './skyFrame'
import { dist } from './units'
import SkyHero, { Discs } from './SkyHero'
import Hotels from './Hotels'
import SpotTable from './SpotTable'
import SkyDiscWidget from './SkyDiscWidget'
import SkyView from './SkyView'
import SunWidget from './SunWidget'
import MoonWidget from './MoonWidget'
import ErrorBoundary from '../components/ErrorBoundary'
import { createPortal } from 'react-dom'

const isRing = r => r.kind === 'annular'
const pct = f => (f > 0.995 && f < 1 ? 99 : Math.round(f * 100))

function headline(r) {
  if (r.kind === 'none' || !r.visible) return 'Not visible from here'
  if (r.duration && r.maxVisible) return duration(r.duration, true)
  return `${pct(r.obscuration)}% covered`
}

function summary(r, place, nearest) {
  if (r.kind === 'none') return 'The moon\'s shadow misses this place completely.'
  if (!r.visible) return 'The sun is below the horizon for the whole eclipse.'
  const when = clockTime((r.second ?? r.max).ms, place.tz)
  if (r.duration && r.maxVisible) return `of ${isRing(r) ? 'the ring of fire' : 'totality'}, starting at ${when}`
  if (!r.maxVisible) return `at most. The sun ${r.max.az < 180 ? 'rises' : 'sets'} partway through.`
  if (nearest?.edgeKm) return `at ${when}. No ${nearest.ring ? 'ring' : 'totality'} here: the path is ${dist(nearest.edgeKm)} ${compass(nearest.bearing)}.`
  return `at ${when}, the most you'll see here`
}

// ── Phases ──────────────────────────────────────────────────────────────────

function Phases({ r, place }) {
  const { simTime, setSimTime, pause } = useSimTime()
  const word = isRing(r) ? 'Ring' : 'Totality'
  const steps = [
    { p: r.start, label: 'Begins' },
    ...(r.second
      ? [{ p: r.second, label: `${word} starts`, sec: true }, { p: r.max, label: 'Midpoint', sec: true }, { p: r.third, label: `${word} ends`, sec: true }]
      : [{ p: r.max, label: 'Maximum' }]),
    { p: r.end, label: 'Over' },
  ]
  const at = steps.reduce((best, s, i) => (Math.abs(s.p.ms - simTime) < Math.abs(steps[best].p.ms - simTime) ? i : best), 0)
  return (
    <ol className={`phases phases-${steps.length}`}>
      {steps.map((s, i) => {
        const edge = r.kind === 'total' && (s.p === r.second || s.p === r.third)      // the diamond ring
        const v = { ...s.p, total: r.kind === 'total' && s.label === 'Midpoint' }
        return (
          <li key={s.label}>
            <button className={i === at ? 'is-now' : ''} onClick={() => { pause(); setSimTime(new Date(s.p.ms)) }}>
              <svg viewBox="-32 -32 64 64" aria-hidden="true">
                <rect x="-32" y="-32" width="64" height="64" rx="14" fill={v.total || edge ? '#141a3e' : '#4b86c4'} />
                <Discs view={v} r={14} skyColor="#4b86c4" id={`p${i}`} bead={edge} />
              </svg>
              <span>{s.label}</span>
              <time>{(s.sec ? clockTimeSec : clockTime)(s.p.ms, place.tz).replace(/ [AP]M$/, '')}</time>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

// ── Facts ───────────────────────────────────────────────────────────────────

function SkyOdds({ eclipse, place, odds }) {
  if (odds.loading) return <Fact label="Clear sky"><p className="muted">Checking 25 years of NASA cloud records</p></Fact>
  if (!odds.value) return null
  const { clear, cloud, hourly } = odds.value
  const tone = clear >= 65 ? 'good' : clear >= 35 ? 'fair' : 'poor'
  return (
    <Fact label="Clear sky" value={`${clear}%`}>
      <div className={`meter meter-${tone}`}><i style={{ width: `${clear}%` }} /></div>
      <p>Mostly clear on {clear} of 100 days at this time of year{hourly ? ' and hour' : ''}. Average cloud cover is {cloud}%.</p>
      <p className="muted">From NASA satellite records since 2001. A track record, not a forecast.</p>
    </Fact>
  )
}

function SunSpot({ r, place }) {
  const hills = useTerrainHorizon(place.lat, place.lng)
  const { alt, az } = r.max
  const hill = hills ? Math.max(0, ...[-3, -2, -1, 0, 1, 2, 3].map(d => hills[(Math.round(az) + d + 360) % 360])) : null
  const fists = Math.max(1, Math.round(alt / 10))
  return (
    <Fact label="Look" value={compass(az)[0].toUpperCase() + compass(az).slice(1)}>
      <p>{alt > 70 ? `Almost straight up, ${Math.round(alt)}° high.` : `${Math.round(alt)}° above the horizon, about ${fists === 1 ? 'one fist' : `${['', '', 'two', 'three', 'four', 'five', 'six', 'seven'][fists]} fists`} at arm's length.`}</p>
      {hill != null && hill > 0.8 && (hill > alt
        ? <p className="warn">Hills reach {Math.round(hill)}° there, higher than the sun. Look for a more open spot.</p>
        : hill > alt * 0.6 ? <p>Hills reach {Math.round(hill)}° there, so check your view of the skyline.</p> : null)}
    </Fact>
  )
}

export function Fact({ label, value, children }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value && <strong>{value}</strong>}{children}</dd>
    </div>
  )
}

function MoreSky({ place }) {
  const bortle = useBortle(place)
  const [sky, setSky] = useState(false)
  return (
    <>
      {bortle && <p>Night sky: <strong>{BORTLE[bortle]}</strong>, {bortle} on the 1 to 9 Bortle scale, where 1 is darkest.</p>}
      <ErrorBoundary name="SkyDisc"><SkyDiscWidget lat={place.lat} lng={place.lng} initialFocus="sun" onOpen={() => setSky(true)} /></ErrorBoundary>
      <ErrorBoundary name="Sun"><SunWidget lat={place.lat} lng={place.lng} /></ErrorBoundary>
      <ErrorBoundary name="Moon"><MoonWidget lat={place.lat} lng={place.lng} /></ErrorBoundary>
      {sky && createPortal(<ErrorBoundary name="SkyView"><SkyView lat={place.lat} lng={place.lng} initialFocus="sun" onClose={() => setSky(false)} /></ErrorBoundary>, document.body)}
    </>
  )
}

// ── Better spots ────────────────────────────────────────────────────────────

function BetterSpots({ eclipse, place, r, odds, onPlace }) {
  const [cities, setCities] = useState([])
  useEffect(() => { let on = true; loadCities(eclipse.cat).then(c => on && setCities(c)); return () => { on = false } }, [eclipse.cat])
  const picks = useMemo(() => {
    const near = cities.map(c => ({ ...c, km: distanceKm([place.lng, place.lat], [c.lng, c.lat]) })).filter(c => c.km > 8 && c.km < 300 && c.pop >= 8000)
    const here = r.maxVisible ? r.duration : 0
    const clear = odds.value?.clear ?? null
    // Worth the drive: much longer totality, or a clearly better sky without losing any
    const home = place.name?.split(', ').pop()
    const gain = c => (home && c.country !== home ? -0.5 : 0) + (c.seconds - here) / Math.max(60, here) + (clear != null && c.clear != null ? (c.clear - clear) / 60 : 0) - c.km / 400
    const good = near.filter(c => c.seconds > here * 1.08 + 5 || (clear != null && c.clear >= clear + 12 && c.seconds >= here * 0.95))
    const out = []
    for (const c of good.sort((a, b) => gain(b) - gain(a))) {
      if (out.every(o => distanceKm([o.lng, o.lat], [c.lng, c.lat]) > 25)) out.push(c)
      if (out.length === 3) break
    }
    return out
  }, [cities, place.lat, place.lng, place.name, r, odds.value])
  const home = place.name?.split(', ').pop()
  if (!picks.length) return null
  return (
    <section className="block">
      <h3>{r.duration ? 'Better spots nearby' : 'Closest places in the path'}</h3>
      <ul className="spots">
        {picks.map(c => (
          <li key={`${c.name}${c.lat}`}>
            <button onClick={() => onPlace({ lat: c.lat, lng: c.lng, name: `${c.name}, ${c.country}` })}>
              <strong>{c.name}</strong>
              <span>{c.country !== home ? `${c.country}, ` : ''}{dist(c.km)} away{c.clear != null ? `, clear ${c.clear}% of days` : ''}</span>
              <b>{duration(c.seconds)}</b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── Actions ─────────────────────────────────────────────────────────────────

function Actions({ r, eclipse, place, saved, title }) {
  const [msg, setMsg] = useState(null)
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), 2500); return () => clearTimeout(id) }, [msg])

  async function share() {
    const text = r.duration ? `${duration(r.duration, true)} of ${isRing(r) ? 'the ring of fire' : 'totality'} in ${place.name}` : `${title} from ${place.name}`
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title, text, url: location.href }); return } catch (e) { if (e.name === 'AbortError') return }
    }
    try { await navigator.clipboard.writeText(location.href); setMsg('Link copied') } catch { setMsg('Copy the link from the address bar') }
  }
  function calendar() {
    const url = URL.createObjectURL(new Blob([calendarFile(r, place, title)], { type: 'text/calendar' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'eclipse.ics' })
    document.body.append(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
    setMsg('Calendar file downloaded')
  }
  const isSaved = saved.has(place)
  return (
    <div className="actions">
      <button className="btn btn-main" onClick={() => saved.toggle(place)} aria-pressed={isSaved}>{isSaved ? 'Saved' : 'Save to compare'}</button>
      {r.visible && r.kind !== 'none' && <button className="btn" onClick={calendar}>Add to calendar</button>}
      <button className="btn" onClick={share}>Share</button>
      <span className="toast" role="status">{msg}</span>
    </div>
  )
}

// ── The view ────────────────────────────────────────────────────────────────

export default function PlaceView({ eclipse, place, nearest, saved, hotel, onHotel, onPlace, onClear, title }) {
  const r = useMemo(() => localCircumstances(eclipse, place.lat, place.lng), [eclipse.cat, place.lat, place.lng])
  const odds = useSkyOdds(eclipse, place)
  const [more, setMore] = useState(false)      // the live widgets only run while open
  const near = nearest && { ...nearest, ring: eclipse.type?.[0] === 'A' }
  const seen = r.kind !== 'none' && r.visible
  const centerGain = near && r.duration ? localCircumstances(eclipse, near.center[1], near.center[0]).duration - r.duration : 0

  return (
    <article className="place">
      <SkyHero eclipse={eclipse} place={place}>
        <div className="hero-place">
          <h1>{place.name ?? 'Finding this place'}</h1>
          <button className="hero-close" onClick={onClear} aria-label="Clear this spot">
            <svg viewBox="0 0 20 20" className="icon"><path d="m5 5 10 10M15 5 5 15" /></svg>
          </button>
        </div>
        <p className="hero-big">{headline(r)}</p>
        <p className="hero-sub">{summary(r, place, near)}</p>
      </SkyHero>

      {seen && <Phases r={r} place={place} />}
      {seen && <p className="when">{longDate(r.max.ms, place.tz)}, local time</p>}
      {seen && near && Math.abs(r.marginKm) < EDGE_KM && (
        <p className="notice"><strong>Too close to call.</strong> This is right on the edge of the path, and the moon's mountains blur the edge by a mile or so. Go at least {dist(8)} {compass(near.bearing)} to be sure.</p>
      )}
      {seen && moroccoChanged(r.max.ms, place.tz) && <p className="notice">Morocco dropped its extra hour in September 2026, so many guides still list times one hour too late.</p>}

      {near && !r.duration && (near.edgeKm < 2000
        ? <button className="btn btn-main btn-wide" onClick={() => {
            // Just inside the edge is barely total, so go most of the way to the middle
            const f = Math.min(1, (near.edgeKm + (near.centerKm - near.edgeKm) * 0.7) / near.centerKm)
            onPlace({ lng: place.lng + ((near.center[0] - place.lng + 540) % 360 - 180) * f, lat: place.lat + (near.center[1] - place.lat) * f, zoom: 7 })
          }}>Take me to the path</button>
        : <button className="btn btn-main btn-wide" onClick={onClear}>See where it's visible</button>)}

      <Actions r={r} eclipse={eclipse} place={place} saved={saved} title={title} />

      <dl className="facts">
        {seen && <SkyOdds eclipse={eclipse} place={place} odds={odds} />}
        {seen && r.maxVisible && <SunSpot r={r} place={place} />}
        {centerGain > 4 && (
          <Fact label="Center line" value={dist(near.centerKm)}>
            <p>That far {compass(near.bearing)}, it lasts {duration(r.duration + centerGain)}.{' '}
              <button className="link" onClick={() => onPlace({ lng: near.center[0], lat: near.center[1] })}>Show me</button></p>
          </Fact>
        )}
        {seen && (
          <Fact label="Eye safety">
            <p>{r.kind === 'total' && r.maxVisible
              ? `Eclipse glasses on, except between ${clockTimeSec(r.second.ms, place.tz)} and ${clockTimeSec(r.third.ms, place.tz)}.`
              : 'Keep eclipse glasses on the entire time. The sun is never fully covered here.'}</p>
          </Fact>
        )}
      </dl>

      <BetterSpots eclipse={eclipse} place={place} r={r} odds={odds} onPlace={onPlace} />
      <Hotels eclipse={eclipse} place={place} peakMs={r.max.ms} selected={hotel} onSelect={onHotel} />
      {saved.spots.length > 0 && <SpotTable eclipse={eclipse} saved={saved} current={place} onPlace={onPlace} />}

      <details className="block more" onToggle={e => setMore(e.currentTarget.open)}>
        <summary>More about this sky</summary>
        {more && <MoreSky place={place} />}
      </details>
    </article>
  )
}
