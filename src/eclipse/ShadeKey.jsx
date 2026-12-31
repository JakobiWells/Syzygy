import { clockTime } from './placeData'

/** What the shade map is showing right now, in words. */
export default function ShadeKey({ far, loading, failed, spot, buildings, guess, sunAlt, time, name, tz, onZoom, onClose }) {
  const when = clockTime(+time, tz)
  const text = far ? <>Shade shows up close. <button className="link" onClick={() => onZoom(13)}>Zoom in</button></>
    : failed ? 'The elevation service isn\'t answering. Move the map to try again.'
      : loading ? 'Working out the shade'
        : sunAlt < -0.3 ? `The sun is down at ${when}.`
          : <>
              <strong>{spot == null ? `Shade at ${when}. ` : `${name} is in ${spot ? 'shade' : 'the sun'} at ${when}. `}</strong>
              <span className="muted">
                {sunAlt > 62 ? 'The sun is almost overhead, so very little is shaded. Drag the time to see morning or evening. '
                  : buildings ? (guess ? 'Most building heights here are unknown, so expect more shade than this.' : 'From hills and buildings.')
                    : <>From hills. <button className="link" onClick={() => onZoom(15.3)}>Zoom in for buildings</button></>}
              </span>
            </>
  return (
    <div className="shade-key" role="status">
      <p>{!far && !loading && !failed && sunAlt >= -0.3 && <i className="swatch" />}{text}</p>
      <button className="icon-btn" onClick={onClose} aria-label="Turn off the shade map"><svg viewBox="0 0 20 20" className="icon"><path d="m5 5 10 10M15 5 5 15" /></svg></button>
    </div>
  )
}
