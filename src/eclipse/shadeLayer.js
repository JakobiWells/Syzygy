/**
 * Shade on the ground from hills, and from buildings once zoomed into a town.
 *
 * Two pictures of the shade are kept: a sharp one of the screen and a bit around
 * it, and a coarser one reaching about seven screens wide. The coarse one shows
 * wherever the sharp one hasn't been worked out yet, so dragging and zooming
 * never uncover a blank edge, and it lets far-off mountains cast shadows in.
 *
 * For every pixel the graphics card walks toward the sun and checks whether
 * anything is in the way. That only happens when the time or area changes;
 * moving the map just moves the finished pictures. All graphics-card work is
 * done inside prerender and render, where the map expects it.
 */
import { elevationTile, mercX, mercY } from './terrain'
import { bodyEcef, unit } from './skyFrame'

export const SHADE_ZOOM = 8            // hills are too small to matter further out
const BUILDING_ZOOM = 14.5
const WORLD_M = 40030173.6
const WIDE = 768                       // size of the coarse picture

const QUAD = `#version 300 es
in vec2 a; out vec2 uv; uniform mat4 matrix; uniform float flat_;
void main() { uv = a; gl_Position = flat_ > .5 ? vec4(a * 2. - 1., 0., 1.) : matrix * vec4(a, 0., 1.); }`

const SHADE = smooth => `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 uv; out vec4 color;
uniform sampler2D near, wide;
uniform vec4 box;                  // west, north, width, height in world units
uniform vec4 toWide;               // scale and shift from this picture to the wide one
uniform vec3 sun;                  // Earth-fixed direction to the sun
uniform float highest, stepM;
const float PI = 3.14159265;
float tap(sampler2D t, vec2 a) {
  ${smooth ? 'return texture(t, a).r;' : `// iPhones can't smooth this kind of picture, so do it by hand
  ivec2 top = textureSize(t, 0) - 1; vec2 p = a * vec2(top + 1) - .5, f = fract(p); ivec2 i = ivec2(floor(p));
  #define AT(x, y) texelFetch(t, clamp(i + ivec2(x, y), ivec2(0), top), 0).r
  return mix(mix(AT(0, 0), AT(1, 0), f.x), mix(AT(0, 1), AT(1, 1), f.x), f.y);`}
}
// Everything stays in 0 to 1 picture units. World units run out of precision
// at street level.
float ground(vec2 a) {
  if (a.x > 0. && a.y > 0. && a.x < 1. && a.y < 1.) return tap(near, a);
  return tap(wide, a * toWide.xy + toWide.zw);
}
void main() {
  vec2 m = box.xy + uv * box.zw;
  float lng = (m.x - .5) * 2. * PI, lat = atan(sinh((.5 - m.y) * 2. * PI));
  float cl = cos(lat), sl = sin(lat), co = cos(lng), so = sin(lng);
  float e = dot(sun, vec3(-so, co, 0.)), n = dot(sun, vec3(-sl * co, -sl * so, cl)), up = dot(sun, vec3(cl * co, cl * so, sl));
  float level = max(length(vec2(e, n)), 1e-4), alt = degrees(atan(up, level));
  alt += alt > -2. ? 1.02 / tan(radians(alt + 10.3 / (alt + 5.11))) / 60. : 0.;       // air lifts the low sun
  float down = smoothstep(.27, -.27, alt);
  if (down > .99) { color = vec4(1.); return; }
  float rise = tan(radians(max(alt, .02)));
  vec2 dir = vec2(e, -n) / level / (${WORLD_M} * cl * box.zw);        // picture units per meter
  float h0 = ground(uv) + 1.5, clear = 1., d = stepM;
  for (int i = 0; i < 340; i++) {
    float ray = h0 + d * rise + d * d * 6.8e-8;           // Earth curves away beneath the ray
    if (ray > highest) break;
    vec2 q = uv + dir * d, b = q * toWide.xy + toWide.zw;
    if (b.x < 0. || b.y < 0. || b.x > 1. || b.y > 1.) break;
    clear = min(clear, (ray - ground(q)) / d);
    if (clear < -.006) break;
    d += max(stepM, d * .02);
  }
  color = vec4(max(down, 1. - smoothstep(-.0046, .0046, clear)));      // the sun is half a degree wide, so edges are soft
}`

