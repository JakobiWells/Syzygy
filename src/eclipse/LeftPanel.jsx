import { useState } from 'react'
import EclipseBrowser from './EclipseBrowser'
import MeteorShowerPanel from './MeteorShowers'
import PlanetaryTransitPanel, { ElongationPanel } from './PlanetaryTransits'
import ConjunctionsPanel, { OppositionsPanel } from './ConjunctionsPanel'
import MoonsPanel from './MoonsPanel'
import CometsPanel from './CometsPanel'
import { useEventPins } from './eventPins'
import { ECLIPSE_DESCRIPTIONS, TRANSIT_DESCRIPTIONS, METEOR_DESCRIPTIONS } from './eventDescriptions'

// ── Shared accordion section ───────────────────────────────────────────────

function Section({ title, children }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="lp-section">
      <button className="lp-section-toggle" onClick={() => setOpen(v => !v)}>
        <span className="lp-section-title">{title}</span>
        <span className={`lp-section-caret${open ? ' is-open' : ''}`}>▾</span>
      </button>
      {open && <div className="lp-section-body lp-section-body--flush">{children}</div>}
    </div>
  )
}

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function fmtPeakUTC(ms) {
  const d = new Date(ms)
  const pad = n => String(n).padStart(2, '0')
  const y = d.getUTCFullYear()
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${y < 0 ? `${-y} BCE` : y} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

// ── Description lookup for a focused pin ───────────────────────────────────

export function descriptionFor(evt) {
  if (!evt) return null
  switch (evt.kind) {
    case 'eclipse': {
      const e = evt.payload
      const key = e.kind === 'lunar' ? `${e.date}-lunar` : e.date
      return ECLIPSE_DESCRIPTIONS[key] ?? null
    }
    case 'transit': {
      const year = new Date(evt.payload.peak).getUTCFullYear()
      return TRANSIT_DESCRIPTIONS[`${evt.payload.planet.toLowerCase()}-${year}`] ?? null
    }
    case 'meteor':
      return METEOR_DESCRIPTIONS[evt.payload.shower.name] ?? null
    default:
      return null
  }
}

// ── Main component ─────────────────────────────────────────────────────────

export default function EventsPanel({ catalog, lunarCatalog }) {
  const { pins, focusId, focusPin, removePin, jumpTo, hiddenIds, toggleHidden } = useEventPins()

  return (
    <div className="events-panel">
      {/* ── Pinned events (each row is a dropdown; open = focused) ───── */}
      <div className="lp-pins">
        {pins.length === 0 && (
          <div className="lp-pins-empty">Nothing on the map yet. Add an event below.</div>
        )}
        {pins.map(p => {
          const hidden  = hiddenIds.has(p.id)
          const open    = p.id === focusId
          const desc    = open ? descriptionFor(p) : null
          return (
            <div key={p.id} className={`lp-pin${open ? ' is-focused' : ''}${hidden ? ' is-hidden' : ''}`}>
              <div
                className="lp-pin-row"
                onClick={() => focusPin(open ? null : p.id)}
              >
                <span className={`lp-pin-caret${open ? ' is-open' : ''}`}>▾</span>
                <span className="lp-pin-icon" style={p.iconColor ? { color: p.iconColor } : undefined}>{p.icon}</span>
                <span className="lp-pin-main">
                  <span className="lp-pin-title">{p.title}</span>
                  <span className="lp-pin-date">{p.dateLabel}</span>
                </span>
                <button
                  className={`lp-pin-btn lp-pin-eye${hidden ? ' is-off' : ''}`}
                  title={hidden ? 'Show on map' : 'Hide from map'}
                  onClick={e => { e.stopPropagation(); toggleHidden(p.id) }}
                ><svg viewBox="0 0 20 20" className="icon"><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" /><circle cx="10" cy="10" r="2.5" /></svg></button>
                <button
                  className="lp-pin-btn lp-pin-jump"
                  title="Jump the clock to this event"
                  onClick={e => { e.stopPropagation(); focusPin(p.id); jumpTo(p) }}
                ><svg viewBox="0 0 20 20" className="icon"><path d="M6 4v12l10-6z" /></svg></button>
                <button
                  className="lp-pin-btn lp-pin-remove"
                  title="Remove from map"
                  onClick={e => { e.stopPropagation(); removePin(p.id) }}
                ><svg viewBox="0 0 20 20" className="icon"><path d="m6 6 8 8M14 6l-8 8" /></svg></button>
              </div>
              {open && (
                <div className="lp-pin-body">
                  <div className="lp-pin-body-time">Peak {fmtPeakUTC(p.peakMs)}</div>
                  {desc && (
                    <>
                      <div className="lp-pin-body-title">{desc.title}</div>
                      <div className="lp-pin-body-text">{desc.body}</div>
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <h3>Add to the map</h3>
      <div className="lp-sections">
          <Section title="Another eclipse, to compare paths">
            <EclipseBrowser
              embedded
              catalog={catalog}
              loading={!catalog}
              lunarCatalog={lunarCatalog}
              lunarLoading={!lunarCatalog}
            />
          </Section>

          <Section title="Planets crossing the sun">
            <PlanetaryTransitPanel />
          </Section>

          <Section title="Best days for Mercury and Venus">
            <ElongationPanel />
          </Section>

          <Section title="Planets at their closest">
            <OppositionsPanel />
          </Section>

          <Section title="Planets behind the sun">
            <ConjunctionsPanel />
          </Section>

          <Section title="Meteor showers">
            <MeteorShowerPanel />
          </Section>

          <Section title="Full moons">
            <MoonsPanel />
          </Section>

          <Section title="Comets">
            <CometsPanel />
          </Section>
      </div>
    </div>
  )
}
