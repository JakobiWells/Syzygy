import { useEffect, useRef, useState } from 'react'

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN

export default function SearchBox({ onPick, onLocate }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [active, setActive] = useState(0)
  const [state, setState] = useState('idle')       // idle | loading | empty | error
  const [open, setOpen] = useState(false)
  const [locating, setLocating] = useState(null)   // null | 'busy' | error text
  const box = useRef(null)
  const enterWhenReady = useRef(false)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) { setResults([]); setState('idle'); return }
    const ctrl = new AbortController()
    setState('loading')
    const id = setTimeout(async () => {
      try {
        // Typing exact coordinates works too
        const m = q.match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/)
        if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) {
          const f = { id: q, name: `${m[1]}, ${m[2]}`, context: 'Exact coordinates', lat: +m[1], lng: +m[2], exact: true }
          setResults([f]); setState('idle'); setOpen(true)
          return
        }
        const res = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json?access_token=${TOKEN}&limit=6&language=en&types=place,locality,district,region,poi,address`, { signal: ctrl.signal })
        if (!res.ok) throw new Error(res.status)
        const list = ((await res.json()).features ?? []).map(f => ({
          id: f.id, name: f.text_en ?? f.text, lat: f.center[1], lng: f.center[0],
          context: f.place_name.split(', ').slice(1).filter(p => p !== f.text).join(', '),
        }))
        setResults(list); setActive(0); setOpen(true); setState(list.length ? 'idle' : 'empty')
        if (enterWhenReady.current && list.length) pick(list[0])
      } catch (e) {
        if (e.name !== 'AbortError') { setResults([]); setState('error'); setOpen(true) }
      } finally { enterWhenReady.current = false }
    }, 220)
    return () => { clearTimeout(id); ctrl.abort() }
  }, [query])

  useEffect(() => {
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [])

  function pick(f) {
    onPick({ lat: f.lat, lng: f.lng, name: f.exact ? null : [f.name, f.context.split(', ').pop()].filter(Boolean).join(', ') })
    setQuery(''); setResults([]); setOpen(false)
    document.activeElement?.blur()
  }

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(results.length - 1, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'Enter') { e.preventDefault(); if (results[active] && state !== 'loading') pick(results[active]); else enterWhenReady.current = true }
  }

  function locate() {
    if (!navigator.geolocation) { setLocating('This browser can\'t share your location. Search for a town instead.'); return }
    setLocating('busy')
    navigator.geolocation.getCurrentPosition(
      p => { setLocating(null); onLocate({ lat: p.coords.latitude, lng: p.coords.longitude }) },
      () => setLocating('Location is blocked for this site. Allow it in your browser, or search for a town.'),
      { timeout: 10000 })
  }

  return (
    <div className="search" ref={box}>
      <div className="search-row">
        <svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4.5 4.5" /></svg>
        <input
          type="search" role="combobox" aria-expanded={open} aria-controls="search-results" aria-label="Search for a city, town or place"
          placeholder="Search a city, town or place" value={query} autoComplete="off" enterKeyHint="search"
          onChange={e => setQuery(e.target.value)} onKeyDown={onKey} onFocus={() => results.length && setOpen(true)}
        />
        <button className="icon-btn" onClick={locate} disabled={locating === 'busy'} title="Use my location" aria-label="Use my location">
          <svg viewBox="0 0 20 20" className={`icon${locating === 'busy' ? ' is-busy' : ''}`}><circle cx="10" cy="10" r="4.5" /><path d="M10 1.5v4M10 14.5v4M1.5 10h4M14.5 10h4" /></svg>
        </button>
      </div>
      {locating && locating !== 'busy' && <p className="note" role="status">{locating}</p>}
      {open && query.trim().length > 1 && (
        <ul className="search-results" id="search-results" role="listbox">
          {results.map((f, i) => (
            <li key={f.id} role="option" aria-selected={i === active}>
              <button className={i === active ? 'is-active' : ''} onPointerEnter={() => setActive(i)} onClick={() => pick(f)}>
                <strong>{f.name}</strong><span>{f.context}</span>
              </button>
            </li>
          ))}
          {state === 'empty' && <li className="note">Nothing by that name. Try a nearby city.</li>}
          {state === 'error' && <li className="note">Search isn't responding. You can also tap the map to pick a spot.</li>}
        </ul>
      )}
    </div>
  )
}
