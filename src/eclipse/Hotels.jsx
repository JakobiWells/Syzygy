import { useEffect, useMemo, useState } from 'react'
import { hotelsNear, bookingUrl, duration, tzAt } from './placeData'
import { localCircumstances } from './localEclipse'
import { sunClears } from './terrain'
import { matches, countIn, activeCount } from './hotelFilters'
import HotelFilters from './HotelFilters'
import { dist, imperial } from './units'

const REACH_KM = imperial ? 40.2 : 40        // 25 miles
const PAGE = 8
const inside = h => h.seconds > 0 && !h.edge

export const SeenTag = ({ seconds, edge, ring }) => (edge
  ? <span className="tag">On the edge</span>
  : seconds ? <span className="tag tag-in">{duration(seconds)}{ring ? ' ring' : ''}</span>
    : <span className="tag">Outside the path</span>)

/** One line in a list of hotels. Tapping it opens the hotel's page. */
function Row({ hotel: h, note, ring, onSelect }) {
  const extras = [h.stars ? `${h.stars} star ${h.type === 'B&B' ? h.type : h.type.toLowerCase()}` : h.type, h.flags & 2 ? 'pool' : '', h.flags & 64 ? 'near a beach' : ''].filter(Boolean).join(', ')
  return (
    <li>
      <button onClick={() => onSelect(h)}>
        <strong>{h.name}</strong>
        <span>{note ? `${note}. ` : ''}{extras[0].toUpperCase() + extras.slice(1)}</span>
        <SeenTag seconds={h.seconds} edge={h.edge} ring={ring} />
      </button>
    </li>
  )
}

/** For the opening screen: the whole path at once. */
export function PopularStays({ eclipse, stays, filters, onFilters, onSelect, onPlace }) {
  const [count, setCount] = useState(4)
  const ring = eclipse.type?.[0] === 'A'
  const active = activeCount(filters) > 0
  const total = f => stays.towns.reduce((n, t) => n + countIn(t, f), 0)
  const shown = total(filters)
  const picks = stays.popular.filter(h => matches(h, filters))
  const towns = useMemo(() => (active ? stays.towns.map(t => ({ ...t, n: countIn(t, filters) })).filter(t => t.name && t.n).sort((a, b) => b.n - a.n).slice(0, 6) : []), [stays, filters])
  return (
    <section className="block stays">
      <h3>Places to stay</h3>
      <p className="muted">{active ? `${shown.toLocaleString()} of ${stays.total.toLocaleString()} in the path match.` : `${stays.total.toLocaleString()} in the path, all of them with ${ring ? 'the full ring' : 'totality'}. Some well-known ones:`}</p>
      <HotelFilters filters={filters} onChange={onFilters} count={total} longest={Math.max(...stays.towns.map(t => t.seconds))} ring={ring} />
      {towns.length > 0 && (
        <ul className="spots">
          {towns.map(t => (
            <li key={`${t.name}${t.lat}`}><button onClick={() => onPlace({ lat: t.lat, lng: t.lng, name: `${t.name}, ${t.country}`, zoom: 11 })}>
              <strong>{t.name}</strong><span>{t.country}, {t.n.toLocaleString()} that match</span><b>{duration(t.seconds)}</b>
            </button></li>
          ))}
        </ul>
      )}
      {active && picks.length > 0 && <h4>Well-known ones that match</h4>}
      <ul className="hotels">{picks.slice(0, count).map(h => <Row key={h.id} hotel={h} note={h.where} ring={ring} onSelect={onSelect} />)}</ul>
      {count < picks.length && <button className="text-btn" onClick={() => setCount(c => c + 8)}>Show more hotels</button>}
    </section>
  )
}

const cleared = new Map()          // eclipse -> hotel id -> whether the hills leave the sun in view

