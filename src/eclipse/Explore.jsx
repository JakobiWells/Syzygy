import { useEffect } from 'react'
import { useOverlays, OVERLAY_GROUPS } from './OverlaysContext'
import Satellites from './Satellites'
import EventsPanel from './LeftPanel'

const TABS = [['satellites', 'Satellites'], ['events', 'Sky events'], ['layers', 'Map layers']]

function Layers() {
  const { overlays, toggleOverlay, projection, setProjection } = useOverlays()
  return (
    <div className="layers">
      <div className="segment" role="group" aria-label="Map shape">
        <button aria-pressed={projection === 'globe'} onClick={() => setProjection('globe')}>Globe</button>
        <button aria-pressed={projection !== 'globe'} onClick={() => setProjection('mercator')}>Flat map</button>
      </div>
      {OVERLAY_GROUPS.map(g => (
        <fieldset key={g.id}>
          <legend>{g.label}</legend>
          {g.items.map(i => (
            <label key={i.key} className="switch">
              <span>{i.label}</span>
              <input type="checkbox" role="switch" checked={!!overlays[i.key]} onChange={() => toggleOverlay(i.key)} />
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  )
}

export function ExploreButton({ open, onClick }) {
  return (
    <button className="explore-btn" onClick={onClick} aria-expanded={open}>
      <svg viewBox="0 0 20 20" className="icon" aria-hidden="true">{open ? <path d="m5 5 10 10M15 5 5 15" /> : <path d="M10 2v3M10 15v3M2 10h3M15 10h3M10 7l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" />}</svg>
      <span><strong>{open ? 'Close' : 'Explore'}</strong>{!open && <span>Space stations, meteors, map layers</span>}</span>
    </button>
  )
}

/** Everything beyond planning one eclipse trip lives here. */
export default function Explore({ tab, onTab, place, catalog, lunarCatalog, onTransitPaths, onFly, onPlace }) {
  useEffect(() => {
    if (!tab) return
    const esc = e => { if (e.key === 'Escape') onTab(null) }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [!tab])
  if (!tab) return null
  // On a phone the panel covers the map, so step aside to show the result
  const show = (...a) => { onFly(...a); if (matchMedia('(max-width: 760px)').matches) onTab(null) }
  return (
    <section className="explore" aria-label="Explore">
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>{l}</button>)}
      </div>
      <div className="explore-scroll">
        {tab === 'satellites' && <Satellites place={place} onTransitPaths={onTransitPaths} onFly={show} onPlace={onPlace} />}
        {tab === 'events' && <EventsPanel catalog={catalog} lunarCatalog={lunarCatalog} />}
        {tab === 'layers' && <Layers />}
      </div>
    </section>
  )
}
