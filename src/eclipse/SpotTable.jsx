import { useEffect, useState } from 'react'
import { localCircumstances } from './localEclipse'
import { clockTime, duration, skyOdds, tzAt } from './placeData'

/** Saved spots side by side, for whichever eclipse is showing. */
export default function SpotTable({ eclipse, saved, current, onPlace }) {
  const [odds, setOdds] = useState({})
  useEffect(() => {
    let on = true
    saved.spots.forEach(s => skyOdds(eclipse, s.lat, s.lng).then(o => on && setOdds(m => ({ ...m, [`${eclipse.cat}|${s.lat}|${s.lng}`]: o?.clear ?? null }))))
    return () => { on = false }
  }, [eclipse.cat, saved.spots])
  const rows = saved.spots.map(s => {
    const r = localCircumstances(eclipse, s.lat, s.lng)
    const central = r.duration && r.maxVisible
    return { ...s, r, sort: central ? r.duration : r.visible ? r.obscuration - 1 : -2, central, clear: odds[`${eclipse.cat}|${s.lat}|${s.lng}`] }
  }).sort((a, b) => b.sort - a.sort)
  return (
    <section className="block">
      <h3>Your saved spots</h3>
      <table className="compare">
        <thead><tr><th scope="col">Spot</th><th scope="col">You see</th><th scope="col">Clear sky</th><th scope="col">At</th><th><span className="sr">Remove</span></th></tr></thead>
        <tbody>
          {rows.map(s => (
            <tr key={`${s.lat},${s.lng}`} className={current && Math.abs(s.lat - current.lat) < 0.002 && Math.abs(s.lng - current.lng) < 0.002 ? 'is-current' : ''}>
              <th scope="row"><button className="link" onClick={() => onPlace(s)}>{(s.name ?? 'Spot').split(',')[0]}</button></th>
              <td>{s.central ? <b>{duration(s.r.duration)}</b> : s.r.visible ? `${Math.floor(s.r.obscuration * 100)}%` : 'Nothing'}</td>
              <td>{s.clear == null ? '' : `${s.clear}%`}</td>
              <td>{s.r.visible ? clockTime(s.r.max.ms, tzAt(s.lat, s.lng)) : ''}</td>
              <td><button className="icon-btn" aria-label={`Remove ${s.name}`} onClick={() => saved.remove(s)}><svg viewBox="0 0 20 20" className="icon"><path d="m6 6 8 8M14 6l-8 8" /></svg></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 1 && <p className="muted">Save another spot to compare them.</p>}
    </section>
  )
}
