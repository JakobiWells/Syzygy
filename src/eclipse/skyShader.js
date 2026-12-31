/**
 * Paints the sky, sun, moon and hills on the graphics card. SkyViewer.jsx works
 * out where everything is; this only colors pixels.
 */
import { COLS, ROWS, FLOOR, FAR_LOG } from './terrain'

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`

const FRAG = `#version 300 es
precision highp float;
uniform vec2 size;            // pixels
uniform float scale;          // pixels per radian at the center
uniform vec2 look;            // direction faced: azimuth, altitude
uniform vec3 sunDir;          // east, north, up
uniform float light;          // share of the sun's disc still showing
uniform float total;          // 1 during totality
uniform vec3 sunAt, moonAt;   // on screen: x, y, radius in pixels
uniform vec3 moonLight;       // direction of sunlight on the moon, as seen here
uniform vec3 umbra;           // Earth's shadow on the moon: offset and radius in moon radii
uniform float hasHills;
uniform float top;            // highest angle in the hills picture
uniform sampler2D hills, ridge;
out vec4 color;
const float PI = 3.14159265;

vec3 sky(vec3 d) {
  float h = max(d.z, 0.);
  float day = smoothstep(-.16, .10, sunDir.z);
  float low = exp(-pow((sunDir.z + .01) / .12, 2.));
  vec3 up = mix(vec3(.024, .034, .092), vec3(.13, .33, .66), day);
  vec3 rim = mix(vec3(.075, .10, .19), vec3(.67, .81, .92), day);
  vec3 c = mix(rim, up, pow(h, .45));
  float facing = dot(normalize(d.xy + 1e-5), normalize(sunDir.xy + 1e-5)) * .5 + .5;
  c = mix(c, vec3(.97, .56, .30), low * exp(-h * 5.5) * (.25 + .75 * facing * facing) * .9);
  float g = max(dot(d, sunDir), 0.);
  c += mix(vec3(1., .66, .34), vec3(1., .92, .72), smoothstep(-.02, .28, sunDir.z)) * (pow(g, 900.) * .30 + pow(g, 30.) * .12) * light * smoothstep(-.12, .02, sunDir.z);
  c *= mix(.16, 1., pow(light, .22));
  // Totality: deep twilight overhead, sunset all the way around
  vec3 t = mix(vec3(.10, .12, .27), vec3(.028, .04, .115), pow(h, .5));
  t = mix(t, vec3(.80, .43, .22), exp(-h * 9.) * .8);
  return mix(c, t, total * day);
}

float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.), f * f * (3. - 2. * f)); }

vec3 corona(vec2 p, float r) {
  float d = length(p) / r;
  if (d < 1.) return vec3(0.);
  float a = atan(p.y, p.x) + .35;
  float reach = 1. + 1.5 * pow(abs(cos(a)), 3.) + .5 * noise(a * 4. + 9.) + .22 * noise(a * 13.);   // longest along the sun's equator
  float glow = 1.15 * pow(d, -5.5) + .42 * exp(-(d - 1.) * 2.4 / reach) + .10 * exp(-(d - 1.) * .75);
  float rays = .82 + .30 * noise(a * 34. + d * .7);
  return vec3(.93, .95, 1.) * glow * mix(1., rays, smoothstep(1., 1.8, d)) + vec3(1., .25, .32) * smoothstep(1.035, 1., d) * .5;
}

float ridgeAt(float az) {
  float f = az / (2. * PI) * float(${COLS}); int i = int(floor(f));
  return mix(texelFetch(ridge, ivec2(i % ${COLS}, 0), 0).r, texelFetch(ridge, ivec2((i + 1) % ${COLS}, 0), 0).r, f - float(i));
}

