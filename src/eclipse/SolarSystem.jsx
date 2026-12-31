import { useEffect, useMemo, useRef, useState } from 'react'
import * as A from 'astronomy-engine'
import { useSimTime } from '../time/TimeContext'
import { cometPositions } from './cometData'
import { placeEcef, axes, altAz, j2000ToEcef, compass, D2R } from './skyFrame'
import { imperial } from './units'

const AU_KM = 149597870.7, DAY = 86400000
const EPS = 23.4392911 * D2R
const TAU = Math.PI * 2
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
/** Equator-based coordinates to the plane of Earth's orbit. */
const flat = v => [v.x, v.y * Math.cos(EPS) + v.z * Math.sin(EPS), v.z * Math.cos(EPS) - v.y * Math.sin(EPS)]

const PLANETS = [
  { name: 'Mercury', days: 87.97, r: 3.2, color: ['#d8cfc4', '#6d6660'] },
  { name: 'Venus', days: 224.7, r: 5, color: ['#fff0c9', '#9c7f45'] },
  { name: 'Earth', days: 365.26, r: 5.4, color: ['#a9d4ff', '#1e4f8f'] },
  { name: 'Mars', days: 686.98, r: 4.2, color: ['#f2a27e', '#7c3a22'] },
  { name: 'Jupiter', days: 4332.6, r: 11, color: ['#f6dfbd', '#8f6a45'] },
  { name: 'Saturn', days: 10759, r: 9, color: ['#f5e6b8', '#8d7844'], ring: true },
  { name: 'Uranus', days: 30688, r: 7, color: ['#c9f1f2', '#4b8b91'] },
  { name: 'Neptune', days: 60195, r: 7, color: ['#a9bfff', '#33499b'] },
]
const helio = (name, date) => flat(A.HelioVector(name, A.MakeTime(date)))

// Each orbit traced from real positions over one full trip around the sun
let orbits = null
const getOrbits = () => (orbits ??= PLANETS.map(p => Array.from({ length: 121 }, (_, i) => helio(p.name, new Date(Date.UTC(2000, 0, 1) + p.days * DAY * i / 120)))))

// Outer planets are so far out that true distances would hide the inner ones
const squeeze = v => { const r = Math.hypot(...v), k = r ? r ** 0.5 / r : 0; return v.map(c => c * k) }

const far = au => {
  const km = au * AU_KM / (imperial ? 1.609344 : 1), m = km / 1e6
  return `${m >= 1000 ? `${(m / 1000).toFixed(2)} billion` : `${Math.round(m)} million`} ${imperial ? 'miles' : 'km'}`
}

function ball(g, x, y, r, [light, dark], lx, ly) {
  const f = g.createRadialGradient(x + lx * r * 0.55, y + ly * r * 0.55, r * 0.1, x, y, r * 1.15)
  f.addColorStop(0, light); f.addColorStop(0.55, light); f.addColorStop(1, dark)
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = f; g.fill()
}

function label(g, text, x, y, color = '#e9edff', px = 13, align = 'left') {
  g.font = `550 ${px}px "Atkinson Hyperlegible Next Variable", sans-serif`
  g.textAlign = align; g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = '#131a3ecc'
  g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y)
}

// ── All eight planets ───────────────────────────────────────────────────────

