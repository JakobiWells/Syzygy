import { useEffect, useMemo, useRef, useState } from 'react'
import { useSimTime } from './TimeContext'
import { localCircumstances, getPath } from '../eclipse/localEclipse'
import { daylight } from '../eclipse/skyFrame'
import { clockTime, clockTimeSec, shortDate } from '../eclipse/placeData'

const SPEEDS = [[1, 'Real time'], [60, '1 minute per second'], [300, '5 minutes per second'], [1200, '20 minutes per second'], [86400, '1 day per second']]
const pad = n => String(n).padStart(2, '0')

export default function TimeDock({ event, place, eclipse, day }) {
  const { simTime, setSimTime, isPlaying, play, pause, speed, setSpeed, resetToNow } = useSimTime()
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const now = +simTime

  // The stretch of time worth scrubbing: a whole day for the shade map, the
  // eclipse as seen from the chosen spot, or the shadow's whole trip across Earth
  const today = day ? Math.floor((now + day.lng * 240000) / 86400000) : null
  const span = useMemo(() => {
    if (!event) return null
    if (day) {
      const sun = daylight(now, day.lat, day.lng), start = today * 86400000 - day.lng * 240000
      const r = eclipse && place && localCircumstances(eclipse, place.lat, place.lng)
      const marks = [r?.second?.ms, r?.third?.ms].filter(ms => ms > start && ms < start + 86400000)
      return sun ? { from: sun.rise - 600000, to: sun.set + 600000, marks, sun } : { from: start, to: start + 86399000, marks }
    }
    if (eclipse && place) {
      const r = localCircumstances(eclipse, place.lat, place.lng)
      if (r.start) return { from: r.start.ms - 300000, to: r.end.ms + 300000, marks: [r.second?.ms, r.third?.ms].filter(Boolean) }
    }
    const p = eclipse && getPath(eclipse)
    if (p) return { from: p.startMs - 600000, to: p.endMs + 600000, marks: [] }
    const half = Math.max(3 * 3600000, (event.endMs - event.startMs) / 2)
    return { from: event.peakMs - half, to: event.peakMs + half, marks: [] }
  }, [event?.id, eclipse?.cat, place?.lat, place?.lng, today, day?.lat.toFixed(1), day?.lng.toFixed(1)])

  useEffect(() => { if (event) setSpeed(day ? 1200 : 300) }, [event?.id, !day])
  useEffect(() => {          // stop at the end instead of running into next week
    if (isPlaying && span && speed > 1 && speed < 86400 && now >= span.to && now < span.to + speed * 1000) { pause(); setSimTime(new Date(span.to)) }
  }, [now])
  useEffect(() => {
    if (!open) return
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  if (!event || !span) return null
  const tz = place?.tz ?? day?.tz ?? 'UTC'
  const outside = now < span.from || now > span.to
  const frac = ms => `${Math.max(0, Math.min(1, (ms - span.from) / (span.to - span.from))) * 100}%`
  const toggle = () => {
    if (isPlaying) { pause(); return }
    if (outside || now >= span.to - 1000) setSimTime(new Date(span.from))
    if (speed === 1) setSpeed(300)
    play()
  }
  const d = simTime
  const input = `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`

  return (
    <div className="dock" ref={box}>
      <button className="dock-play" onClick={toggle} aria-label={isPlaying ? 'Pause' : 'Play the eclipse'}>
        <svg viewBox="0 0 20 20">{isPlaying ? <path d="M6 4h3v12H6zM11 4h3v12h-3z" /> : <path d="M6 3.5v13l10.5-6.5z" />}</svg>
      </button>
      <div className="dock-range">
        {span.marks.length === 2 && <i className="dock-total" style={{ left: frac(span.marks[0]), right: `calc(100% - ${frac(span.marks[1])})` }} />}
        <input
          type="range" min={span.from} max={span.to} step={1000} value={Math.max(span.from, Math.min(span.to, now))}
          aria-label="Time" aria-valuetext={clockTimeSec(now, tz)} className={outside ? 'is-outside' : ''}
          onChange={e => { pause(); setSimTime(new Date(+e.target.value)) }}
        />
        {span.sun && <div className="dock-ends" aria-hidden="true"><span><b>Sunrise </b>{clockTime(span.sun.rise, tz)}</span><span><b>Sunset </b>{clockTime(span.sun.set, tz)}</span></div>}
      </div>
      <button className="dock-time" onClick={() => setOpen(o => !o)} aria-expanded={open} title="Clock settings">
        <strong>{(speed <= 60 || !isPlaying ? clockTimeSec : clockTime)(now, tz)}</strong>
        <span>{shortDate(now, tz)}{tz === 'UTC' ? ', UTC' : ''}</span>
      </button>
      {open && (
        <div className="dock-menu">
          <label>Date and time (UTC)
            <input type="datetime-local" defaultValue={input} onChange={e => { const t = Date.parse(e.target.value + 'Z'); if (isFinite(t)) { pause(); setSimTime(new Date(t)) } }} />
          </label>
          <label>Playback speed
            <select value={SPEEDS.some(s => s[0] === speed) ? speed : 300} onChange={e => setSpeed(+e.target.value)}>
              {SPEEDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <div className="actions">
            <button className="btn" onClick={() => { resetToNow(); setOpen(false) }}>Go to now</button>
            <button className="btn" onClick={() => { pause(); setSimTime(new Date(event.peakMs)); setSpeed(300); setOpen(false) }}>Back to the event</button>
          </div>
        </div>
      )}
    </div>
  )
}