void main() {
  vec2 p = gl_FragCoord.xy - size * .5;
  vec2 q = p / scale;
  float r2 = dot(q, q);
  vec3 v = vec3(4. * q, 4. - r2) / (4. + r2);                      // stereographic: right, up, forward
  float ca = cos(look.y), sa = sin(look.y);
  float fwd = v.z * ca - v.y * sa;
  vec3 d = vec3(v.x * cos(look.x) + fwd * sin(look.x), fwd * cos(look.x) - v.x * sin(look.x), v.y * ca + v.z * sa);

  float alt = degrees(asin(clamp(d.z, -1., 1.)));
  float az = atan(d.x, d.y); if (az < 0.) az += 2. * PI;
  float px = degrees(1. / scale) * (1. + r2 * .25);                // degrees per pixel here
  float edge = hasHills > .5 ? ridgeAt(az) : 0.;
  float land = smoothstep(px * .6, -px * .6, alt - edge);

  vec3 c = sky(d);
  if (land < 1.) {
    vec2 s = p - sunAt.xy, m = p - moonAt.xy;
    float onSun = smoothstep(.7, -.7, length(s) - sunAt.z), onMoon = smoothstep(.7, -.7, length(m) - moonAt.z);
    float n = length(s) / sunAt.z;
    float high = smoothstep(-.02, .28, sunDir.z);
    c += mix(vec3(1., .55, .16) * .34, vec3(1., .86, .5) * .5, high) * exp(-max(n - 1., 0.) * 2.2) * sqrt(light) * (1. - total);
    c = mix(c, mix(vec3(1., .93, .70), vec3(1., .98, .90), high), onSun * (1. - onMoon) * (1. - total));
    if (total > .5) c = mix(c + corona(m, moonAt.z), vec3(.012, .014, .03), onMoon);
    else {
      vec2 u = m / moonAt.z;
      float face = dot(vec3(u, sqrt(max(0., 1. - dot(u, u)))), moonLight);
      float dark = 1. - smoothstep(-.25, .05, sunDir.z);
      float lit = smoothstep(-.03, .22, face);
      vec3 stone = vec3(.93, .92, .86) * (.9 - .12 * noise(u.x * 5. + 3.) * noise(u.y * 5. + 8.));
      float sh = smoothstep(.16, -.16, length(u - umbra.xy) - umbra.z) * step(.01, umbra.z);
      stone = mix(stone, vec3(.48, .15, .07), sh * .93);
      vec3 face3 = mix(mix(c, vec3(.05, .055, .075), dark), mix(mix(c, vec3(1.), .55), stone, dark), lit);
      c = mix(c, face3, onMoon * (1. - onSun * (1. - dark)));
    }
  }
  if (land > 0.) {
    vec3 g;
    vec3 rim = sky(normalize(vec3(d.xy, .02)));
    if (hasHills > .5) {
      float a = min(alt, edge - .02);
      vec4 t = texture(hills, vec2(az / (2. * PI), (max(a, ${FLOOR.toFixed(1)}) - (${FLOOR.toFixed(1)})) / (top - (${FLOOR.toFixed(1)}))));
      float dist = 40. * exp(t.r * ${FAR_LOG.toFixed(4)});
      vec2 slope = (t.gb * 255. - 128.) / 85.;
      vec3 nrm = normalize(vec3(-slope * 1.6, 1.));
      vec3 amb = sky(vec3(0., 0., 1.)) * .55 + rim * .35;
      float direct = max(dot(nrm, sunDir), 0.) * light * smoothstep(0., .1, sunDir.z) * (1. - total);
      vec3 sunny = mix(vec3(1., .62, .34), vec3(1., .96, .88), smoothstep(0., .35, sunDir.z));
      vec3 soil = mix(vec3(.50, .47, .36), vec3(.46, .43, .38), smoothstep(200., 4000., dist));
      g = soil * (amb * .95 + sunny * direct * 1.05);
      vec3 sea = mix(sky(normalize(vec3(d.xy, max(.05, -d.z)))), vec3(.04, .16, .24) * (amb + .2), .55);
      g = mix(sea, g, t.a);
      g = mix(g, rim * .97, (1. - exp(-dist / 45000.)) * .92);
      g = mix(g, g * .82, smoothstep(-2., -14., alt));
    } else g = rim * vec3(.34, .33, .30);
    c = mix(c, g + vec3(.012, .014, .028), land);
  }
  c += (hash(dot(gl_FragCoord.xy, vec2(12.99, 78.23))) - .5) / 255.;       // hides banding
  color = vec4(c, 1.);
}`

export function createSkyPainter(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const make = (type, src) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }
  const prog = gl.createProgram()
  gl.attachShader(prog, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, make(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog); gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'a')
  const at = gl.getAttribLocation(prog, 'a')
  gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)

  const texture = (unit, filter, wrap) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    for (const k of ['MIN', 'MAG']) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}_FILTER`], filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  texture(0, gl.LINEAR, gl.REPEAT); texture(1, gl.NEAREST, gl.CLAMP_TO_EDGE)
  const u = new Map()
  const loc = n => { if (!u.has(n)) u.set(n, gl.getUniformLocation(prog, n)); return u.get(n) }
  gl.uniform1i(loc('hills'), 0); gl.uniform1i(loc('ridge'), 1)
  let shown = null

  return {
    draw(o) {
      if (o.pano !== shown) {
        shown = o.pano
        if (shown) {
          gl.activeTexture(gl.TEXTURE0)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, COLS, ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, shown.data)
          gl.activeTexture(gl.TEXTURE1)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, COLS, 1, 0, gl.RED, gl.FLOAT, shown.ridge)
        }
      }
      gl.viewport(0, 0, canvas.width, canvas.height)
      for (const [k, v] of Object.entries(o.uniforms)) Array.isArray(v) ? gl[`uniform${v.length}fv`](loc(k), v) : gl.uniform1f(loc(k), v)
      gl.uniform1f(loc('hasHills'), shown ? 1 : 0); gl.uniform1f(loc('top'), shown?.top ?? 1)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext() },
  }
}
