// The developer: one WebGL shader that turns a camera frame into a film photo. The live
// viewfinder and the full-size photo run exactly the same maths, so what you see is what
// you get. All sizes are fractions of the picture, so a 1000 px preview and a 4000 px photo
// look alike.

export interface Look {
  exposure: number;
  contrast: number;
  saturation: number;
  warmth: number;
  tint: number;
  fade: number;
  rolloff: number;
  shadows: [number, number, number];
  highlights: [number, number, number];
  mono: [number, number, number];
  grain: number;
  grainSize: number;
  halation: number;
  vignette: number;
  soften: number;
}

export interface Extras {
  /** 0..1 strength of a light leak, 0 for none. */
  leak: number;
  /** Seed for the leak's position and the grain pattern. */
  seed: number;
  /** Extra grain on top of the stock's, 0..1 (user setting). */
  grainBoost: number;
}

/** Part of the source to use, in source pixels. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec4 u_crop;      // x, y, w, h in texture UV
uniform float u_mirror;
uniform vec2 u_res;       // output pixels
uniform float u_exposure, u_contrast, u_saturation, u_warmth, u_tint, u_fade, u_rolloff;
uniform vec3 u_shadows, u_highlights, u_mono;
uniform float u_grain, u_grainSize, u_halation, u_vignette, u_soften;
uniform float u_leak, u_seed;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + u_seed);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 src(vec2 uv) {
  float x = mix(uv.x, 1.0 - uv.x, u_mirror);
  return u_crop.xy + vec2(x, uv.y) * u_crop.zw;
}

vec3 sampleSoft(vec2 uv, float r) {
  vec3 c = texture2D(u_tex, src(uv)).rgb * 0.36;
  vec2 d = vec2(r * u_res.y / u_res.x, r);
  c += texture2D(u_tex, src(uv + vec2(d.x, 0.0))).rgb * 0.16;
  c += texture2D(u_tex, src(uv - vec2(d.x, 0.0))).rgb * 0.16;
  c += texture2D(u_tex, src(uv + vec2(0.0, d.y))).rgb * 0.16;
  c += texture2D(u_tex, src(uv - vec2(0.0, d.y))).rgb * 0.16;
  return c;
}

float shoulder(float x, float knee) {
  if (x <= knee) return x;
  float s = 1.0 - knee;
  return knee + s * (1.0 - exp(-(x - knee) / s));
}

void main() {
  vec2 uv = v_uv;
  vec3 c = u_soften > 0.001 ? sampleSoft(uv, u_soften * 0.0022) : texture2D(u_tex, src(uv)).rgb;

  // Halation: a red-orange glow that bleeds out of bright areas.
  if (u_halation > 0.001) {
    float r = 0.012;
    vec2 d = vec2(r * u_res.y / u_res.x, r);
    float glow = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982;
      vec3 s = texture2D(u_tex, src(uv + vec2(cos(a), sin(a)) * d)).rgb;
      glow += max(dot(s, LUMA) - 0.72, 0.0);
    }
    c += vec3(1.0, 0.32, 0.12) * glow * 0.16 * u_halation;
  }

  c *= exp2(u_exposure);
  c *= vec3(1.0 + 0.12 * u_warmth + 0.03 * u_tint, 1.0 - 0.06 * u_tint, 1.0 - 0.14 * u_warmth + 0.03 * u_tint);

  c = (c - 0.5) * u_contrast + 0.5;
  float knee = 1.0 - 0.45 * u_rolloff;
  c = vec3(shoulder(c.r, knee), shoulder(c.g, knee), shoulder(c.b, knee));
  c = clamp(c, 0.0, 1.2);

  float lum = dot(c, LUMA);
  if (u_mono.r + u_mono.g + u_mono.b > 0.0) {
    c = vec3(dot(c, u_mono));
    lum = c.r;
  } else {
    c = mix(vec3(lum), c, u_saturation);
  }
  c += u_shadows * (1.0 - smoothstep(0.0, 0.55, lum)) + u_highlights * smoothstep(0.45, 1.0, lum);
  c = u_fade + c * (1.0 - u_fade);

  vec2 p = (uv - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float aspect = u_res.x / u_res.y;
  float edge = length(p) / length(vec2(max(aspect, 1.0) * 0.5, 0.5));
  c *= 1.0 - u_vignette * 0.75 * smoothstep(0.45, 1.05, edge);

  // Light leak: a warm flare spilling in from one edge.
  if (u_leak > 0.001) {
    float side = floor(fract(u_seed * 7.13) * 4.0);
    vec2 at = side < 1.0 ? vec2(-0.55, fract(u_seed * 3.7) - 0.5)
            : side < 2.0 ? vec2(0.55, fract(u_seed * 5.3) - 0.5)
            : side < 3.0 ? vec2(fract(u_seed * 2.9) - 0.5, -0.55)
            : vec2(fract(u_seed * 6.1) - 0.5, 0.55);
    at *= vec2(aspect, 1.0);
    float dist = length(p - at);
    vec3 col = mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.18, 0.28), fract(u_seed * 11.7));
    vec3 add = col * exp(-dist * dist / 0.09) * u_leak;
    add += vec3(1.0, 0.85, 0.6) * exp(-dist * dist / 0.012) * u_leak * 0.6;
    c = 1.0 - (1.0 - clamp(c, 0.0, 1.0)) * (1.0 - clamp(add, 0.0, 1.0));
  }

  // Grain: luminance noise, strongest in the mid-tones, sized against a 1500 px frame.
  if (u_grain > 0.001) {
    vec2 g = uv * vec2(aspect, 1.0) * (1500.0 / (u_grainSize * max(aspect, 1.0)));
    float n = noise(g) * 0.65 + noise(g * 2.1 + 17.0) * 0.35 - 0.5;
    float mid = 1.0 - abs(dot(c, LUMA) - 0.5) * 1.3;
    c += n * u_grain * 0.22 * max(mid, 0.25);
  }

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
  return s;
}

export class Developer {
  readonly gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private tex: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  readonly maxSize: number;

  constructor(public canvas: HTMLCanvasElement, keep = false) {
    const gl = canvas.getContext("webgl", {
      preserveDrawingBuffer: keep,
      antialias: false,
      alpha: false,
      premultipliedAlpha: false,
    });
    if (!gl) throw new Error("WebGL is not available");
    this.gl = gl;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, dims[0], dims[1]);
    for (const n of [
      "u_tex", "u_crop", "u_mirror", "u_res", "u_exposure", "u_contrast", "u_saturation", "u_warmth", "u_tint",
      "u_fade", "u_rolloff", "u_shadows", "u_highlights", "u_mono", "u_grain", "u_grainSize", "u_halation",
      "u_vignette", "u_soften", "u_leak", "u_seed",
    ]) this.loc[n] = gl.getUniformLocation(prog, n);
  }

  /**
   * Draws `source` through the film look into the canvas (sized `w` x `h` pixels).
   * The source's crop region is mapped onto the whole canvas.
   */
  render(
    source: TexImageSource,
    srcW: number,
    srcH: number,
    crop: Crop,
    look: Look,
    extras: Extras,
    w: number,
    h: number,
    mirror = false,
  ): void {
    const gl = this.gl;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
    const L = this.loc;
    gl.uniform1i(L.u_tex, 0);
    // UV origin is bottom-left after the flip, so y counts up from the bottom.
    gl.uniform4f(L.u_crop, crop.x / srcW, 1 - (crop.y + crop.h) / srcH, crop.w / srcW, crop.h / srcH);
    gl.uniform1f(L.u_mirror, mirror ? 1 : 0);
    gl.uniform2f(L.u_res, w, h);
    gl.uniform1f(L.u_exposure, look.exposure);
    gl.uniform1f(L.u_contrast, look.contrast);
    gl.uniform1f(L.u_saturation, look.saturation);
    gl.uniform1f(L.u_warmth, look.warmth);
    gl.uniform1f(L.u_tint, look.tint);
    gl.uniform1f(L.u_fade, look.fade);
    gl.uniform1f(L.u_rolloff, look.rolloff);
    gl.uniform3fv(L.u_shadows, look.shadows);
    gl.uniform3fv(L.u_highlights, look.highlights);
    gl.uniform3fv(L.u_mono, look.mono);
    gl.uniform1f(L.u_grain, Math.min(1, look.grain + extras.grainBoost * 0.5));
    gl.uniform1f(L.u_grainSize, look.grainSize);
    gl.uniform1f(L.u_halation, look.halation);
    gl.uniform1f(L.u_vignette, look.vignette);
    gl.uniform1f(L.u_soften, look.soften);
    gl.uniform1f(L.u_leak, extras.leak);
    gl.uniform1f(L.u_seed, extras.seed);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/** The largest centred crop of a `w` x `h` image with this width:height ratio. */
export function centreCrop(w: number, h: number, ratio: number): Crop {
  if (w / h > ratio) {
    const cw = Math.round(h * ratio);
    return { x: Math.round((w - cw) / 2), y: 0, w: cw, h };
  }
  const ch = Math.round(w / ratio);
  return { x: 0, y: Math.round((h - ch) / 2), w, h: ch };
}
