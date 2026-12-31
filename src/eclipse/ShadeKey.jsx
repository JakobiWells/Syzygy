import { clockTime } from './placeData'

/** What the shade map is showing, and how to get a useful view of it. */
export default function ShadeKey({ far, buildings, guess, time, place, onZoom, onClose }) {
  const tz = place?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <div className="shade-key" role="status">
      {far ? (
        <p>{place ? 'Shade shows up close. ' : 'Pick a place, or zoom in, to see where hills block the sun.'}{place && <button className="link" onClick={onZoom}>Zoom to {place.name?.split(',')[0] ?? 'your spot'}</button>}</p>
      ) : (
        <p><i className="swatch" />In shade at {clockTime(+time, tz)}, from {buildings ? 'hills and buildings' : 'hills'}. <span className="muted">{!buildings ? 'Zoom in for buildings.' : guess && 'Most building heights here are unknown, so expect more shade than this.'}</span></p>
      )}
      <button className="icon-btn" onClick={onClose} aria-label="Turn off the shade map"><svg viewBox="0 0 20 20" className="icon"><path d="m5 5 10 10M15 5 5 15" /></svg></button>
    </div>
  )
}