/** Works out which hotels can see past the hills, only once someone asks. */
export function useSunny(eclipse, list, wanted) {
  const [, redraw] = useState(0)
  if (!cleared.has(eclipse?.cat)) cleared.set(eclipse?.cat, new Map())
  const known = cleared.get(eclipse?.cat)
  useEffect(() => {
    if (!wanted || !list?.length) return
    let on = true
    const todo = list.filter(h => !known.has(h.id)).map(h => { const { alt, az } = localCircumstances(eclipse, h.lat, h.lng).max; return { id: h.id, lat: h.lat, lng: h.lng, alt, az } })
    if (todo.length) sunClears(todo, known).then(() => on && redraw(n => n + 1))
    return () => { on = false }
  }, [wanted, list, eclipse?.cat])
  return { known, ready: !wanted || !list || list.every(h => known.has(h.id)) }
}

/** Every place to stay nearby. */
export default function Hotels({ eclipse, place, peakMs, filters, onFilters, onSelect, onList }) {
  const [list, setList] = useState(null)
  const [sort, setSort] = useState('view')
  const [count, setCount] = useState(PAGE)
  useEffect(() => {
    let on = true
    setList(null); setCount(PAGE)
    hotelsNear(eclipse, place.lat, place.lng, REACH_KM).then(l => on && setList(l))
    return () => { on = false }
  }, [eclipse.cat, place.lat, place.lng])
  const sunny = useSunny(eclipse, list, filters.sun)
  useEffect(() => { onList(filters.sun && sunny.ready ? sunny.known : null) }, [filters.sun, sunny.ready])
  useEffect(() => setCount(PAGE), [filters, sort])

  const sorted = useMemo(() => {
    const l = (list ?? []).filter(h => matches(h, filters, sunny.known))
    if (sort === 'near') return l
    if (sort === 'long') return l.sort((a, b) => b.seconds - a.seconds || a.km - b.km)
    if (sort === 'stars') return l.sort((a, b) => b.stars - a.stars || inside(b) - inside(a) || a.km - b.km)
    return l.sort((a, b) => inside(b) - inside(a) || a.km - b.km)
  }, [list, sort, filters, sunny.ready])

  const inPath = list?.filter(inside).length ?? 0
  const ring = eclipse.type?.[0] === 'A'
  const active = activeCount(filters) > 0

  if (list && !list.length) {
    return (
      <section className="block">
        <h3>Places to stay</h3>
        <p className="muted">No hotels on record within {dist(REACH_KM)}.</p>
        <a className="btn" href={bookingUrl({ city: place.name, eclipseMs: peakMs, tz: place.tz })} target="_blank" rel="noopener noreferrer">Search near {place.name?.split(',')[0] ?? 'here'}</a>
      </section>
    )
  }
  return (
    <section className="block">
      <h3>Places to stay</h3>
      {!list && <p className="muted">Loading hotels</p>}
      {list && (
        <>
          <p className="muted">
            {active ? `${sorted.length.toLocaleString()} of ${list.length.toLocaleString()} within ${dist(REACH_KM)} match.${sunny.ready ? '' : ' Checking the hills.'}`
              : `${list.length.toLocaleString()} within ${dist(REACH_KM)}. ${inPath === list.length ? 'All of them are in the path.' : inPath ? `${inPath.toLocaleString()} are in the path.` : 'None of them are in the path.'}`}
          </p>
          <HotelFilters
            filters={filters} onChange={onFilters} ring={ring} near
            count={f => list.reduce((n, h) => n + matches(h, f, sunny.known), 0)} longest={Math.max(0, ...list.filter(inside).map(h => h.seconds))}
          />
          <div className="segment" role="group" aria-label="Sort hotels">
            {[['view', 'In path first'], ['long', 'Longest'], ['near', 'Nearest'], ['stars', 'Stars']].map(([k, l]) => (
              <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>
            ))}
          </div>
          {!sorted.length && <p className="muted">Nothing here matches. Many hotels don't list their stars or amenities, so try removing one.</p>}
          <ul className="hotels">{sorted.slice(0, count).map(h => <Row key={h.id} hotel={h} note={`${dist(h.km)} away`} ring={ring} onSelect={onSelect} />)}</ul>
          {count < sorted.length && <button className="text-btn" onClick={() => setCount(c => c + 20)}>Show more places to stay</button>}
        </>
      )}
    </section>
  )
}
