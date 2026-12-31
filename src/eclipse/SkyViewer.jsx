import { useEffect, useMemo, useRef, useState } from 'react'
import * as A from 'astronomy-engine'
import { useSimTime } from '../time/TimeContext'
import { viewAt, localCircumstances } from './localEclipse'
import { clockTime } from './placeData'
import { usePanorama, skyline } from './terrain'
import { createSkyPainter } from './skyShader'
import { placeEcef, axes, altAz, bodyEcef, j2000ToEcef, sub, dot, unit, len, compass, D2R } from './skyFrame'
import STARS from './stars.json'

const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const SUN_KM = 695700, MOON_KM = 1737.4, EARTH_KM = 6378
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const DAY = 86400000

const SIZE_KEY = 'syzygy-true-size'
const savedSize = () => { try { return localStorage.getItem(SIZE_KEY) === '1' } catch { return false } }

/** Smallest radius to draw the sun and moon at when they're enlarged, in pixels. */
const drawnAt = h => clamp(h * 0.045, 9, 24)

/** Air lifts everything a little, most of all near the horizon. */
const lift = alt => (alt < -1.5 ? alt : alt + 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * D2R) / 60)
const seenFrom = (v, ax) => { const p = altAz(v, ax); return { ...p, alt: lift(p.alt) } }

/** Sky direction to screen and back. Stereographic, so shapes stay true even overhead. */
function camera({ az, alt, scale, w, h }) {
  const sz = Math.sin(az * D2R), cz = Math.cos(az * D2R), sa = Math.sin(alt * D2R), ca = Math.cos(alt * D2R)
  const at = p => {
    const c = Math.cos(p.alt * D2R), e = c * Math.sin(p.az * D2R), n = c * Math.cos(p.az * D2R), u = Math.sin(p.alt * D2R)
    const f = e * sz + n * cz, z = u * sa + f * ca, k = 2 * scale / Math.max(0.02, 1 + z)
    return { x: w / 2 + (e * cz - n * sz) * k, y: h / 2 - (u * ca - f * sa) * k, front: z > -0.3 }
  }
  return at
}

/** Where the sun goes today, every 5 minutes, midnight to midnight local time. */
function dayPath(ms, lat, lng, tz, ax, here) {
  const noon = Math.round((ms + lng * 240000) / DAY - 0.5) * DAY + DAY / 2 - lng * 240000
  return Array.from({ length: 289 }, (_, i) => {
    const t = (Math.floor((noon - DAY / 2) / 300000) + i) * 300000
    const label = i % 3 ? '' : clockTime(t, tz)
    return { ms: t, hour: label.includes(':00') ? label.replace(':00', '') : null, ...seenFrom(sub(bodyEcef.Sun(t), here), ax) }
  })
}

/**
 * The view from a spot at the current clock time: sun, moon, planets, stars and
 * the real skyline. Drag to look around, scroll or pinch to zoom.
 */
