import { useEffect, useMemo, useRef, useState } from 'react'
import { useEventPins, toEvent, TYPE_NAMES } from './eventPins'
import { FEATURED } from './featured'
import EclipseBrowser from './EclipseBrowser'
import { useStays } from './placeData'

const KIND = { total: 'Total', annular: 'Ring of fire' }

export function eventLabel(evt) {
  if (evt?.kind !== 'eclipse') return evt?.title ?? 'Choose an eclipse'
  const e = evt.payload
  if (e.kind === 'lunar') return `${TYPE_NAMES[e.type?.[0]]} lunar eclipse`
  return { T: 'Total solar eclipse', A: 'Ring of fire eclipse', H: 'Hybrid solar eclipse', P: 'Partial solar eclipse' }[e.type?.[0]]
}

function Upcoming({ f, active, onPick }) {
  const stays = useStays(f.entry)
  return (
    <button className={`picker-row${active ? ' is-active' : ''}`} onClick={() => onPick(f.entry)}>
      <i className={`dot dot-${f.kind}`} />
      <span><strong>{f.name}</strong><span>{KIND[f.kind]}. {f.where}</span>{stays && <span>{stays.total.toLocaleString()} places to stay in the path</span>}</span>
    </button>
  )
}

export default function EclipsePicker({ event, catalog, lunarCatalog }) {
  const { showOnly } = useEventPins()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const box = useRef(null)

  useEffect(() => {
    if (!open) return
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    const esc = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  const today = new Date().toISOString().slice(0, 10)
  const soon = useMemo(() => FEATURED
    .map(f => ({ ...f, entry: catalog?.find(e => e.cat === f.cat) }))
    .filter(f => f.entry && f.entry.date >= today), [catalog])

  const choose = entry => { showOnly(toEvent('eclipse', entry)); setOpen(false); setAll(false) }
  const days = event ? Math.ceil((event.peakMs - Date.now()) / 86400000) : 0

  return (
    <div className="picker" ref={box}>
      <button className="picker-btn" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>
          <strong>{event?.dateLabel ?? 'Loading eclipses'}</strong>
          <span>{eventLabel(event)}{days > 0 && days < 1500 ? `, ${days} days away` : ''}</span>
        </span>
        <svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d="m5 7.5 5 5 5-5" /></svg>
      </button>
      {open && (
        <div className="picker-menu">
          {!all && soon.map(f => <Upcoming key={f.cat} f={f} active={event?.id === `se-${f.cat}`} onPick={choose} />)}
          {!all && <button className="text-btn" onClick={() => setAll(true)}>Browse every eclipse, past and future</button>}
          {all && (
            <>
              <button className="text-btn" onClick={() => setAll(false)}>Back to upcoming</button>
              <EclipseBrowser embedded catalog={catalog} loading={!catalog} lunarCatalog={lunarCatalog} lunarLoading={!lunarCatalog} onPick={choose} />
            </>
          )}
        </div>
      )}
    </div>
  )
}
