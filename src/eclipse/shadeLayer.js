/**
 * Shade on the ground from hills, and from buildings once zoomed into a town.
 *
 * Heights for the view go into two pictures: a sharp one of what's on screen and
 * a wide, coarser one so mountains past the edge still cast shadows into it. For
 * every pixel the graphics card walks toward the sun and checks whether anything
 * is in the way. That only happens when the time or the view changes; panning
 * just moves the finished picture.
 */
import { elevationTile, mercX, mercY } from './terrain'
import { bodyEcef, unit } from './skyFrame'

export const SHADE_ZOOM = 8            // hills are too small to matter further out
const BUILDING_ZOOM = 14.5
const WORLD_M = 40030173.6

const QUAD = `#version 300 es
in vec2 a; out vec2 uv; uniform mat4 matrix; uniform float flat_;
void main() { uv = a; gl_Position = flat_ > .5 ? vec4(a * 2. - 1., 0., 1.) : matrix * vec4(a, 0., 1.); }`

const SHADE = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 uv; out vec4 color;
uniform sampler2D near, wide;
uniform vec4 nearBox;              // west, north, width, height in world units
uniform vec4 toWide;               // scale and shift from this picture to the wide one
uniform vec3 sun;                  // Earth-fixed direction to the sun
uniform float highest, stepM;
const float PI = 3.14159265;
// Everything below stays in 0 to 1 picture units. World units run out of
// precision at street level and leave streaks.
float ground(vec2 a) {
  if (a.x > 0. && a.y > 0. && a.x < 1. && a.y < 1.) return texture(near, a).r;
  return texture(wide, a * toWide.xy + toWide.zw).r;
}
void main() {
  vec2 m = nearBox.xy + uv * nearBox.zw;
  float lng = (m.x - .5) * 2. * PI, lat = atan(sinh((.5 - m.y) * 2. * PI));
  float cl = cos(lat), sl = sin(lat), co = cos(lng), so = sin(lng);
  float e = dot(sun, vec3(-so, co, 0.)), n = dot(sun, vec3(-sl * co, -sl * so, cl)), up = dot(sun, vec3(cl * co, cl * so, sl));
  float flat2 = max(length(vec2(e, n)), 1e-4), rise = up / flat2 + .0003;
  if (up < -.005) { color = vec4(1.); return; }
  vec2 dir = vec2(e, -n) / flat2 / (${WORLD_M} * cl * nearBox.zw);      // picture units per meter
  float h0 = ground(uv) + 1.2, clear = 1., d = stepM;
  for (int i = 0; i < 320; i++) {
    float ray = h0 + d * rise + d * d * 6.8e-8;           // Earth curves away beneath the ray
    if (ray > highest) break;
    vec2 q = uv + dir * d;
    vec2 b = q * toWide.xy + toWide.zw;
    if (b.x < 0. || b.y < 0. || b.x > 1. || b.y > 1.) break;
    clear = min(clear, (ray - ground(q)) / d);
    if (clear < -.006) break;
    d += max(stepM, d * .02);
  }
  color = vec4(1. - smoothstep(-.0046, .0046, clear));      // the sun is half a degree wide, so edges are soft
}`

const SHOW = `#version 300 es
precision highp float; in vec2 uv; out vec4 color; uniform sampler2D shade; uniform float strength;
void main() {
  vec2 e = min(uv, 1. - uv); float fade = smoothstep(0., .02, min(e.x, e.y));
  float a = texture(shade, uv).r * strength * fade; color = vec4(vec3(.075, .10, .29) * a, a);
}`

function program(gl, frag) {
  const p = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, QUAD], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    gl.attachShader(p, s)
  }
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p)
  const at = {}
  return { p, u: n => (at[n] ??= gl.getUniformLocation(p, n)) }
}

/** Heights over a box of the world as a W x H grid, from tiles at zoom z. */
async function heights([x, y, w, h], W, H, z) {
  const S = 256 * 2 ** z, x0 = Math.floor(x * S / 256 - 0.01), y0 = Math.floor(y * S / 256 - 0.01)
  const cols = Math.floor((x + w) * S / 256 + 0.01) - x0 + 1, rows = Math.floor((y + h) * S / 256 + 0.01) - y0 + 1
  const tiles = await Promise.all(Array.from({ length: cols * rows }, (_, i) => elevationTile(z, x0 + i % cols, y0 + Math.floor(i / cols))))
  const at = (px, py) => {
    const c = Math.max(0, Math.min(cols * 256 - 1, px)), r = Math.max(0, Math.min(rows * 256 - 1, py))
    const t = tiles[(r >> 8) * cols + (c >> 8)]
    return t ? Math.max(t[(r & 255) * 256 + (c & 255)], -430) : 0
  }
  const out = new Float32Array(W * H)
  let top = 0
  for (let j = 0; j < H; j++) {
    const gy = (y + h * (j + 0.5) / H) * S - y0 * 256 - 0.5, iy = Math.floor(gy), fy = gy - iy
    for (let i = 0; i < W; i++) {
      const gx = (x + w * (i + 0.5) / W) * S - x0 * 256 - 0.5, ix = Math.floor(gx), fx = gx - ix
      const e = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy
      out[j * W + i] = e
      if (e > top) top = e
    }
  }
  return { data: out, top }
}

export class ShadeLayer {
  id = 'shade'
  type = 'custom'
  renderingMode = '2d'
  onStatus = null

  onAdd(map, gl) {
    this.map = map; this.gl = gl
    this.calc = program(gl, SHADE); this.show = program(gl, SHOW)
    this.linear = gl.getExtension('OES_texture_float_linear')
    gl.getExtension('EXT_color_buffer_float')
    this.quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    ;[this.near, this.wide, this.shade] = [0, 1, 2].map(() => {
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const k of ['MIN_FILTER', 'MAG_FILTER']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl.LINEAR)
      for (const k of ['WRAP_S', 'WRAP_T']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl.CLAMP_TO_EDGE)
      return t
    })
    this.target = gl.createFramebuffer()
    this.vao = gl.createVertexArray()
    this.refresh()
  }

  /** Load heights for what's on screen. */
  async refresh() {
    const { map } = this
    if (!map || map.getZoom() < SHADE_ZOOM) { this.box = null; map?.triggerRepaint(); return }
    const run = this.run = (this.run ?? 0) + 1
    const b = map.getBounds(), zoom = map.getZoom(), pad = 0.12
    let x = mercX(b.getWest()), y = mercY(b.getNorth()), w = mercX(b.getEast()) - x, h = mercY(b.getSouth()) - y
    x -= w * pad; y -= h * pad; w *= 1 + 2 * pad; h *= 1 + 2 * pad
    const cap = matchMedia('(pointer: coarse)').matches ? 640 : 1024
    const px = Math.max(w, h) * 512 * 2 ** zoom, f = Math.min(1, cap / px) / Math.max(w, h) * px
    const W = Math.max(64, Math.round(w * f)), H = Math.max(64, Math.round(h * f))
    const span = Math.max(w, h) * 7, wb = [x + w / 2 - span / 2, y + h / 2 - span / 2, span, span]
    const z = Math.max(4, Math.min(13, Math.round(zoom + 0.2)))
    const [fine, coarse] = await Promise.all([heights([x, y, w, h], W, H, z), heights(wb, 512, 512, Math.max(2, Math.min(11, Math.round(Math.log2(3 / span)))))])
    if (run !== this.run || !this.gl) return
    const tall = zoom >= BUILDING_ZOOM ? this.addBuildings(fine.data, [x, y, w, h], W, H) : 0
    const gl = this.gl
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
    const fmt = this.linear ? gl.R32F : gl.R16F
    for (const [t, data, tw, th] of [[this.near, fine.data, W, H], [this.wide, coarse.data, 512, 512]]) {
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, tw, th, 0, gl.RED, gl.FLOAT, data)
    }
    gl.bindTexture(gl.TEXTURE_2D, this.shade)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
    Object.assign(this, { box: [x, y, w, h], wideBox: wb, W, H, highest: Math.max(fine.top, coarse.top) + tall + 2, stepM: w / W * WORLD_M * Math.cos(map.getCenter().lat * Math.PI / 180) * 0.8, dirty: true })
    this.onStatus?.({ buildings: tall > 0, guess: this.guess })
    map.triggerRepaint()
  }

  /** Draw building footprints in shades of gray that stand for height, then add them on. */
  addBuildings(data, [x, y, w, h], W, H) {
    const { map } = this
    if (!map.getSource('composite')) return 0
    const list = map.querySourceFeatures('composite', { sourceLayer: 'building' })
    this.count = list.length
    if (!list.length) return 0
    const g = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true })
    g.fillRect(0, 0, W, H)               // solid black first: over nothing, soft edges read back as towers
    g.globalCompositeOperation = 'lighten'
    let top = 0, known = 0
    for (const f of list) {
      if (f.properties.underground === 'true') continue
      const tall = Math.min(255, Math.round(f.properties.height ?? 5))
      top = Math.max(top, tall)
      if (tall > 4) known++                // 3 m is what the map says when nobody has measured
      g.fillStyle = `rgb(${tall},0,0)`
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []
      for (const poly of polys) {
        g.beginPath()
        for (const ring of poly) ring.forEach(([ln, la], i) => { const px = (mercX(ln) - x) / w * W, py = (mercY(la) - y) / h * H; i ? g.lineTo(px, py) : g.moveTo(px, py) })
        g.fill('evenodd')
      }
    }
    const px = g.getImageData(0, 0, W, H).data
    for (let i = 0; i < W * H; i++) data[i] += px[i * 4]
    this.guess = known < list.length * 0.35
    return top
  }

  /** Buildings stream in after the map settles, so look again once they have. */
  settle() {
    if (!this.map || this.map.getZoom() < BUILDING_ZOOM || !this.map.getSource('composite')) return
    const n = this.map.querySourceFeatures('composite', { sourceLayer: 'building' }).length
    if (Math.abs(n - (this.count ?? 0)) > 3) this.refresh()
  }

  setDate(date) { this.sun = unit(bodyEcef.Sun(+date)); this.dirty = true; this.map?.triggerRepaint() }

  draw(prog) {
    const { gl } = this
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  prerender(gl) {
    if (!this.dirty || !this.box || !this.sun) return
    this.dirty = false
    const { calc } = this
    gl.useProgram(calc.p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.shade, 0)
    gl.viewport(0, 0, this.W, this.H)
    for (const k of ['BLEND', 'DEPTH_TEST', 'STENCIL_TEST', 'SCISSOR_TEST', 'CULL_FACE']) gl.disable(gl[k])
    gl.colorMask(true, true, true, true)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.near); gl.uniform1i(calc.u('near'), 0)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.wide); gl.uniform1i(calc.u('wide'), 1)
    const [x, y, w, h] = this.box, [wx, wy, ww, wh] = this.wideBox
    gl.uniform4f(calc.u('nearBox'), x, y, w, h)
    gl.uniform4f(calc.u('toWide'), w / ww, h / wh, (x - wx) / ww, (y - wy) / wh)
    gl.uniform3fv(calc.u('sun'), this.sun)
    gl.uniform1f(calc.u('highest'), this.highest); gl.uniform1f(calc.u('stepM'), this.stepM); gl.uniform1f(calc.u('flat_'), 1)
    this.draw()
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  render(gl, matrix) {
    if (!this.box) return
    // Shift the matrix to this box's corner first: world units are too coarse
    // for the graphics card once you're down at street level
    const [x, y, w, h] = this.box, m = Array.from(matrix)
    const out = m.slice()
    for (let i = 0; i < 4; i++) { out[i] = m[i] * w; out[4 + i] = m[4 + i] * h; out[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i] }
    const { show } = this
    gl.useProgram(show.p)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shade); gl.uniform1i(show.u('shade'), 0)
    gl.uniformMatrix4fv(show.u('matrix'), false, out); gl.uniform1f(show.u('flat_'), 0); gl.uniform1f(show.u('strength'), 0.46)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE)
    this.draw()
  }

  onRemove(_, gl) {
    for (const t of [this.near, this.wide, this.shade]) gl.deleteTexture(t)
    gl.deleteFramebuffer(this.target); gl.deleteBuffer(this.quad); gl.deleteVertexArray(this.vao)
    gl.deleteProgram(this.calc?.p); gl.deleteProgram(this.show?.p)
    this.map = this.gl = null
  }
}
