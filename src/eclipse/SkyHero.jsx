import { useMemo } from 'react'
import { useSimTime } from '../time/TimeContext'
import { viewAt } from './localEclipse'

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))
const css = c => `rgb(${c.join(',')})`
const DAY = [[38, 98, 170], [124, 176, 222]]          // top, bottom of an ordinary sky
const DEEP = [[24, 44, 88], [106, 118, 146]]          // minutes before totality
const TOTAL = [[11, 16, 44], [43, 47, 96]]

// Corona streamers: long ones along the sun's equator, short plumes at the
// poles. Angle, length in moon radii, width.
const STREAMERS = [[8, 2.9, 0.62], [32, 2.2, 0.5], [58, 1.75, 0.42], [90, 1.6, 0.4], [124, 1.8, 0.44], [152, 2.3, 0.52], [176, 2.7, 0.6], [205, 2.35, 0.5], [236, 1.8, 0.44], [270, 1.55, 0.38], [300, 1.8, 0.42], [334, 2.4, 0.54]]

/**
 * The sun with the moon in front of it, drawn to scale, "up" being up.
 * `bead` draws the diamond ring: the last (or first) point of sunlight.
 */
export function Discs({ view, r, skyColor, id, bead = false }) {
  const total = view.total || bead
  const mx = view.x * r, my = -view.y * r, mr = view.moonR * r
  const showMoon = view.sep < 1 + view.moonR
  const away = Math.atan2(-my, -mx)
  const bx = mx + Math.cos(away) * mr * 0.99, by = my + Math.sin(away) * mr * 0.99
  return (
    <g>
      {total && (
        <>
          <radialGradient id={`${id}-c`} gradientUnits="userSpaceOnUse" cx={mx} cy={my} r={mr * 3}>
            <stop offset=".33" stopColor="#fff" stopOpacity="1" />
            <stop offset=".4" stopColor="#eef2ff" stopOpacity=".55" />
            <stop offset=".6" stopColor="#cfd8ff" stopOpacity=".16" />
            <stop offset="1" stopColor="#cfd8ff" stopOpacity="0" />
          </radialGradient>
          <filter id={`${id}-b`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={r / 13} /></filter>
          <circle cx={mx} cy={my} r={mr * 3} fill={`url(#${id}-c)`} opacity={bead ? 0.6 : 1} />
          <g filter={`url(#${id}-b)`} opacity={bead ? 0.3 : 0.75}>
            {STREAMERS.map(([a, l, w]) => (
              <path key={a} transform={`translate(${mx} ${my}) rotate(${a}) scale(${mr})`} fill={`url(#${id}-s)`}
                d={`M .8 ${-w} C ${l * 0.6} ${-w * 0.7} ${l * 0.8} -.06 ${l} 0 C ${l * 0.8} .06 ${l * 0.6} ${w * 0.7} .8 ${w} Z`} />
            ))}
          </g>
          <linearGradient id={`${id}-s`}><stop offset="0" stopColor="#fff" stopOpacity=".5" /><stop offset="1" stopColor="#dfe5ff" stopOpacity="0" /></linearGradient>
        </>
      )}
      {!total && <circle r={r * 1.45} fill="#fff3c4" opacity={0.2 * (1 - view.obscuration * 0.8)} />}
      {!total && <circle r={r} fill="#ffd45e" />}
      {showMoon && <circle cx={mx} cy={my} r={mr} fill={total ? '#04060f' : skyColor} />}
      {bead && (
        <g>
          <circle cx={bx} cy={by} r={r * 0.62} fill="#fff" opacity=".3" />
          <circle cx={bx} cy={by} r={r * 0.36} fill="#fff" opacity=".55" />
          <circle cx={bx} cy={by} r={r * 0.2} fill="#fff" />
        </g>
      )}
    </g>
  )
}

/** The sky as it would look from the chosen spot at the current clock time. */
export default function SkyHero({ eclipse, place, children }) {
  const { simTime } = useSimTime()
  const v = useMemo(
    () => viewAt(eclipse, place.lat, place.lng, +simTime) ?? { x: 0, y: 3, sep: 3, moonR: 1, obscuration: 0, alt: 40 },
    [eclipse.cat, place.lat, place.lng, +simTime])
  // Eyes barely notice the light fading until the last tenth of the sun goes
  const k = Math.max(0, (v.obscuration - 0.5) / 0.5) ** 3
  const night = v.alt < -4
  const [top, bottom] = v.total || night ? TOTAL : [mix(DAY[0], DEEP[0], k), mix(DAY[1], DEEP[1], k)]
  const glow = v.total ? 1 : k * 0.4
  const at = mix(top, bottom, 0.38)
  return (
    <section className="hero" style={{ background: `linear-gradient(${css(top)}, ${css(bottom)})` }}>
      <div className="hero-glow" style={{ opacity: night ? 0 : glow }} />
      <svg className="hero-sun" viewBox="-110 -110 220 220" aria-hidden="true">
        {v.alt > -1 && <Discs view={v} r={34} skyColor={css(at)} id="hero" />}
      </svg>
      <div className="hero-text">{children}</div>
    </section>
  )
}
