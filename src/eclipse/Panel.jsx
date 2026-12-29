import { useEffect, useMemo, useRef, useState } from 'react'
import * as A from 'astronomy-engine'
import Logo from '../components/Logo'
import SearchBox from './SearchBox'
import EclipsePicker, { eventLabel } from './EclipsePicker'
import PlaceView, { Fact } from './PlaceView'
import SpotTable from './SpotTable'
import { loadCities, duration, useSavedSpots, clockTime, longDate } from './placeData'
import { placeEcef, axes, altAz, bodyEcef, sub, compass } from './skyFrame'
import { descriptionFor } from './LeftPanel'
import { getElements } from './localEclipse'
import { FEATURED } from './featured'

/** What to show before a spot is picked: where the good places are. */
function StartView({ eclipse, event, saved, onPlace }) {
  const [cities, setCities] = useState([])
  const [sort, setSort] = useState('best')
  const [count, setCount] = useState(8)
  useEffect(() => { let on = true; setCities([]); setCount(8); loadCities(eclipse.cat).then(c => on && setCities(c)); return () => { on = false } }, [eclipse.cat])

  const list = useMemo(() => {
    const top = Math.max(1, ...cities.map(c => c.seconds))
    const score = {
      best: c => (c.seconds / top) * 45 + (c.clear ?? 40) * 0.55,
      long: c => c.seconds,
      big: c => c.pop,
    }[sort]
    // One per area, always its largest city, so the names are ones people know
    const out = []
    for (const c of cities) {               // already sorted by population
      if (c.pop < 40000 && cities.length > 200) break
      if (out.every(o => Math.hypot(o.lat - c.lat, (o.lng - c.lng) * Math.cos(c.lat * Math.PI / 180)) > 0.7)) out.push(c)
    }
    return out.sort((a, b) => score(b) - score(a)).slice(0, 60)
  }, [cities, sort])

  const type = eclipse.type?.[0]
  const what = type === 'A' ? 'the ring of fire' : type === 'P' ? 'a partial eclipse' : 'totality'
  const old = getElements(eclipse).greatestMs < Date.UTC(1500, 0, 1)
  return (
    <div className="start">
      <h1>Where will you watch from?</h1>
      <p>Search for a place or tap the map. You'll get exact times, how long {what} lasts there, and the odds of a clear sky.</p>
      {old && <p className="muted">Paths this far back are approximate. Nobody knows exactly how fast Earth was spinning then.</p>}
      {saved.spots.length > 0 && <SpotTable eclipse={eclipse} saved={saved} onPlace={onPlace} />}
      {cities.length > 0 && (
        <section className="block">
          <h3>Cities in the path</h3>
          <div className="segment" role="group" aria-label="Sort cities">
            {[['best', 'Best odds'], ['long', 'Longest'], ['big', 'Biggest']].map(([k, l]) => <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>)}
          </div>
          <ul className="spots">
            {list.slice(0, count).map(c => (
              <li key={`${c.name}${c.lat}`}>
                <button onClick={() => onPlace({ lat: c.lat, lng: c.lng, name: `${c.name}, ${c.country}` })}>
                  <strong>{c.name}</strong>
                  <span>{c.country}{c.clear != null ? `, clear ${c.clear}% of days` : ''}</span>
                  <b>{duration(c.seconds)}</b>
                </button>
              </li>
            ))}
          </ul>
          {count < list.length && <button className="text-btn" onClick={() => setCount(n => n + 12)}>Show more cities</button>}
        </section>
      )}
    </div>
  )
}

