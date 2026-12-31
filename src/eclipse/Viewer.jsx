import { useEffect, useState } from 'react'
import SkyViewer from './SkyViewer'
import SolarSystem from './SolarSystem'
import ErrorBoundary from '../components/ErrorBoundary'
import { tzAt } from './placeData'

const Icon = ({ d }) => <svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d={d} /></svg>

/**
 * Bottom-right corner of the map: the sky from the chosen spot, and the solar
 * system, both on the same clock as the map. A small card on a computer, a live
 * thumbnail on a phone, and either opens up to fill the map.
 */
export default function Viewer({ place, eclipse, state, onState, tab, onTab, dock }) {
  // Before a spot is picked, show the sky from where the eclipse lasts longest
  const g = eclipse?.greatest
  const spot = place ?? (g ? { lat: g[1], lng: g[0], tz: tzAt(g[1], g[0]) } : null)
  const [phone, setPhone] = useState(() => matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const m = matchMedia('(max-width: 760px)'), on = () => setPhone(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  useEffect(() => {
    if (state !== 'full') return
    const esc = e => { if (e.key === 'Escape') onState(phone ? 'closed' : 'card') }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [state, phone])

  const size = phone && state === 'card' ? 'closed' : state
  if (size === 'closed') {
    return (
      <button className="viewer-open" onClick={() => onState(phone ? 'full' : 'card')}>
        {phone && spot ? <ErrorBoundary name="Sky"><SkyViewer place={spot} eclipse={eclipse} mode="thumb" /></ErrorBoundary> : <Icon d="M2 14.500h16M5 14.500a5 5 0 0 1 10 0M10 3v3M3.500 6.500l2 2M16.500 6.500l-2 2" />}
        <span>Sky view</span>
      </button>
    )
  }
  const full = size === 'full'
  return (
    <section className={`viewer viewer-${size}`} aria-label={tab === 'sky' ? 'Sky view' : 'Solar system'}>
      <header>
        <div className="segment" role="group" aria-label="Viewer">
          <button aria-pressed={tab === 'sky'} onClick={() => onTab('sky')}>Sky view</button>
          <button aria-pressed={tab === 'system'} onClick={() => onTab('system')}>Solar system</button>
        </div>
        {!phone && <button className="icon-btn" onClick={() => onState(full ? 'card' : 'full')} aria-label={full ? 'Make smaller' : 'Make larger'}><Icon d={full ? 'M8 3v5H3M12 17v-5h5M8 8 3 3M12 12l5 5' : 'M12 3h5v5M8 17H3v-5M17 3l-6 6M3 17l6-6'} /></button>}
        <button className="icon-btn" onClick={() => onState('closed')} aria-label="Close"><Icon d="m5 5 10 10M15 5 5 15" /></button>
      </header>
      {(full || !place) && tab === 'sky' && spot && <p className="viewer-where">{place ? place.name : 'From where the eclipse lasts longest. Pick a place to see its sky.'}</p>}
      <ErrorBoundary name={tab === 'sky' ? 'Sky view' : 'Solar system'}>
        {tab === 'system' ? <SolarSystem place={place} mode={size} />
          : spot ? <SkyViewer place={spot} eclipse={eclipse} mode={size} />
            : <p className="pad muted">Search for a place or tap the map to see its sky.</p>}
      </ErrorBoundary>
      {full && dock}
    </section>
  )
}