export default function SkyViewer({ place, eclipse, mode = 'card' }) {
  const { simTime } = useSimTime()
  const ms = +simTime
  const paint = useRef(null), over = useRef(null), painter = useRef(null), box = useRef(null)
  const [size, setSize] = useState(null)
  const [view, setView] = useState({ on: 'wide' })            // wide, sun, moon, or free (dragged)
  const [failed, setFailed] = useState(false)
  const [trueSize, setTrueSize] = useState(savedSize)
  const { lat, lng } = place
  const pano = usePanorama(mode === 'thumb' ? null : lat, lng)
  const full = mode === 'full'

  useEffect(() => { setView({ on: 'wide' }) }, [lat, lng, eclipse?.cat])

  useEffect(() => {
    try { painter.current = createSkyPainter(paint.current) } catch (e) { console.warn('[sky]', e) }
    if (!painter.current) setFailed(true)
    const watch = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    watch.observe(box.current)
    return () => { watch.disconnect(); painter.current?.dispose(); painter.current = null }
  }, [])

  // ── Where everything is ──

  const spot = useMemo(() => ({ here: placeEcef(lat, lng, Math.max(0, pano?.ground ?? 0)), ax: axes(lat, lng) }), [lat, lng, pano])
  const now = useMemo(() => {
    const { here, ax } = spot
    const sunV = sub(bodyEcef.Sun(ms), here), moonG = bodyEcef.Moon(ms), moonV = sub(moonG, here)
    const e = eclipse && viewAt(eclipse, lat, lng, ms)
    return {
      sunV, moonV, moonG,
      sun: { ...seenFrom(sunV, ax), r: Math.asin(SUN_KM / len(sunV)) },
      moon: { ...seenFrom(moonV, ax), r: Math.asin(MOON_KM / len(moonV)) },
      eclipse: e && e.sep < 6 ? e : null,
    }
  }, [ms, spot, eclipse?.cat])
  const path = useMemo(() => dayPath(ms, lat, lng, place.tz, spot.ax, spot.here), [Math.floor((ms + lng * 240000) / DAY), spot, place.tz])
  const best = useMemo(() => {
    const r = eclipse && localCircumstances(eclipse, lat, lng)
    return r?.visible ? r : null
  }, [eclipse?.cat, lat, lng])

  // ── What we're looking at ──

  const { sun, moon } = now
  const cam = useMemo(() => {
    if (view.on === 'sun') return { az: sun.az, alt: sun.alt, v: view.v ?? 2.6 }
    if (view.on === 'moon') return { az: moon.az, alt: moon.alt, v: view.v ?? 2.6 }
    if (view.on === 'free') return view
    // Wide: the sun and the ground under it, however high the sun is
    const main = eclipse?.kind === 'lunar' || (sun.alt < -8 && moon.alt > 0) ? moon : sun
    const v = view.v ?? clamp(main.alt + 26, 48, 122)
    return { az: main.az, alt: v / 2 - v * 0.13, v }
  }, [view, sun.az, sun.alt, moon.az, moon.alt])

  // ── Draw ──

  useEffect(() => {
    if (!size?.w || !painter.current) return
    const { w, h } = size, dpr = Math.min(2, window.devicePixelRatio || 1)
    for (const c of [paint.current, over.current]) {
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    }
    const scale = h / 2 / (2 * Math.tan(cam.v * D2R / 4))
    const at = camera({ ...cam, scale, w, h })
    const s = at(sun), m = at(moon)

    // Zoomed out, the real discs would be specks, so draw them larger and move
    // the moon with them so the overlap stays right
    const swell = p => 1 / Math.max(0.2, Math.cos(Math.atan(Math.hypot(p.x - w / 2, p.y - h / 2) / scale / 2)) ** 2)
    const real = trueSize && mode !== 'thumb', floor = mode === 'thumb' ? 9 : real ? 0 : drawnAt(h)
    const k = Math.max(1, floor / (sun.r * scale * swell(s)))
    const rs = sun.r * scale * swell(s) * k, km = Math.max(1, floor / (moon.r * scale * swell(m))), rm = moon.r * scale * swell(m) * km
    let mp
    if (now.eclipse) {
      const u = at({ az: sun.az, alt: sun.alt + 0.05 }), tilt = Math.atan2(u.x - s.x, s.y - u.y), c = Math.cos(tilt), n = Math.sin(tilt)
      const { x, y, moonR } = now.eclipse
      mp = { x: s.x + (x * c + y * n) * rs, y: s.y - (y * c - x * n) * rs, r: moonR * rs }
    } else {
      const deg = Math.acos(clamp(dot(unit(now.sunV), unit(now.moonV)), -1, 1)) / D2R
      const kk = 1 + (k - 1) * clamp(1 - (deg - 1) / (3 * k), 0, 1)
      mp = { x: s.x + (m.x - s.x) * kk, y: s.y + (m.y - s.y) * kk, r: rm }
    }

    // Which side of the moon is lit, and Earth's shadow on it at a lunar eclipse
    const toSun = unit(sub(now.sunV, now.moonV)), away = -dot(toSun, unit(now.moonV)), side = Math.sqrt(Math.max(0, 1 - away * away))
    const near = altAz(unit(now.moonV).map((v, i) => v + toSun[i] * 0.01), spot.ax), q = at({ ...near, alt: lift(near.alt) }), ql = Math.hypot(q.x - m.x, q.y - m.y) || 1
    const sunG = bodyEcef.Sun(ms), md = len(now.moonG), shade = at(seenFrom(sub(unit(sunG).map(v => -v * md), spot.here), spot.ax))
    const umbraKm = (EARTH_KM - md * (SUN_KM - EARTH_KM) / len(sunG)) * 1.02, one = rm / km

    const el = [Math.cos(sun.alt * D2R) * Math.sin(sun.az * D2R), Math.cos(sun.alt * D2R) * Math.cos(sun.az * D2R), Math.sin(sun.alt * D2R)]
    const light = now.eclipse ? 1 - now.eclipse.obscuration : 1, total = !!now.eclipse?.total
    painter.current.draw({
      pano,
      uniforms: {
        size: [w * dpr, h * dpr], scale: scale * dpr, look: [cam.az * D2R, cam.alt * D2R], sunDir: el,
        light: total ? 0 : light, total: total ? 1 : 0,
        sunAt: s.front ? [(s.x - w / 2) * dpr, (h / 2 - s.y) * dpr, rs * dpr] : [1e6, 0, 1],
        moonAt: m.front || now.eclipse ? [(mp.x - w / 2) * dpr, (h / 2 - mp.y) * dpr, mp.r * dpr] : [1e6, 0, 1],
        moonLight: [(q.x - m.x) / ql * side, -(q.y - m.y) / ql * side, away],
        umbra: shade.front ? [(shade.x - m.x) / one, -(shade.y - m.y) / one, umbraKm / MOON_KM] : [99, 99, 0],
      },
    })

    const g = over.current.getContext('2d')
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    if (mode === 'thumb') return
    const edge = p => (pano ? skyline(pano, p.az) : 0)
    const text = (t, x, y, px, color, align = 'center') => {
      g.font = `600 ${px}px "Atkinson Hyperlegible Next Variable", sans-serif`
      g.textAlign = align; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = 'rgba(10,14,36,.45)'
      g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y)
    }

    // Today's path of the sun, with the hours marked
    if (cam.v > 12) {
      g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,214,120,.75)'; g.setLineDash([1, 5]); g.lineCap = 'round'
      g.beginPath()
      let pen = false
      for (const p of path) {
        const c = at(p), ok = c.front && p.alt > edge(p) && Math.abs(c.x) < 4000 && Math.abs(c.y) < 4000
        ok ? (pen ? g.lineTo(c.x, c.y) : g.moveTo(c.x, c.y)) : 0
        pen = ok
      }
      g.stroke(); g.setLineDash([])
      for (const p of path) {
        if (!p.hour || p.alt < edge(p) + 1) continue
        const c = at(p)
        if (!c.front || Math.hypot(c.x - s.x, c.y - s.y) < rs + (full ? 26 : 18)) continue
        g.beginPath(); g.arc(c.x, c.y, 2.2, 0, 7); g.fillStyle = '#ffd678'; g.fill()
        if (full) text(p.hour, c.x, c.y - 9, 13, '#ffe9b8')
      }
      g.globalCompositeOperation = 'destination-out'             // keep the path off the sun and moon
      for (const [x, y, r] of [[s.x, s.y, rs + 3], [mp.x, mp.y, mp.r + 1]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill() }
      g.globalCompositeOperation = 'source-over'
    }

    // Planets and stars, as faint as the light allows
    const limit = total ? 1.4 : sun.alt > -4 ? (light < 0.06 ? -3.5 : -9) : clamp(-3.5 - (sun.alt + 4) * 0.75, -3.5, cam.v < 30 ? 5 : 4.3)
    if (limit > -5) {
      const M = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(b => j2000ToEcef(b, ms))
      const turn = (x, y, z) => [0, 1, 2].map(i => x * M[0][i] + y * M[1][i] + z * M[2][i])
      const dotAt = (v, mag, name, planet) => {
        const p = seenFrom(v, spot.ax), c = at(p)
        if (p.alt < edge(p) || !c.front || c.x < -9 || c.y < -9 || c.x > w + 9 || c.y > h + 9) return
        if (Math.hypot(c.x - mp.x, c.y - mp.y) < mp.r + 1) return
        const show = clamp((limit - mag) / 1.2, 0, 1)
        g.beginPath(); g.arc(c.x, c.y, clamp(2.5 - mag * 0.42, 0.55, 3.6) * (real ? 0.6 : 1), 0, 7)       // never bigger than the sun
        g.fillStyle = `rgba(255,${planet ? 240 : 250},${planet ? 215 : 255},${0.25 + 0.75 * show})`; g.fill()
        if (!name || !(planet || (full && show > 0.5)) || (c.y < 52 && c.x < (full ? 200 : 125))) return      // the buttons are there
        const left = c.x < mp.x && Math.abs(c.y - mp.y) < mp.r + 6 && c.x + 60 > mp.x - mp.r
        if (left && c.y < 52 && c.x < (full ? 260 : 190)) return
        text(name, c.x + (left ? -7 : 7), c.y + 4, planet ? 13 : 12, planet ? '#fff' : 'rgba(230,236,255,.85)', left ? 'right' : 'left')
      }
      for (const [ra, dec, mag, name] of STARS) {
        if (mag > limit) break
        const cd = Math.cos(dec * D2R)
        dotAt(turn(cd * Math.cos(ra * D2R), cd * Math.sin(ra * D2R), Math.sin(dec * D2R)), mag, name)
      }
      const time = A.MakeTime(new Date(ms))
      for (const b of PLANETS) {
        const mag = A.Illumination(b, time).mag
        if (mag > limit + 0.4) continue
        const v = A.GeoVector(b, time, true)
        dotAt(turn(v.x, v.y, v.z), mag, b, true)
      }
    }

    // At true size they can be a speck, so name them
    if (real) {
      const tag = (t, c, r, p) => { if (r < 5 && c.front !== false && p.alt > edge(p) && c.x > 40 && c.x < w && c.y > 0 && c.y < h) text(t, c.x - r - 7, c.y + 4, 13, '#ffd678', 'right') }
      if (total || light < 0.06) tag('Sun', s, rs, sun)
      if (!now.eclipse) tag('Moon', { ...mp, front: m.front }, mp.r, moon)
    }

    // Compass points along the ground
    if (cam.v > 9) {
      POINTS.forEach((t, i) => {
        if (cam.v > 95 && i % 2) return
        const c = at({ az: i * 45, alt: -cam.v * 0.045 })
        if (c.front && c.x > 8 && c.x < w - 8 && c.y < h - 4) text(t, c.x, c.y + 5, 13, '#fff')
      })
    }

    // Point to the sun when it's up but out of frame
    const away2 = view.on === 'free' && sun.alt > 0 && (!s.front || s.x < 0 || s.y < 0 || s.x > w || s.y > h)
    if (away2) {
      const turnBy = ((sun.az - cam.az + 540) % 360) - 180
      text(turnBy > 0 ? 'Sun ›' : '‹ Sun', turnBy > 0 ? w - 12 : 12, h / 2, 14, '#ffd678', turnBy > 0 ? 'right' : 'left')
    }
  }, [size, cam, now, pano, mode, path, trueSize])

  // ── Look around ──

  const touch = useRef(new Map())
  const free = v => setView(old => ({ on: 'free', ...cam, ...(old.on === 'free' ? old : {}), ...v }))
  const zoom = f => setView(old => {
    const v = clamp((old.v ?? cam.v) * f, 1.2, 130)
    return old.on === 'free' ? { ...old, v } : old.on === 'wide' ? { on: 'free', az: cam.az, alt: cam.alt + ((eclipse?.kind === 'lunar' ? moon : sun).alt - cam.alt) * (f < 1 ? 1 - f : 0) * 1.6, v } : { ...old, v }
  })
  useEffect(() => {
    if (mode === 'thumb') return
    const el = box.current, wheel = e => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -80, 80) * 0.0035)) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  const drag = mode === 'thumb' ? {} : {
    onPointerDown(e) { if (e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); touch.current.set(e.pointerId, [e.clientX, e.clientY]) },
    onPointerMove(e) {
      const t = touch.current, was = t.get(e.pointerId)
      if (!was) return
      const spread = () => { const [a, b] = [...t.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) }
      if (t.size > 1) { const d = spread(); t.set(e.pointerId, [e.clientX, e.clientY]); zoom(d / spread()); return }
      t.set(e.pointerId, [e.clientX, e.clientY])
      const deg = 1 / (size.h / 2 / (2 * Math.tan(cam.v * D2R / 4)) * D2R)
      free({ az: cam.az - (e.clientX - was[0]) * deg / Math.max(0.3, Math.cos(cam.alt * D2R)), alt: clamp(cam.alt + (e.clientY - was[1]) * deg, -25, 90) })
    },
    onPointerUp(e) { touch.current.delete(e.pointerId) },
    onPointerCancel(e) { touch.current.delete(e.pointerId) },
    onKeyDown(e) {
      const step = cam.v / 10, by = { ArrowLeft: { az: cam.az - step }, ArrowRight: { az: cam.az + step }, ArrowUp: { alt: Math.min(90, cam.alt + step) }, ArrowDown: { alt: Math.max(-25, cam.alt - step) } }[e.key]
      if (by) { e.preventDefault(); free(by) } else if (e.key === '+' || e.key === '=') zoom(0.8); else if (e.key === '-') zoom(1.25)
    },
  }

  // ── In words ──

  // Close up, the sun and moon are already true to size, so there's nothing to switch
  const canSwitch = size?.h > 0 && sun.r * size.h / 2 / (2 * Math.tan(cam.v * D2R / 4)) < drawnAt(size.h)
  const blocked = pano && sun.alt > -0.3 && skyline(pano, sun.az) > sun.alt
  const o = now.eclipse?.obscuration ?? 0
  const ring = now.eclipse && now.eclipse.sep < 1 - now.eclipse.moonR
  const moonSay = moon.alt < -0.3 ? 'The moon is below the horizon.' : `Moon ${Math.round(moon.alt)}° up${moon.alt > 75 ? ', almost overhead' : ` in the ${compass(moon.az)}`}.`
  const say = view.on === 'moon' || eclipse?.kind === 'lunar' ? moonSay
    : sun.alt < -0.3 ? 'The sun is down.'
    : blocked ? `The sun is behind the hills to the ${compass(sun.az)}.`
      : `Sun ${Math.round(sun.alt)}° up${sun.alt > 75 ? ', almost overhead' : ` in the ${compass(sun.az)}`}${now.eclipse?.total ? ', fully covered' : ring ? ', a ring of fire' : o > 0.001 ? `, ${Math.min(99, Math.round(o * 100))}% covered` : ''}.`
  const hours = useMemo(() => {
    if (!pano) return null
    const up = path.filter(p => p.alt > skyline(pano, p.az))
    return up.length && up.length < path.length ? `Counting hills, direct sun lasts from ${clockTime(up[0].ms, place.tz)} to ${clockTime(up[up.length - 1].ms, place.tz)} this day.` : null
  }, [path, pano])
  const bestHidden = pano && best?.maxVisible && skyline(pano, best.max.az) > best.max.alt

  return (
    <div className="sky">
      <div className="sky-canvas" ref={box} {...drag} {...(mode !== 'thumb' && { tabIndex: 0, role: 'application', 'aria-label': `Sky view. ${say} Arrow keys look around, plus and minus zoom.` })}>
        <canvas ref={paint} /><canvas ref={over} />
        {failed && <p className="sky-off">This browser can't draw the sky because WebGL is off.</p>}
        {mode !== 'thumb' && !failed && (
          <div className="sky-tools">
            {[['wide', 'Wide'], ['sun', 'Sun'], ...(full || eclipse?.kind === 'lunar' ? [['moon', 'Moon']] : [])].map(([key, label]) => (
              <button key={key} aria-pressed={view.on === key} onClick={() => setView({ on: key })}>{label}</button>
            ))}
            {canSwitch && (
              <button className="sky-size" aria-pressed={trueSize} onClick={() => { try { localStorage.setItem(SIZE_KEY, trueSize ? '0' : '1') } catch { /* private browsing */ } setTrueSize(!trueSize) }}>True size</button>
            )}
          </div>
        )}
      </div>
      {mode !== 'thumb' && (
        <div className="viewer-say">
          <p>{say}</p>
          {bestHidden && <p className="warn">Hills hide the sun at the peak of the eclipse here.</p>}
          {full && <p className="muted">{hours} {pano ? 'Hills are real. Trees and most buildings aren\'t shown, though a lone spike in a city is usually a tower.' : 'Loading the hills.'} {!canSwitch ? '' : trueSize ? 'The sun and moon are at true size, about half a degree wide.' : 'The sun and moon are drawn larger than life.'}</p>}
        </div>
      )}
    </div>
  )
}