function drawPlanets(g, w, h, ms, cam, full, picked) {
  const S = Math.min(w / 2, h / 2 / Math.max(0.42, Math.cos(cam.tilt))) / 5.75 * cam.zoom
  const cy = Math.cos(cam.turn), sy = Math.sin(cam.turn), ct = Math.cos(cam.tilt), st = Math.sin(cam.tilt)
  const at = v => {
    const [x, y, z] = squeeze(v), a = x * cy - y * sy, b = x * sy + y * cy
    return { x: w / 2 + a * S, y: h / 2 - (b * ct + z * st) * S, depth: b * st - z * ct }
  }
  getOrbits().forEach((o, i) => {
    g.beginPath()
    o.forEach((v, k) => { const p = at(v); k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y) })
    g.strokeStyle = PLANETS[i].name === 'Earth' ? '#8fb8ffb0' : '#aeb8e055'
    g.lineWidth = PLANETS[i].name === 'Earth' ? 1.6 : 1
    g.stroke()
  })
  const grow = clamp(cam.zoom ** 0.35, 0.8, 2.4) * (full ? 1.25 : 0.72)
  const date = new Date(ms), sun = { x: w / 2, y: h / 2 }
  const spots = PLANETS.map(p => { const v = helio(p.name, date); return { ...p, v, ...at(v), r: p.r * grow } })
  const rs = 9 * grow * 1.15

  const glow = g.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, rs * 5)
  glow.addColorStop(0, '#ffe7a0'); glow.addColorStop(0.2, '#ffc24a88'); glow.addColorStop(1, '#ffc24a00')
  g.fillStyle = glow; g.fillRect(sun.x - rs * 5, sun.y - rs * 5, rs * 10, rs * 10)
  g.beginPath(); g.arc(sun.x, sun.y, rs, 0, TAU); g.fillStyle = '#ffdf80'; g.fill()

  const comets = []
  if (full) {
    for (const c of cometPositions(date, 31)) {
      const p = at(flat(c.pos)), dx = p.x - sun.x, dy = p.y - sun.y, n = Math.hypot(dx, dy) || 1
      const tail = g.createLinearGradient(p.x, p.y, p.x + dx / n * 26, p.y + dy / n * 26)
      tail.addColorStop(0, '#cfe8ffcc'); tail.addColorStop(1, '#cfe8ff00')
      g.strokeStyle = tail; g.lineWidth = 2.5; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x + dx / n * 26, p.y + dy / n * 26); g.stroke()
      g.beginPath(); g.arc(p.x, p.y, 2, 0, TAU); g.fillStyle = '#e4f2ff'; g.fill()
      comets.push({ name: c.name.replace(/^.*\((.+)\)$|^\d+P\//, '$1'), x: p.x + 7, y: p.y + 4 })
    }
  }
  const taken = []
  for (const p of [...spots].sort((a, b) => b.depth - a.depth)) {
    const dx = sun.x - p.x, dy = sun.y - p.y, n = Math.hypot(dx, dy) || 1
    if (p.ring) { g.beginPath(); g.ellipse(p.x, p.y, p.r * 2.1, p.r * 0.7, -0.35, 0, TAU); g.strokeStyle = '#e8d9a8b0'; g.lineWidth = p.r * 0.32; g.stroke() }
    ball(g, p.x, p.y, p.r, p.color, dx / n, dy / n)
    if (p.name === picked) { g.beginPath(); g.arc(p.x, p.y, p.r + 6, 0, TAU); g.strokeStyle = '#ffc24a'; g.lineWidth = 2; g.stroke() }
  }
  for (const p of [...spots].sort((a, b) => (b.name === 'Earth') - (a.name === 'Earth') || b.r - a.r)) {
    const gap = p.r * (p.ring ? 2.2 : 1) + 5, wide = p.name.length * (full ? 7.6 : 6.6)
    // Right of the planet if there's room, else left, below or above
    const [x, y] = [[p.x + gap, p.y + 4], [p.x - gap - wide, p.y + 4], [p.x - wide / 2, p.y + p.r + 15], [p.x - wide / 2, p.y - p.r - 6]]
      .find(([x, y]) => x > 4 && x + wide < w - 4 && !taken.some(t => x < t.x + t.wide + 4 && t.x < x + wide + 4 && Math.abs(t.y - y) < 14)
        && !spots.some(o => o !== p && o.x > x - o.r && o.x < x + wide + o.r && Math.abs(o.y - y + 4) < o.r + 5)
        && !(sun.x > x - rs && sun.x < x + wide + rs && Math.abs(sun.y - y) < rs + 8)) ?? []
    if (x == null) continue
    taken.push({ x, y, wide })
    label(g, p.name, x, y, p.name === 'Earth' ? '#cfe3ff' : '#e9edff', full ? 14 : 12)
  }
  for (const c of comets) {
    const wide = c.name.length * 6.4
    if (c.x + wide > w || taken.some(t => c.x < t.x + t.wide && t.x < c.x + wide && Math.abs(t.y - c.y) < 15) || spots.some(o => Math.hypot(o.x - c.x, o.y - c.y) < 26)) continue
    label(g, c.name, c.x, c.y, '#b9cbe8', 12)
  }
  return spots
}

// ── Earth, moon and shadow ──────────────────────────────────────────────────

const LIFT = 2.3       // up and down is stretched so the 5 degree tilt shows
const geo = ms => flat(A.GeoVector('Moon', A.MakeTime(new Date(ms)), false)).map(c => c * AU_KM / 384400)

function drawMoon(g, w, h, ms, cam, full) {
  const R = Math.min(w * 0.30, h * 0.62) * cam.zoom
  const s = helio('Earth', new Date(ms)).map(c => -c), a0 = Math.atan2(s[1], s[0])
  const tilt = 74 * D2R + (cam.tilt - 58 * D2R), turn = Math.PI - a0 + cam.turn          // the sun stays on the left
  const cx = w * 0.56, cyy = h * 0.5, c = Math.cos(turn), n = Math.sin(turn), ct = Math.cos(tilt), st = Math.sin(tilt)
  const at = ([x, y, z]) => { const a = x * c - y * n, b = x * n + y * c; return { x: cx + a * R, y: cyy - (b * ct + z * LIFT * st) * R, depth: b } }
  const toSun = [Math.cos(a0), Math.sin(a0), 0]

  // Sunlight
  const sun = at(toSun.map(v => v * 3)), dir = Math.atan2(sun.y - cyy, sun.x - cx)
  const beam = g.createLinearGradient(cx - R * 2.2, 0, cx + R, 0)
  beam.addColorStop(0, '#ffcf6a40'); beam.addColorStop(1, '#ffcf6a00')
  g.fillStyle = beam; g.fillRect(0, 0, w, h)
  if (Math.abs(cam.turn) < 0.6) {
    const r = h * 0.8
    const glow = g.createRadialGradient(-r * 0.78, cyy, r * 0.7, -r * 0.78, cyy, r * 1.5)
    glow.addColorStop(0, '#ffe19a'); glow.addColorStop(0.22, '#ffcf6a'); glow.addColorStop(0.24, '#ffcf6a66'); glow.addColorStop(1, '#ffcf6a00')
    g.fillStyle = glow; g.fillRect(0, 0, w, h)
  }

  // Plane of Earth's orbit
  g.beginPath()
  for (let i = 0; i <= 90; i++) { const t = i / 90 * TAU, p = at([Math.cos(t) * 1.22, Math.sin(t) * 1.22, 0]); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y) }
  g.fillStyle = '#7f94e01f'; g.fill(); g.strokeStyle = '#9fb0ee66'; g.lineWidth = 1; g.stroke()

  // The moon's real path this month: solid above the plane, dashed below
  const trail = Array.from({ length: 97 }, (_, i) => geo(ms + (i - 48) / 96 * 27.32 * DAY))
  for (const above of [false, true]) {
    g.setLineDash(above ? [] : [3, 5]); g.beginPath()
    trail.forEach((v, i) => { if (!i) return; const o = trail[i - 1]; if ((v[2] + o[2] > 0) !== above) return; const p = at(o), q = at(v); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y) })
    g.strokeStyle = above ? '#e9edff' : '#b9c4ee'; g.lineWidth = above ? 1.8 : 1.4; g.stroke()
  }
  g.setLineDash([])
  const nodes = trail.filter((v, i) => i && (v[2] > 0) !== (trail[i - 1][2] > 0))
  for (const v of nodes) { const p = at(v); g.beginPath(); g.arc(p.x, p.y, 3.5, 0, TAU); g.fillStyle = '#131a3e'; g.fill(); g.strokeStyle = '#ffc24a'; g.lineWidth = 2; g.stroke() }

  const moon = geo(ms), m = at(moon), e = { x: cx, y: cyy }, re = Math.max(7, R * 0.068), rm = Math.max(4, R * 0.026)
  // Its shadow, pointing straight away from the sun
  const tip = at(moon.map((v, i) => v - toSun[i] * 1.0)), sx = Math.cos(dir), sy = Math.sin(dir)
  const cone = g.createLinearGradient(m.x, m.y, tip.x, tip.y)
  cone.addColorStop(0, '#060a20e6'); cone.addColorStop(1, '#060a2059')
  const drawCone = () => { g.beginPath(); g.moveTo(m.x - sy * rm, m.y + sx * rm); g.lineTo(tip.x, tip.y); g.lineTo(m.x + sy * rm, m.y - sx * rm); g.closePath(); g.fillStyle = cone; g.fill() }
  const drop = at([moon[0], moon[1], 0])
  g.strokeStyle = '#e9edff66'; g.lineWidth = 1; g.beginPath(); g.moveTo(m.x, m.y); g.lineTo(drop.x, drop.y); g.stroke()
  const earth = () => {
    ball(g, e.x, e.y, re, ['#a9d4ff', '#1e4f8f'], sx * 0.8, sy * 0.8)
    g.beginPath(); g.arc(e.x, e.y, re, dir + Math.PI / 2, dir - Math.PI / 2); g.fillStyle = '#0a1230b0'; g.fill()
  }
  const disc = () => { ball(g, m.x, m.y, rm, ['#f4f1e6', '#6c6b70'], sx * 0.8, sy * 0.8); g.beginPath(); g.arc(m.x, m.y, rm, dir + Math.PI / 2, dir - Math.PI / 2); g.fillStyle = '#0a1230c0'; g.fill() }
  if (m.depth > 0) { drawCone(); disc(); earth() } else { earth(); drawCone(); disc() }

  // Where the shadow falls when it reaches Earth, in Earth radii from the center
  const along = moon[0] * toSun[0] + moon[1] * toSun[1], side = Math.hypot(moon[0] - along * toSun[0], moon[1] - along * toSun[1], moon[2]) * 60.27
  if (along > 0 && side < 1.57) { g.beginPath(); g.arc(e.x + sx * re * 0.75, e.y + sy * re * 0.75, Math.max(2, re * 0.24), 0, TAU); g.fillStyle = '#060a20'; g.fill() }

  label(g, 'Earth', e.x + re + 6, m.y > e.y && Math.hypot(m.x - e.x, m.y - e.y) < 70 ? e.y - re + 2 : e.y + re + 8, '#cfe3ff', full ? 15 : 12)
  label(g, 'Moon', m.x, m.y - rm - 8, '#f4f1e6', full ? 15 : 12, 'center')
  if (full && nodes[0]) { const p = nodes.map(at).sort((a, b) => a.x - b.x)[0]; label(g, 'The moon crosses the plane here', p.x + 9, p.y + 20, '#ffd98a', 13) }
  return { along, side, above: moon[2] > 0 }
}

