import { useRef, useState } from 'react'
import { AMENITIES, HAS, KINDS, NO_FILTERS, activeCount } from './hotelFilters'
import { duration } from './placeData'
import { imperial } from './units'

const REACH = imperial ? [[3, 4.83], [10, 16.1], [25, 0]] : [[5, 5], [15, 15], [40, 0]]

/**
 * Filters for places to stay. `count(filters)` says how many would match, so
 * every option shows what it would leave before it's tapped. `near` adds the
 * ones that need a chosen spot.
 */
export default function HotelFilters({ filters: f, onChange, count, longest, ring, near }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const close = () => { setOpen(false); setTimeout(() => box.current?.scrollIntoView({ block: 'start' })) }       // back up to the results
  const set = v => onChange({ ...f, ...v })
  const flip = (list, v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const active = activeCount(f)
  const Chip = ({ on, label, next }) => {
    const n = on ? null : count({ ...f, ...next })
    return <button className="chip" aria-pressed={on} disabled={n === 0} onClick={() => set(next)}>{label}{n != null && <span>{n.toLocaleString()}</span>}</button>
  }
  const Amenity = ([k, label]) => <Chip key={k} on={!!(f.has & HAS[k])} label={label} next={{ has: f.has ^ HAS[k] }} />
  // Handy cut-offs: whole or half minutes just under the longest here
  const step = longest > 240 ? 60 : longest > 90 ? 30 : 15
  const cuts = longest ? [2, 1, 0].map(i => (Math.floor(longest / step) - i) * step).filter(s => s > 0) : []

  return (
    <div className="filters" ref={box}>
      <div className="chips chips-row">
        <button className="chip chip-main" aria-expanded={open} aria-pressed={active > 0} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d="M3 6h14M6 10h8M8.500 14h3" /></svg>Filters{active > 0 && <span>{active}</span>}
        </button>
        {!open && AMENITIES.slice(0, 3).map(Amenity)}
        {!open && <Chip on={f.stars === 4} label="4 stars and up" next={{ stars: f.stars === 4 ? 0 : 4 }} />}
        {active > 0 && <button className="chip chip-clear" onClick={() => onChange(NO_FILTERS)}>Clear</button>}
      </div>
      {open && (
        <div className="filter-box">
          <fieldset><legend>Kind of place</legend><div className="chips">
            {KINDS.map(([k, label]) => <Chip key={k} on={f.kinds.includes(k)} label={label} next={{ kinds: flip(f.kinds, k) }} />)}
          </div></fieldset>
          <fieldset><legend>Stars, where known</legend><div className="chips">
            {[3, 4, 5].map(n => <Chip key={n} on={f.stars === n} label={n === 5 ? '5 stars' : `${n} and up`} next={{ stars: f.stars === n ? 0 : n }} />)}
          </div></fieldset>
          <fieldset><legend>Has, where known</legend><div className="chips">{AMENITIES.map(Amenity)}</div></fieldset>
          {cuts.length > 0 && <fieldset><legend>{ring ? 'Ring' : 'Totality'} lasts at least</legend><div className="chips">
            {cuts.map(s => <Chip key={s} on={f.seconds === s} label={duration(s)} next={{ seconds: f.seconds === s ? 0 : s }} />)}
          </div></fieldset>}
          {near && <fieldset><legend>Distance</legend><div className="chips">
            {REACH.map(([label, km]) => <Chip key={label} on={f.km === km} label={`${label} ${imperial ? 'miles' : 'km'}`} next={{ km }} />)}
          </div></fieldset>}
          {near && <fieldset><legend>The view</legend><div className="chips">
            <Chip on={f.path} label="In the path only" next={{ path: !f.path }} />
            <Chip on={f.sun} label="Hills don't block the sun" next={{ sun: !f.sun }} />
          </div></fieldset>}
          <button className="btn btn-main btn-wide" onClick={close}>Show {count(f).toLocaleString()} places</button>
        </div>
      )}
    </div>
  )
}
