import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as A from 'astronomy-engine'
import Logo from '../components/Logo'
import SearchBox from './SearchBox'
import EclipsePicker, { eventLabel } from './EclipsePicker'
import PlaceView, { Fact } from './PlaceView'
import SpotTable from './SpotTable'
import { PopularStays } from './Hotels'
import HotelView from './HotelView'
import { loadCities, useStays, duration, useSavedSpots, clockTime, longDate } from './placeData'
import { placeEcef, axes, altAz, bodyEcef, sub, compass } from './skyFrame'
import { descriptionFor } from './LeftPanel'
import { getElements } from './localEclipse'
import { FEATURED } from './featured'

const MORE = [
  ['sky', 'Sky view', 'Sun, moon and planets over the real hills', 'M2 14.500h16M5 14.500a5 5 0 0 1 10 0M10 3v3M3.500 6.500l2 2M16.500 6.500l-2 2'],
  ['system', 'Solar system', 'Where the planets are, and why eclipses happen', 'M10 8.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3M2 10c0-2 3.600-3.600 8-3.600s8 1.600 8 3.600-3.600 3.600-8 3.600S2 12 2 10M15.500 5.500h.01'],
  ['shade', 'Shade map', 'Where hills and buildings block the sun', 'M2 16 8 6l3.500 5.500L13.500 9 18 16zM15 4.500h.01'],
  ['satellites', 'Space station', 'When it crosses the sun or moon near you', 'M8 8l4 4M7 9l4-4 0 0 2 2-4 4zM3 7l4-4M4 10l-2-2 4-4 2 2M12 14l4-4 2 2-4 4z'],
  ['events', 'Sky events', 'Meteor showers, conjunctions, full moons', 'M17 3 9 11M13 3 9 7M17 7l-4 4M6 12l1 2 2 1-2 1-1 2-1-2-2-1 2-1z'],
]

/** The rest of the site, where people will actually see it. */
export function More({ onExplore }) {
  return (
    <section className="block">
      <h3>More to explore</h3>
      <ul className="more-list">
        {MORE.map(([k, title, text, d]) => (
          <li key={k}><button onClick={() => onExplore(k)}><svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d={d} /></svg><span><strong>{title}</strong><span>{text}</span></span></button></li>
        ))}
      </ul>
    </section>
  )
}

/** What to show before a spot is picked: where the good places are. */
function StartView({ eclipse, saved, filters, onFilters, onHotel, onPlace, onExplore }) {
  const stays = useStays(eclipse)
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

  const rooms = c => stays?.towns.find(t => t.name === c.name && Math.abs(t.lat - c.lat) < 0.01)?.n

  const type = eclipse.type?.[0]
  const what = type === 'A' ? 'the ring of fire' : type === 'P' ? 'a partial eclipse' : 'totality'
  const old = getElements(eclipse).greatestMs < Date.UTC(1500, 0, 1)
  return (
    <div className="start">
      <h1>Where will you watch from?</h1>
      <p>Search for a place or tap the map. You'll get exact times, how long {what} lasts there, the odds of a clear sky{stays ? ', and every hotel nearby' : ''}.</p>
      {old && <p className="muted">Paths this far back are approximate. Nobody knows exactly how fast Earth was spinning then.</p>}
      {saved.spots.length > 0 && <SpotTable eclipse={eclipse} saved={saved} onPlace={onPlace} />}
      {stays && <PopularStays eclipse={eclipse} stays={stays} filters={filters} onFilters={onFilters} onSelect={onHotel} onPlace={onPlace} />}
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
                  <span>{c.country}{c.clear != null ? `, clear ${c.clear}% of days` : ''}{rooms(c) ? `, ${rooms(c).toLocaleString()} places to stay` : ''}</span>
                  <b>{duration(c.seconds)}</b>
                </button>
              </li>
            ))}
          </ul>
          {count < list.length && <button className="text-btn" onClick={() => setCount(n => n + 12)}>Show more cities</button>}
        </section>
      )}
      <More onExplore={onExplore} />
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

export default function Panel({ event, eclipse, solar, place, nearest, catalog, lunarCatalog, hotel, onHotel, filters, onFilters, onList, onPlace, onClear, onShade, onExplore, peek }) {
  const saved = useSavedSpots()
  const ref = useRef(null)
  const [snap, setSnap, handle] = useSheet(ref, `${event?.id}|${place?.lat}|${place?.lng}`)
  useEffect(() => { if (peek) setSnap('peek') }, [peek])

  // A hotel's page covers the list, and going back returns to the same spot in it
  const kept = useRef(0), open = !!(hotel && solar)
  useLayoutEffect(() => {
    const box = ref.current.querySelector('.panel-scroll')
    if (open) { box.scrollTo(0, 0); setSnap(s => (s === 'peek' ? 'half' : s)) } else box.scrollTo(0, kept.current)
  }, [open, hotel?.id])
  const pick = h => { if (!hotel) kept.current = ref.current.querySelector('.panel-scroll').scrollTop; onHotel(h) }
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
        {open && <HotelView hotel={hotel} eclipse={solar} place={place} saved={saved} onBack={() => onHotel(null)} onShade={onShade} onExplore={onExplore} />}
        <div hidden={open}>
        {solar && place && <PlaceView key={`${solar.cat}|${place.lat}|${place.lng}`} eclipse={solar} place={place} nearest={nearest} saved={saved} filters={filters} onFilters={onFilters} onList={onList} onHotel={pick} onPlace={onPlace} onClear={onClear} onShade={onShade} onExplore={onExplore} title={eventLabel(event)} />}
        {solar && !place && <StartView eclipse={solar} saved={saved} filters={filters} onFilters={onFilters} onHotel={pick} onPlace={onPlace} onExplore={onExplore} />}
        {eclipse?.kind === 'lunar' && <LunarView eclipse={eclipse} event={event} place={place} onClear={onClear} />}
        {event && !eclipse && <OtherEvent event={event} />}
        {event && (place || !solar) && <More onExplore={onExplore} />}
        <footer className="credits">
          {FEATURED.filter(f => f.cat === solar?.cat).map(f => <a key={f.cat} href={`/eclipse/${f.slug}`}>Every city in this path</a>)}
          Hotels: Overture Maps, with details © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Cloud records: NASA POWER. Cities: GeoNames. Elevation: AWS Terrain Tiles. Stars: d3-celestial.
        </footer>
        </div>
      </div>
    </aside>
  )
}
