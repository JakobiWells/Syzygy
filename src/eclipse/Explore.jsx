import { useEffect, useState } from 'react'
import { useOverlays, OVERLAY_GROUPS } from './OverlaysContext'
import Satellites from './Satellites'
import EventsPanel from './LeftPanel'

const TABS = [['satellites', 'Satellites'], ['events', 'Sky events'], ['layers', 'Map layers']]

function Layers({ diagram, onDiagram }) {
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
      <fieldset>
        <legend>Diagrams</legend>
        <label className="switch"><span>Solar system</span><input type="checkbox" role="switch" checked={diagram} onChange={onDiagram} /></label>
      </fieldset>
    </div>
  )
}

/** Everything beyond planning one eclipse trip lives here, out of the way. */
export default function Explore({ open, onToggle, place, catalog, lunarCatalog, diagram, onDiagram, onTransitPaths, onFly, onPlace }) {
  const [tab, setTab] = useState('satellites')
  useEffect(() => {
    if (!open) return
    const esc = e => { if (e.key === 'Escape') onToggle() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [open])
  // On a phone the panel covers the map, so step aside to show the result
  const show = (...a) => { onFly(...a); if (matchMedia('(max-width: 760px)').matches) onToggle() }
  return (
    <>
      <button className="explore-btn" onClick={onToggle} aria-expanded={open}>{open ? 'Close' : 'Explore'}</button>
      {open && (
        <section className="explore" aria-label="Explore">
          <div className="tabs" role="tablist">
            {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          <div className="explore-scroll">
            {tab === 'satellites' && <Satellites place={place} onTransitPaths={onTransitPaths} onFly={show} onPlace={onPlace} />}
            {tab === 'events' && <EventsPanel catalog={catalog} lunarCatalog={lunarCatalog} />}
            {tab === 'layers' && <Layers diagram={diagram} onDiagram={onDiagram} />}
          </div>
        </section>
      )}
    </>
  )
}