function LunarView({ eclipse, event, place, onClear }) {
  const e = useMemo(() => A.SearchLunarEclipse(new Date(event.peakMs - 3 * 86400000)), [event.id])
  const peak = +e.peak.date
  const row = (label, min) => (min > 0 ? [label, peak - min * 60000, peak + min * 60000] : null)
  const rows = [row('Total', e.sd_total), row('Partial', e.sd_partial), row('Penumbral', e.sd_penum)].filter(Boolean)
  const tz = place?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const moon = place && altAz(sub(bodyEcef.Moon(peak), placeEcef(place.lat, place.lng)), axes(place.lat, place.lng))
  return (
    <div className="start">
      <h1>{place ? place.name ?? 'Finding this place' : eventLabel(event)}</h1>
      {moon && <p className="lead">{moon.alt > 0 ? `Visible. The moon is ${Math.round(moon.alt)}° up in the ${compass(moon.az)} at the peak.` : 'Not visible at the peak. The moon is below the horizon here.'}</p>}
      {!place && <p>Search for a place or tap the map to see whether the moon is up there.</p>}
      <dl className="facts">
        <Fact label="Peak" value={clockTime(peak, tz)}><p>{longDate(peak, tz)}, {place ? 'local time' : 'your time'}</p></Fact>
        {rows.map(([l, a, b]) => <Fact key={l} label={l} value={`${Math.round((b - a) / 60000)} min`}><p>{clockTime(a, tz)} to {clockTime(b, tz)}</p></Fact>)}
      </dl>
      <p className="muted">Lunar eclipses are safe to watch without glasses.</p>
      {place && <button className="btn" onClick={onClear}>Clear this spot</button>}
    </div>
  )
}

function OtherEvent({ event }) {
  const d = descriptionFor(event)
  return (
    <div className="start">
      <h1>{event.title}</h1>
      <p className="lead">{event.dateLabel}</p>
      {d && <><h3>{d.title}</h3><p>{d.body}</p></>}
    </div>
  )
}

// ── Phone sheet: three heights, dragged or tapped ───────────────────────────

function useSheet(ref, dep) {
  const [snap, setSnap] = useState('half')
  useEffect(() => { setSnap('half'); ref.current?.querySelector('.panel-scroll')?.scrollTo(0, 0) }, [dep])
  const drag = useRef(null)
  const handlers = {
    onPointerDown(e) { drag.current = { y: e.clientY, h: ref.current.offsetHeight, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) },
    onPointerMove(e) {
      const d = drag.current
      if (!d) return
      const dy = d.y - e.clientY
      if (Math.abs(dy) > 5) d.moved = true
      if (d.moved) { ref.current.style.transition = 'none'; ref.current.style.height = `${Math.max(110, Math.min(window.innerHeight * 0.94, d.h + dy))}px` }
    },
    onPointerUp() {
      const d = drag.current
      drag.current = null
      if (!d) return
      const f = ref.current.offsetHeight / window.innerHeight
      ref.current.style.transition = ''
      ref.current.style.height = ''
      setSnap(d.moved ? (f > 0.72 ? 'full' : f > 0.33 ? 'half' : 'peek') : snap === 'half' ? 'full' : 'half')
    },
  }
  return [snap, setSnap, handlers]
}

export default function Panel({ event, eclipse, solar, place, nearest, catalog, lunarCatalog, hotel, onHotel, onPlace, onClear }) {
  const saved = useSavedSpots()
  const ref = useRef(null)
  const [snap, setSnap, handle] = useSheet(ref, `${event?.id}|${place?.lat}|${place?.lng}`)
  return (
    <aside ref={ref} className={`panel panel-${snap}`} aria-label="Eclipse details">
      <button className="grip" {...handle} aria-label={snap === 'full' ? 'Shrink details' : 'Expand details'}><i /></button>
      <header className="panel-head">
        <a href="/" className="brand" aria-label="Syzygy home"><Logo size={22} /><span>Syzygy</span></a>
        <EclipsePicker event={event} catalog={catalog} lunarCatalog={lunarCatalog} />
        <div onFocus={() => setSnap('full')}><SearchBox onPick={onPlace} onLocate={onPlace} /></div>
      </header>
      <div className="panel-scroll">
        {!event && <p className="muted pad">Loading eclipses</p>}
        {solar && place && <PlaceView key={`${solar.cat}|${place.lat}|${place.lng}`} eclipse={solar} place={place} nearest={nearest} saved={saved} hotel={hotel} onHotel={onHotel} onPlace={onPlace} onClear={onClear} title={eventLabel(event)} />}
        {solar && !place && <StartView eclipse={solar} event={event} saved={saved} onPlace={onPlace} />}
        {eclipse?.kind === 'lunar' && <LunarView eclipse={eclipse} event={event} place={place} onClear={onClear} />}
        {event && !eclipse && <OtherEvent event={event} />}
        <footer className="credits">
          {FEATURED.filter(f => f.cat === solar?.cat).map(f => <a key={f.cat} href={`/eclipse/${f.slug}`}>Every city in this path</a>)}
          Hotels: Overture Maps. Cloud records: NASA POWER. Cities: GeoNames.
        </footer>
      </div>
    </aside>
  )
}
