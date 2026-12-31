import { useEffect, useMemo, useState } from 'react'
import { hotelsNear, bookingUrl, duration, tzAt } from './placeData'
import { localCircumstances } from './localEclipse'
import { dist, imperial } from './units'

const REACH_KM = imperial ? 40.2 : 40        // 25 miles
const PAGE = 8

export function HotelLinks({ hotel, city, peakMs, tz }) {
  return (
    <div className="hotel-links">
      <a className="btn btn-main" href={bookingUrl({ name: hotel.name, city, eclipseMs: peakMs, tz })} target="_blank" rel="noopener noreferrer">Check dates</a>
      {hotel.web && <a className="btn" href={`https://${hotel.web}`} target="_blank" rel="noopener noreferrer">Hotel website</a>}
      {hotel.phone && <a className="btn" href={`tel:${hotel.phone}`}>Call</a>}
    </div>
  )
}

export const SeenTag = ({ seconds, edge, ring }) => (edge
  ? <span className="tag">On the edge</span>
  : seconds ? <span className="tag tag-in">{duration(seconds)}{ring ? ' ring' : ''}</span>
    : <span className="tag">Outside the path</span>)

const inside = h => h.seconds > 0 && !h.edge

/** For the opening screen: well-known hotels along the whole path. */
export function PopularStays({ eclipse, stays, selected, onSelect, onPlace }) {
  const [count, setCount] = useState(4)
  const ring = eclipse.type?.[0] === 'A'
  return (
    <section className="block stays">
      <h3>Places to stay</h3>
      <p className="muted">{stays.total.toLocaleString()} in the path, all of them with {ring ? 'the full ring' : 'totality'}. Some well-known ones:</p>
      <ul className="hotels">
        {stays.popular.slice(0, count).map(h => {
          const tz = tzAt(h.lat, h.lng), open = selected?.id === h.id
          return (
            <li key={h.id} className={open ? 'is-open' : ''}>
              <button onClick={() => onSelect(open ? null : h)} aria-expanded={open}>
                <strong>{h.name}</strong>
                <span>{h.where}</span>
                <SeenTag seconds={h.seconds} edge={h.edge} ring={ring} />
              </button>
              {open && <HotelLinks hotel={h} city={h.where.split(',')[0]} peakMs={localCircumstances(eclipse, h.lat, h.lng).max.ms} tz={tz} />}
              {open && <button className="link stays-more" onClick={() => onPlace({ lat: h.lat, lng: h.lng, name: h.where, zoom: 11 })}>More hotels and exact times here</button>}
            </li>
          )
        })}
      </ul>
      {count < stays.popular.length && <button className="text-btn" onClick={() => setCount(c => c + 8)}>Show more hotels</button>}
    </section>
  )
}

/** Every place to stay nearby. In-path ones lead, but nothing is hidden. */
export default function Hotels({ eclipse, place, peakMs, selected, onSelect }) {
  const [list, setList] = useState(null)
  const [sort, setSort] = useState('view')
  const [count, setCount] = useState(PAGE)
  useEffect(() => {
    let on = true
    setList(null); setCount(PAGE)
    hotelsNear(eclipse, place.lat, place.lng, REACH_KM).then(l => on && setList(l))
    return () => { on = false }
  }, [eclipse.cat, place.lat, place.lng])

  const sorted = useMemo(() => {
    if (!list) return []
    if (sort === 'near') return list
    if (sort === 'long') return [...list].sort((a, b) => b.seconds - a.seconds || a.km - b.km)
    return [...list].sort((a, b) => inside(b) - inside(a) || a.km - b.km)
  }, [list, sort])

  const inPath = list?.filter(inside).length ?? 0
  const city = place.name?.split(',')[0]
  const ring = eclipse.type?.[0] === 'A'
  const shown = sorted.slice(0, count)
  const extra = selected && !shown.some(h => h.id === selected.id) ? [selected] : []

  if (list && !list.length) {
    return (
      <section className="block">
        <h3>Places to stay</h3>
        <p className="muted">No hotels on record within {dist(REACH_KM)}.</p>
        <a className="btn" href={bookingUrl({ city: place.name, eclipseMs: peakMs, tz: place.tz })} target="_blank" rel="noopener noreferrer">Search near {city ?? 'here'}</a>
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
            {list.length.toLocaleString()} within {dist(REACH_KM)}.{' '}
            {inPath === list.length ? 'All of them are in the path.' : inPath ? `${inPath.toLocaleString()} are in the path.` : 'None of them are in the path.'}
          </p>
          <div className="segment" role="group" aria-label="Sort hotels">
            {[['view', 'In path first'], ['long', ring ? 'Longest ring' : 'Longest totality'], ['near', 'Nearest']].map(([k, l]) => (
              <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>
            ))}
          </div>
          <ul className="hotels">
            {[...extra, ...shown].map(h => (
              <li key={h.id} className={selected?.id === h.id ? 'is-open' : ''}>
                <button onClick={() => onSelect(selected?.id === h.id ? null : h)} aria-expanded={selected?.id === h.id}>
                  <strong>{h.name}</strong>
                  <span>{h.type}{h.km != null ? `, ${dist(h.km)} away` : ''}</span>
                  <SeenTag seconds={h.seconds} edge={h.edge} ring={ring} />
                </button>
                {selected?.id === h.id && <HotelLinks hotel={h} city={city} peakMs={peakMs} tz={place.tz} />}
              </li>
            ))}
          </ul>
          {count < sorted.length && <button className="text-btn" onClick={() => setCount(c => c + 20)}>Show more places to stay</button>}
        </>
      )}
    </section>
  )
}