function moonWords({ along, side, above }, solar) {
  if (along > 0 && side < 1.57) return 'The moon is crossing Earth\'s orbital plane right as it passes the sun, so its shadow lands on Earth. That\'s a solar eclipse.'
  if (along < 0 && side < 1.0) return 'The moon is crossing the plane right behind Earth, so it moves through Earth\'s shadow. That\'s a lunar eclipse.'
  if (along > 0 && side < 9) return `New moon, but its shadow passes ${above ? 'above' : 'below'} Earth. No eclipse this time.`
  return 'The moon\'s orbit is tilted 5°, so most months its shadow misses Earth. Eclipses happen when the timing lines up.'
}

// ── Component ───────────────────────────────────────────────────────────────

export default function SolarSystem({ place, mode = 'card' }) {
  const { simTime, setSpeed, play, pause, isPlaying, speed } = useSimTime()
  const ms = +simTime, full = mode === 'full'
  const box = useRef(null), canvas = useRef(null), spots = useRef([])
  const [size, setSize] = useState(null)
  const [tab, setTab] = useState('planets')
  const [picked, setPicked] = useState(null)
  const [words, setWords] = useState('')
  const start = { turn: 0, tilt: 58 * D2R, zoom: 1 }
  const [cam, setCam] = useState(start)

  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (!size?.w) return
    const { w, h } = size, dpr = Math.min(2, window.devicePixelRatio || 1), c = canvas.current
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    const g = c.getContext('2d')
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    const bg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.75)
    bg.addColorStop(0, '#26316c'); bg.addColorStop(1, '#131a3e')
    g.fillStyle = bg; g.fillRect(0, 0, w, h)
    if (tab === 'planets') spots.current = drawPlanets(g, w, h, ms, cam, full, picked)
    else { spots.current = []; setWords(moonWords(drawMoon(g, w, h, ms, cam, full))) }
  }, [size, ms, cam, tab, picked, full])

  const info = useMemo(() => {
    if (!picked || tab !== 'planets') return null
    const p = helio(picked, simTime), e = helio('Earth', simTime), d = Math.hypot(...p.map((v, i) => v - e[i]))
    const facts = [`${far(Math.hypot(...p))} from the sun`]
    if (picked !== 'Earth') {
      facts.push(`${far(d)} from Earth, ${Math.round(d * 8.317)} minutes at the speed of light`)
      if (place) {
        const v = A.GeoVector(picked, A.MakeTime(simTime), true), at = altAz(j2000ToEcef([v.x, v.y, v.z], ms), axes(place.lat, place.lng))
        facts.push(at.alt > 0 ? `${Math.round(at.alt)}° up in the ${compass(at.az)} from ${place.name?.split(',')[0] ?? 'your spot'}` : `below the horizon at ${place.name?.split(',')[0] ?? 'your spot'}`)
      }
    }
    return facts.join('. ') + '.'
  }, [picked, tab, Math.floor(ms / 60000), place?.lat, place?.lng, place?.name])

  const touch = useRef(new Map()), moved = useRef(false)
  const zoom = f => setCam(c => ({ ...c, zoom: clamp(c.zoom * f, 0.7, tab === 'planets' ? 9 : 3) }))
  useEffect(() => {
    const el = box.current, wheel = e => { e.preventDefault(); zoom(Math.exp(-clamp(e.deltaY, -80, 80) * 0.0035)) }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [tab])
  const drag = {
    onPointerDown(e) { if (e.target.closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); touch.current.set(e.pointerId, [e.clientX, e.clientY]); moved.current = false },
    onPointerMove(e) {
      const t = touch.current, was = t.get(e.pointerId)
      if (!was) return
      const spread = () => { const [a, b] = [...t.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) }
      if (t.size > 1) { const d = spread(); t.set(e.pointerId, [e.clientX, e.clientY]); zoom(spread() / d); moved.current = true; return }
      const dx = e.clientX - was[0], dy = e.clientY - was[1]
      if (!moved.current && Math.hypot(dx, dy) < 4) return
      moved.current = true
      t.set(e.pointerId, [e.clientX, e.clientY])
      setCam(c => ({ ...c, turn: c.turn + dx * 0.006, tilt: clamp(c.tilt - dy * 0.006, 0, 88 * D2R) }))
    },
    onPointerUp(e) {
      if (!moved.current && touch.current.has(e.pointerId)) {
        const b = box.current.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top
        const near = spots.current.map(s => ({ s, d: Math.hypot(s.x - x, s.y - y) - s.r })).sort((a, b2) => a.d - b2.d)[0]
        setPicked(near && near.d < 16 ? near.s.name : null)
      }
      touch.current.delete(e.pointerId)
    },
    onPointerCancel(e) { touch.current.delete(e.pointerId) },
  }
  const running = isPlaying && speed === 86400

  return (
    <div className="sky">
      <div className="sky-canvas" ref={box} {...drag} role="img" aria-label={tab === 'planets' ? 'The planets at their real positions around the sun' : words}>
        <canvas ref={canvas} />
        <div className="sky-tools">
          {[['planets', 'Planets'], ['moon', 'Moon and Earth']].map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => { setTab(k); setCam(start) }}>{l}</button>)}
        </div>
      </div>
      <div className="viewer-say">
        {tab === 'moon' ? <p>{words}</p> : info ? <p><strong>{picked}.</strong> {info}</p> : <p>{full ? 'Real positions for the time on the clock. Tap a planet for distances. ' : 'Tap a planet. Drag to turn.'}{full && <span className="muted">Distances are squeezed so all eight fit.</span>}</p>}
        {full && <button className="btn" onClick={() => { if (running) { pause(); return } setSpeed(86400); play() }}>{running ? 'Pause' : 'Play a day per second'}</button>}
      </div>
    </div>
  )
}
