import { useEffect, useMemo, useState } from 'react'
import { localCircumstances, distanceKm } from './localEclipse'
import { hotelDetails, bookingUrl, clockTime, clockTimeSec, duration, useSkyOdds, tzAt } from './placeData'
import { usePanorama, skyline } from './terrain'
import { compass } from './skyFrame'
import { HAS } from './hotelFilters'
import { Fact } from './PlaceView'
import { dist } from './units'

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN

/** A photo when OpenStreetMap links to a free one, otherwise the view from above. */
function Picture({ hotel: h, file }) {
  const [bad, setBad] = useState(false)
  if (file && !bad) {
    return (
      <figure className="hotel-pic">
        <img src={`https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=800`} alt={h.name} onError={() => setBad(true)} />
        <figcaption><a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`} target="_blank" rel="noopener noreferrer">Photo and credit on Wikimedia Commons</a></figcaption>
      </figure>
    )
  }
  if (!TOKEN) return null
  const at = `${h.lng},${h.lat}`
  return (
    <figure className="hotel-pic">
      <img src={`https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/static/pin-s+f2a100(${at})/${at},16.3,0/420x230@2x?access_token=${TOKEN}`} alt={`${h.name} from above`} />
    </figure>
  )
}

/** Everything known about one hotel, and what the eclipse looks like from it. */
export default function HotelView({ hotel: h, eclipse, place, saved, onBack, onShade, onExplore }) {
  const [more, setMore] = useState(null)
  useEffect(() => { let on = true; setMore(null); hotelDetails(h.id).then(d => on && setMore(d)); return () => { on = false } }, [h.id])
  const tz = useMemo(() => tzAt(h.lat, h.lng), [h.id])
  const r = useMemo(() => localCircumstances(eclipse, h.lat, h.lng), [h.id, eclipse.cat])
  const spot = useMemo(() => ({ lat: h.lat, lng: h.lng, tz, name: h.name }), [h.id])
  const odds = useSkyOdds(eclipse, spot)
  const pano = usePanorama(h.lat, h.lng)
  const hill = pano && Math.max(0, ...[-1, 0, 1].map(d => skyline(pano, r.max.az + d)))
  const d = more ?? {}, has = k => h.flags & HAS[k]
  const ring = r.kind === 'annular', city = (h.where ?? place?.name ?? '').split(',')[0]
  const km = place && distanceKm([place.lng, place.lat], [h.lng, h.lat])

  const offers = [
    has('pool') && 'Pool on site or next to it',
    d.b != null ? `Beach ${dist(d.b / 1000)} away` : has('beach') && 'Near a beach',
    has('wifi') && (d.wf ? 'Free Wi-Fi' : 'Wi-Fi'), has('cool') && 'Air conditioning', has('breakfast') && 'Breakfast', has('food') && 'Restaurant or bar',
    has('parking') && 'Parking', has('pets') && 'Pets allowed', has('access') && (d.wl ? 'Some wheelchair access' : 'Wheelchair access'),
    d.r && `${d.r} rooms`, d.l && `${d.l} floors`,
  ].filter(Boolean)
  const search = encodeURIComponent([h.name, d.a ?? city].filter(Boolean).join(', '))

  return (
    <article className="hotel">
      <button className="back" onClick={onBack}><svg viewBox="0 0 20 20" className="icon" aria-hidden="true"><path d="m12 4-6 6 6 6" /></svg>All places to stay</button>
      {more && <Picture key={h.id} hotel={h} file={d.m} />}
      <h1>{h.name}</h1>
      <p className="hotel-kind">{h.stars > 0 && <span className="stars" role="img" aria-label={`${h.stars} stars`}>{'★'.repeat(h.stars)}</span>}{h.type}{km > 0.1 && place?.name ? `, ${dist(km)} from ${place.name.split(',')[0]}` : ''}</p>
      {d.a && <p className="muted">{d.a}</p>}
      {d.d && <p>{d.d}</p>}

      <div className="actions">
        <a className="btn btn-main" href={bookingUrl({ name: h.name, city, eclipseMs: r.max.ms, tz })} target="_blank" rel="noopener noreferrer">Prices and dates</a>
        <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${search}`} target="_blank" rel="noopener noreferrer">Photos and reviews</a>
        {h.web && <a className="btn" href={`https://${h.web}`} target="_blank" rel="noopener noreferrer">Website</a>}
        {h.phone && <a className="btn" href={`tel:${h.phone.replace(/[^\d+]/g, '')}`}>Call</a>}
        <a className="btn" href={`https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lng}`} target="_blank" rel="noopener noreferrer">Directions</a>
        <button className="btn" aria-pressed={saved.has(spot)} onClick={() => saved.toggle(spot)}>{saved.has(spot) ? 'Saved' : 'Save to compare'}</button>
      </div>

      {offers.length > 0 && <ul className="offers">{offers.map(o => <li key={o}>{o}</li>)}</ul>}
      {(d.in || d.out) && <p className="muted">{d.in && `Check-in from ${d.in}. `}{d.out && `Check-out by ${d.out}.`}</p>}

      <h3>The eclipse from here</h3>
      <dl className="facts">
        {h.edge ? <Fact label="You'd see" value="Too close to call"><p>It's right on the edge of the path. A few miles inside is safer.</p></Fact>
          : r.duration && r.maxVisible
            ? <Fact label={ring ? 'Ring' : 'Totality'} value={duration(r.duration, true)}><p>From {clockTimeSec(r.second.ms, tz)} to {clockTimeSec(r.third.ms, tz)}, local time.</p></Fact>
            : <Fact label="You'd see" value={r.visible ? `${Math.min(99, Math.round(r.obscuration * 100))}% covered` : 'Nothing'}><p>{r.visible ? `At ${clockTime(r.max.ms, tz)}, local time. It's outside the path.` : 'The sun is down for the whole eclipse.'}</p></Fact>}
        {r.visible && (
          <Fact label="Sun" value={r.max.alt > 75 ? 'Almost overhead' : `${Math.round(r.max.alt)}° up, ${compass(r.max.az)}`}>
            <p className={hill > r.max.alt ? 'warn' : ''}>{hill == null ? 'Checking the hills' : hill > r.max.alt ? `Hills reach ${Math.round(hill)}° that way and hide it.` : hill > 1 ? `Hills that way reach ${Math.round(hill)}°, so they don't block it.` : 'No hills in the way.'} Buildings and trees might be, so ask for an open view to the {compass(r.max.az)}.</p>
            <p><button className="link" onClick={() => onExplore('sky')}>See this sky</button> <button className="link" onClick={() => onShade(r.max.ms)}>Shade map at that moment</button></p>
          </Fact>
        )}
        {odds.value && <Fact label="Clear sky" value={`${odds.value.clear}%`}><p>Mostly clear on {odds.value.clear} of 100 days at this time of year.</p></Fact>}
      </dl>
      <p className="muted hotel-note">
        Prices, photos and guest reviews aren't available here yet, so those open in a new tab.{' '}
        {d.o ? <>Amenities come from <a href={`https://www.openstreetmap.org/${d.o}`} target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, so check anything that matters to you with the hotel.</> : 'Nobody has listed this one\'s amenities yet.'}
      </p>
    </article>
  )
}