const SHOW = `#version 300 es
precision highp float; in vec2 uv; out vec4 color; uniform sampler2D sharp, coarse; uniform vec4 toNear; uniform float strength;
float inside(vec2 a, float soft) { vec2 e = min(a, 1. - a); return smoothstep(0., soft, min(e.x, e.y)); }
void main() {
  vec2 n = uv * toNear.xy + toNear.zw;
  float a = mix(texture(coarse, uv).r, texture(sharp, n).r, inside(n, .04)) * strength * inside(uv, .06);
  color = vec4(vec3(.075, .10, .29) * a, a);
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
  const n = 2 ** z, x0 = Math.floor(x * n - 0.01), y0 = Math.floor(y * n - 0.01)
  const cols = Math.floor((x + w) * n + 0.01) - x0 + 1, rows = Math.floor((y + h) * n + 0.01) - y0 + 1
  const tiles = await Promise.all(Array.from({ length: cols * rows }, (_, i) => elevationTile(z, x0 + i % cols, y0 + Math.floor(i / cols))))
  const GW = cols * 256, GH = rows * 256, grid = new Float32Array(GW * GH)
  tiles.forEach((t, i) => {
    if (t) for (let r = 0; r < 256; r++) grid.set(t.subarray(r * 256, r * 256 + 256), (Math.floor(i / cols) * 256 + r) * GW + (i % cols) * 256)
  })
  const out = new Float32Array(W * H), clamp = (v, hi) => Math.max(0, Math.min(hi, v))
  const ix = new Int32Array(W), fx = new Float32Array(W)
  for (let i = 0; i < W; i++) { const g = clamp(((x + w * (i + 0.5) / W) * n - x0) * 256 - 0.5, GW - 1.001); ix[i] = g; fx[i] = g - ix[i] }
  let top = 0
  for (let j = 0; j < H; j++) {
    const g = clamp(((y + h * (j + 0.5) / H) * n - y0) * 256 - 0.5, GH - 1.001), iy = Math.floor(g), fy = g - iy, r = iy * GW
    for (let i = 0; i < W; i++) {
      const k = r + ix[i], f = fx[i]
      const e = Math.max(-430, (grid[k] * (1 - f) + grid[k + 1] * f) * (1 - fy) + (grid[k + GW] * (1 - f) + grid[k + GW + 1] * f) * fy)
      out[j * W + i] = e
      if (e > top) top = e
    }
  }
  return { data: out, top, missing: tiles.every(t => !t) }
}

export class ShadeLayer {
  id = 'shade'
  type = 'custom'
  renderingMode = '2d'
  onStatus = () => {}
  spot = null                          // [lng, lat] to report on

  onAdd(map) { this.map = map; this.refresh() }

  // ── Loading heights ──

  view() {
    const b = this.map.getBounds(), x = mercX(b.getWest()), y = mercY(b.getNorth())
    return [x, y, mercX(b.getEast()) - x, mercY(b.getSouth()) - y]
  }

  /** Is the sharp picture still good for what's on screen? */
  fits(slack) {
    if (!this.at) return false
    const [x, y, w, h] = this.view(), [bx, by, bw, bh] = this.at.box
    return x >= bx + bw * slack && y >= by + bh * slack && x + w <= bx + bw * (1 - slack) && y + h <= by + bh * (1 - slack) && Math.abs(this.map.getZoom() - this.at.zoom) < (slack ? 0.35 : 0.9)
  }

  moving() { if (this.map && !this.fits(0)) this.refresh() }
  stopped() { if (this.map && !this.fits(0.05)) this.refresh() }

  /** Buildings stream in after the map settles, so look again once they have. */
  settled() {
    if (!this.map || this.busy || !this.at || this.map.getZoom() < BUILDING_ZOOM) return
    const n = this.buildings().length
    if (Math.abs(n - this.at.count) > 3) this.refresh()
  }

  buildings() { return this.map.getSource('composite') ? this.map.querySourceFeatures('composite', { sourceLayer: 'building' }) : [] }

  async refresh() {
    const { map } = this
    if (!map) return
    if (map.getZoom() < SHADE_ZOOM) { this.onStatus({ far: true }); return }
    if (this.busy) { this.again = true; return }        // one at a time, then catch up
    this.busy = true
    this.again = false
    if (!this.at) this.onStatus({ loading: true })
    try {
      const [vx, vy, vw, vh] = this.view(), zoom = map.getZoom(), pad = 0.32
      const box = [vx - vw * pad, vy - vh * pad, vw * (1 + 2 * pad), vh * (1 + 2 * pad)], [x, y, w, h] = box
      const px = Math.max(w, h) * 512 * 2 ** zoom, size = Math.min(px, matchMedia('(pointer: coarse)').matches ? 1000 : 1400) / Math.max(w, h)
      const W = Math.max(64, Math.round(w * size)), H = Math.max(64, Math.round(h * size))
      const span = Math.max(vw, vh) * 7, wide = [vx + vw / 2 - span / 2, vy + vh / 2 - span / 2, span, span]
      const [fine, far] = await Promise.all([
        heights(box, W, H, Math.max(4, Math.min(13, Math.round(zoom + 0.2)))),
        heights(wide, WIDE, WIDE, Math.max(2, Math.min(12, Math.round(Math.log2(3 / span))))),
      ])
      if (!this.map) return
      if (fine.missing) { this.onStatus({ failed: true }); return }
      const list = zoom >= BUILDING_ZOOM ? this.buildings() : []
      const { tall, guess } = this.addBuildings(list, fine.data, box, W, H)
      const meters = WORLD_M * Math.cos(map.getCenter().lat * Math.PI / 180)
      this.next = {
        box, wide, W, H, zoom, count: list.length, fine: fine.data, far: far.data,
        highest: Math.max(fine.top, far.top) + tall + 2, step: w / W * meters * 0.8, wideStep: span / WIDE * meters * 0.8,
      }
      this.facts = { buildings: tall > 0, guess }
      this.dirty = true
      map.triggerRepaint()
    } finally {
      this.busy = false
      if (this.again) this.refresh()
    }
  }

  /** Draw building footprints in shades that stand for height, then add them on. */
  addBuildings(list, data, [x, y, w, h], W, H) {
    if (!list.length) return { tall: 0, guess: false }
    const g = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true })
    g.fillRect(0, 0, W, H)               // solid black first: over nothing, soft edges read back as towers
    g.globalCompositeOperation = 'lighten'
    let tall = 0, known = 0
    for (const f of list) {
      if (f.properties.underground === 'true') continue
      const m = Math.min(255, Math.round(f.properties.height ?? 5))
      tall = Math.max(tall, m)
      if (m > 4) known++                 // 3 m is what the map says when nobody has measured
      g.fillStyle = `rgb(${m},0,0)`
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []
      for (const poly of polys) {
        g.beginPath()
        for (const ring of poly) ring.forEach(([ln, la], i) => { const px = (mercX(ln) - x) / w * W, py = (mercY(la) - y) / h * H; i ? g.lineTo(px, py) : g.moveTo(px, py) })
        g.fill('evenodd')
      }
    }
    const px = g.getImageData(0, 0, W, H).data
    for (let i = 0; i < W * H; i++) data[i] += px[i * 4]
    return { tall, guess: known < list.length * 0.35 }
  }

  // ── Time ──

  /** While the clock is running or being dragged, a rougher picture keeps up; it sharpens when it stops. */
  setDate(date) {
    const now = performance.now()
    this.sun = unit(bodyEcef.Sun(+date))
    this.rough = now - (this.lastSet ?? -1e9) < 250
    this.lastSet = now
    clearTimeout(this.sharpen)
    if (this.rough) this.sharpen = setTimeout(() => { this.rough = false; this.dirty = true; this.map?.triggerRepaint() }, 220)
    this.dirty = true
    this.map?.triggerRepaint()
  }

  setSpot(spot) { this.spot = spot; this.dirty = true; this.map?.triggerRepaint() }

  // ── Drawing ──

  setup(gl) {
    this.smooth = !!gl.getExtension('OES_texture_float_linear')
    this.calc = program(gl, SHADE(this.smooth)); this.show = program(gl, SHOW)
    this.quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    const texture = filter => {
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const k of ['MIN_FILTER', 'MAG_FILTER']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], filter)
      for (const k of ['WRAP_S', 'WRAP_T']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl.CLAMP_TO_EDGE)
      return t
    }
    const raw = this.smooth ? gl.LINEAR : gl.NEAREST
    this.tex = { fine: texture(raw), far: texture(raw), sharp: texture(gl.LINEAR), coarse: texture(gl.LINEAR) }
    this.target = gl.createFramebuffer()
    this.vao = gl.createVertexArray()
    this.gl = gl
  }

  prerender(gl) {
    if (!this.dirty || !this.sun || !(this.at || this.next)) return
    if (!this.gl) this.setup(gl)
    this.dirty = false
    gl.activeTexture(gl.TEXTURE0)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
    if (this.next) {
      const { fine, far, ...at } = this.next
      for (const [t, data, w, h] of [[this.tex.fine, fine, at.W, at.H], [this.tex.far, far, WIDE, WIDE]]) {
        gl.bindTexture(gl.TEXTURE_2D, t)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, data)
      }
      this.at = at; this.next = null
    }
    const { box, wide, W, H, highest, step, wideStep } = this.at, k = this.rough ? 0.5 : 1
    for (const s of ['BLEND', 'DEPTH_TEST', 'STENCIL_TEST', 'SCISSOR_TEST', 'CULL_FACE']) gl.disable(gl[s])
    gl.colorMask(true, true, true, true)
    gl.useProgram(this.calc.p)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target)
    gl.uniform3fv(this.calc.u('sun'), this.sun); gl.uniform1f(this.calc.u('highest'), highest); gl.uniform1f(this.calc.u('flat_'), 1)
    gl.uniform1i(this.calc.u('near'), 0); gl.uniform1i(this.calc.u('wide'), 1)
    const pass = (out, w, h, src, area, stepM, toWide) => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, out)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0)
      gl.bindTexture(gl.TEXTURE_2D, src)
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.far)
      gl.viewport(0, 0, w, h)
      gl.uniform4fv(this.calc.u('box'), area); gl.uniform4fv(this.calc.u('toWide'), toWide); gl.uniform1f(this.calc.u('stepM'), stepM)
      this.draw(gl)
    }
    pass(this.tex.coarse, WIDE, WIDE, this.tex.far, wide, wideStep, [1, 1, 0, 0])
    pass(this.tex.sharp, Math.round(W * k), Math.round(H * k), this.tex.fine, box, step, [box[2] / wide[2], box[3] / wide[3], (box[0] - wide[0]) / wide[2], (box[1] - wide[1]) / wide[3]])
    this.report(gl, box, Math.round(W * k), Math.round(H * k))
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Read the shade back at the chosen spot, so it can be said in words. */
  report(gl, [x, y, w, h], W, H) {
    let value = null
    if (this.spot) {
      const u = (mercX(this.spot[0]) - x) / w, v = (mercY(this.spot[1]) - y) / h
      if (u > 0 && v > 0 && u < 1 && v < 1) {
        const px = new Uint8Array(4)
        gl.readPixels(Math.floor(u * W), Math.floor(v * H), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
        value = px[0] / 255
      }
    }
    const status = { ...this.facts, spot: value == null ? null : value > 0.5 }
    setTimeout(() => this.map && this.onStatus(status))
  }

  draw(gl) {
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  render(gl, matrix) {
    if (!this.at || !this.gl || this.map.getZoom() < SHADE_ZOOM - 1) return
    // Shift the matrix to this box's corner first: world units are too coarse
    // for the graphics card once you're down at street level
    const { box, wide } = this.at, [x, y, w, h] = wide, m = Array.from(matrix), out = m.slice()
    for (let i = 0; i < 4; i++) { out[i] = m[i] * w; out[4 + i] = m[4 + i] * h; out[12 + i] = m[i] * x + m[4 + i] * y + m[12 + i] }
    const { show } = this
    gl.useProgram(show.p)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex.sharp); gl.uniform1i(show.u('sharp'), 0)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.coarse); gl.uniform1i(show.u('coarse'), 1)
    gl.uniform4f(show.u('toNear'), w / box[2], h / box[3], (x - box[0]) / box[2], (y - box[1]) / box[3])
    gl.uniformMatrix4fv(show.u('matrix'), false, out); gl.uniform1f(show.u('flat_'), 0)
    gl.uniform1f(show.u('strength'), 0.46 * Math.max(0, Math.min(1, this.map.getZoom() - SHADE_ZOOM + 1)))
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    for (const s of ['DEPTH_TEST', 'STENCIL_TEST', 'CULL_FACE']) gl.disable(gl[s])
    this.draw(gl)
  }

  onRemove(_, gl) {
    clearTimeout(this.sharpen)
    if (this.gl) {
      Object.values(this.tex).forEach(t => gl.deleteTexture(t))
      gl.deleteFramebuffer(this.target); gl.deleteBuffer(this.quad); gl.deleteVertexArray(this.vao)
      gl.deleteProgram(this.calc.p); gl.deleteProgram(this.show.p)
    }
    this.map = this.gl = this.at = this.next = null
  }
}
