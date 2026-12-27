import { getMobileGpuProfile, type WorldSensoryStyle } from './worldMotionPrefs';

export interface WorldAmbientFrameParams {
  world: WorldSensoryStyle;
  timeSec: number;
  /** Continuous smoothed vertical scroll offset (normalized viewport heights, never modulo-wrapped) */
  scrollOffset: number;
  /** Smoothly damped vertical scroll velocity (normalized viewport heights/sec) */
  scrollVelY: number;
  /** Smoothly damped parallax X [-1..1] from pointer or phone tilt */
  parallaxX: number;
  /** Smoothly damped parallax Y [-1..1] from pointer or phone tilt */
  parallaxY: number;
  /** Last tap/click normalized X [0..1] */
  tapX: number;
  /** Last tap/click normalized Y [0..1] */
  tapY: number;
  /** Seconds elapsed since last tap (>0.85 = inactive) */
  tapAgeSec: number;
  /** Live Web Audio bass [0..1] */
  audioBass: number;
  /** Live Web Audio beat transient [0..1] */
  audioBeat: number;
}

interface AmbientPalette {
  index: number;
  coreRgb: readonly [number, number, number];
  midRgb: readonly [number, number, number];
  outerRgb: readonly [number, number, number];
  driftY: number; // positive = rise upward in CSS screen space
  driftX: number;
  swayAmp: number;
  cssColorA: string;
  cssColorB: string;
}

const AMBIENT_PALETTES: Record<WorldSensoryStyle, AmbientPalette> = {
  tsukuyomi: {
    index: 0,
    coreRgb: [1.0, 0.86, 0.90],
    midRgb: [0.95, 0.12, 0.22],
    outerRgb: [0.42, 0.02, 0.08],
    driftY: 0.068,
    driftX: -0.024,
    swayAmp: 0.036,
    cssColorA: 'rgba(244, 63, 94, 0.78)',
    cssColorB: 'rgba(255, 228, 230, 0.72)',
  },
  baryon: {
    index: 1,
    coreRgb: [1.0, 0.98, 0.82],
    midRgb: [1.0, 0.48, 0.08],
    outerRgb: [0.82, 0.14, 0.03],
    driftY: 0.115,
    driftX: 0.015,
    swayAmp: 0.044,
    cssColorA: 'rgba(251, 146, 60, 0.82)',
    cssColorB: 'rgba(254, 240, 138, 0.78)',
  },
  jiraiya: {
    index: 2,
    coreRgb: [1.0, 0.99, 0.86],
    midRgb: [0.98, 0.80, 0.20],
    outerRgb: [0.28, 0.84, 0.42],
    driftY: 0.062,
    driftX: 0.010,
    swayAmp: 0.032,
    cssColorA: 'rgba(250, 204, 21, 0.76)',
    cssColorB: 'rgba(134, 239, 172, 0.72)',
  },
  hinata: {
    index: 3,
    coreRgb: [1.0, 0.96, 0.98],
    midRgb: [0.98, 0.44, 0.72],
    outerRgb: [0.99, 0.74, 0.30],
    driftY: -0.052, // soft falling sakura petals + warm golden fireflies
    driftX: 0.028,
    swayAmp: 0.052,
    cssColorA: 'rgba(244, 114, 182, 0.74)',
    cssColorB: 'rgba(253, 224, 71, 0.68)',
  },
  'shadow-monarch': {
    index: 4,
    coreRgb: [0.76, 0.97, 1.0],
    midRgb: [0.54, 0.24, 1.0],
    outerRgb: [0.16, 0.56, 0.98],
    driftY: 0.095,
    driftX: 0.008,
    swayAmp: 0.034,
    cssColorA: 'rgba(56, 189, 248, 0.82)',
    cssColorB: 'rgba(167, 139, 250, 0.78)',
  },
  saitama: {
    index: 5,
    coreRgb: [1.0, 0.95, 0.82],
    midRgb: [0.88, 0.68, 0.36],
    outerRgb: [0.78, 0.28, 0.16],
    driftY: 0.042,
    driftX: 0.022,
    swayAmp: 0.04,
    cssColorA: 'rgba(217, 169, 98, 0.46)',
    cssColorB: 'rgba(245, 158, 11, 0.38)',
  },
};

const TIER_AMBIENT_COUNT = {
  lite: 44,
  balanced: 78,
  high: 120,
} as const;

const AMBIENT_VERT_GLSL300 = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
// aSeedA: x=baseX(0..1), y=baseY(0..1), z=depth(0.25..1.0), w=sizeNorm(0..1)
layout(location = 1) in vec4 aSeedA;
// aSeedB: x=speedMul(0.5..1.5), y=phase(0..1), z=colorMix(0..1), w=spinDir(<0.5 ? -1 : 1)
layout(location = 2) in vec4 aSeedB;

uniform vec4 uTimeDrift;  // x=timeSec, y=driftY, z=driftX, w=swayAmp
uniform vec4 uInteract;   // x=parallaxX, y=parallaxY, z=scrollOffset, w=aspect
uniform vec4 uTap;        // x=tapX(0..1), y=tapY(0..1), z=tapAgeSec, w=worldIdx
uniform vec4 uAudio;      // x=bass, y=beat, z=invAspect, w=scrollVelY

out vec2 vLocal;
out float vAlpha;
out float vColorMix;
out float vSparkBoost;

const float TWO_PI = 6.28318530718;

void main() {
  float t = uTimeDrift.x;
  float depth = 0.28 + aSeedA.z * 0.72;
  float spd = (0.55 + aSeedB.x * 0.95) * (0.65 + 0.55 * depth);
  float phase = aSeedB.y * TWO_PI;

  // Continuous seamless wrap in [0..1] screen space + scroll inertia + depth parallax
  float x = aSeedA.x + uTimeDrift.z * t * spd + sin(t * (0.8 + aSeedB.x * 0.8) + phase) * uTimeDrift.w * depth;
  x += uInteract.x * 0.048 * depth;
  float y = aSeedA.y - uTimeDrift.y * t * spd - uInteract.z * depth;
  y += uInteract.y * 0.036 * depth;
  x = fract(x);
  y = fract(y);

  // Subtle radial scatter + sparkle impulse when the user taps/clicks near a particle
  float sparkBoost = 0.0;
  float tapAge = uTap.z;
  if (tapAge >= 0.0 && tapAge < 0.78) {
    vec2 toP = vec2((x - uTap.x) * uInteract.w, y - uTap.y);
    float d = length(toP);
    float waveR = 0.03 + tapAge * 0.52;
    float band = 1.0 / (1.0 + pow((d - waveR) * 14.0, 2.0));
    float env = (1.0 - tapAge / 0.78);
    float push = band * env * 0.042 * depth;
    vec2 dir = d > 0.002 ? (toP / d) : vec2(0.0, -1.0);
    x += (dir.x / max(0.4, uInteract.w)) * push;
    y += dir.y * push;
    sparkBoost = band * env * 1.15;
  }

  // Soft edge fade near top/bottom borders so wrap seams are invisible
  float edgeY = smoothstep(0.0, 0.09, y) * smoothstep(1.0, 0.91, y);
  float edgeX = smoothstep(0.0, 0.04, x) * smoothstep(1.0, 0.96, x);

  float twinkle = 0.62 + 0.38 * sin(t * (2.6 + aSeedB.x * 3.1) + phase);
  float audioLift = 1.0 + uAudio.x * 0.28 + uAudio.y * 0.52;
  float size = (0.0034 + aSeedA.w * 0.0068) * depth * (0.9 + 0.32 * sparkBoost) * (1.0 + uAudio.y * 0.24);

  // Slight vertical streak aligned cleanly with screen-space Y when scrolling fast up/down
  float velStretch = 1.0 + min(1.35, abs(uAudio.w) * 0.32 * depth);
  float spinSign = aSeedB.w < 0.5 ? -1.0 : 1.0;
  float rot = phase + t * spinSign * (0.45 + aSeedB.x * 0.65);
  float cs = cos(rot);
  float sn = sin(rot);
  vec2 scaled = vec2(aCorner.x * size, aCorner.y * size);
  vec2 rotated = vec2(scaled.x * cs - scaled.y * sn, (scaled.x * sn + scaled.y * cs) * velStretch);

  vec2 centerClip = vec2(x * 2.0 - 1.0, (1.0 - y) * 2.0 - 1.0);
  gl_Position = vec4(centerClip + vec2(rotated.x * 2.0 * uAudio.z, rotated.y * 2.0), 0.0, 1.0);

  vLocal = aCorner;
  vAlpha = edgeX * edgeY * twinkle * (0.28 + 0.48 * depth) * min(1.55, audioLift + sparkBoost * 0.45);
  vColorMix = aSeedB.z;
  vSparkBoost = sparkBoost + uAudio.y * 0.55;
}
`;

const AMBIENT_FRAG_GLSL300 = `#version 300 es
precision mediump float;

in vec2 vLocal;
in float vAlpha;
in float vColorMix;
in float vSparkBoost;

uniform vec4 uCore;
uniform vec4 uMid;
uniform vec4 uOuter;
uniform float uWorldIdx;

out vec4 fragColor;

void main() {
  vec2 p = vLocal;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float shape = 0.0;
  vec3 col = uMid.rgb;

  if (uWorldIdx < 0.5) {
    // Tsukuyomi: soft glowing crimson ember & razor feather spark
    float ember = 1.0 / (1.0 + r2 * (4.2 + 3.2 * r2));
    float feather = 1.0 - smoothstep(0.32, 0.96, abs(p.x) * 1.15 + abs(p.y) * 0.72);
    shape = mix(ember, feather, step(0.68, vColorMix)) * smoothstep(1.0, 0.35, r2);
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.15, 0.72, shape + vColorMix * 0.2));
    col = mix(col, uCore.rgb, smoothstep(0.55, 0.98, shape + vSparkBoost * 0.35));
  } else if (uWorldIdx < 1.5) {
    // Baryon: incandescent solar plasma spark
    vec2 q = vec2(p.x * 0.85, p.y * 1.2);
    float q2 = dot(q, q);
    shape = (1.0 / (1.0 + q2 * (3.8 + 2.8 * q2))) * smoothstep(1.0, 0.38, r2);
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.12, 0.62, shape));
    col = mix(col, uCore.rgb, smoothstep(0.50, 0.96, shape + vSparkBoost * 0.35));
  } else if (uWorldIdx < 2.5) {
    // Jiraiya: 4-point golden celestial star & emerald sage firefly
    vec2 ap = abs(p);
    float star = 1.0 / (1.0 + (ap.x * 5.2 + ap.y) * 2.4) + 1.0 / (1.0 + (ap.y * 5.2 + ap.x) * 2.4);
    float orb = 1.0 / (1.0 + r2 * 4.8);
    shape = clamp(mix(orb, star * 0.78, step(0.42, vColorMix)), 0.0, 1.0) * smoothstep(1.0, 0.32, r2);
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.25, 0.75, vColorMix));
    col = mix(col, uCore.rgb, smoothstep(0.52, 0.95, shape + vSparkBoost * 0.3));
  } else if (uWorldIdx < 3.5) {
    // Hinata: notched sakura petal + warm golden firefly bokeh
    vec2 q = vec2(p.x * 1.12, p.y - 0.14 * abs(p.x));
    float notch = smoothstep(0.12, 0.30, length(p - vec2(0.0, 0.70)));
    float petal = (1.0 - smoothstep(0.42, 0.94, length(q))) * notch;
    float bokeh = (1.0 / (1.0 + r2 * 4.5)) * smoothstep(1.0, 0.35, r2);
    shape = mix(petal, bokeh, step(0.55, vColorMix));
    col = mix(uMid.rgb, uOuter.rgb, smoothstep(0.42, 0.78, vColorMix));
    col = mix(col, uCore.rgb, smoothstep(0.56, 0.96, shape + vSparkBoost * 0.3));
  } else {
    // Shadow Monarch: electric ice-cyan & royal-violet ARISE mana diamond wisp
    vec2 ap = abs(p);
    float shard = 1.0 - smoothstep(0.26, 0.94, ap.x * 0.92 + ap.y * 1.38);
    float glow = 1.0 / (1.0 + r2 * 4.4);
    shape = clamp(max(shard * 0.86, glow * 0.72), 0.0, 1.0) * smoothstep(1.0, 0.35, r2);
    col = mix(uMid.rgb, uOuter.rgb, vColorMix);
    col = mix(col, uCore.rgb, smoothstep(0.48, 0.95, shape + vSparkBoost * 0.4));
  }

  float a = clamp(shape * vAlpha, 0.0, 0.92);
  if (a <= 0.005) discard;
  fragColor = vec4(col * a, a);
}
`;

function compileAmbientShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string
): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

interface FallbackParticle {
  x: number;
  y: number;
  depth: number;
  size: number;
  speed: number;
  phase: number;
  colorMix: number;
}

/**
 * Lightweight single-draw-call WebGL2 ambient GPU particle engine (with Canvas 2D fallback)
 * that makes settled Grid 4 worlds react physically to scrolling, taps/clicks, tilt/pointer parallax,
 * and live Web Audio bass beats while staying ultra-gentle on mobile GPU/battery.
 */
export class WorldAmbientEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private mode: 'webgl2' | 'fallback-2d' = 'fallback-2d';
  private contextLost = false;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private quadVbo: WebGLBuffer | null = null;
  private instanceVbo: WebGLBuffer | null = null;
  private count = 64;
  private uniforms: {
    timeDrift: WebGLUniformLocation | null;
    interact: WebGLUniformLocation | null;
    tap: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
    core: WebGLUniformLocation | null;
    mid: WebGLUniformLocation | null;
    outer: WebGLUniformLocation | null;
    worldIdx: WebGLUniformLocation | null;
  } | null = null;
  private cachedWorld: WorldSensoryStyle | null = null;
  private fallbackParticles: FallbackParticle[] = [];
  private scrollAccum = 0;
  private lastTimeSec = 0;
  private width = 1;
  private height = 1;
  private onLostBound: (ev: Event) => void;
  private onRestoredBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const profile = getMobileGpuProfile();
    this.count = TIER_AMBIENT_COUNT[profile.tier];

    this.onLostBound = (ev: Event) => {
      ev.preventDefault();
      this.contextLost = true;
    };
    this.onRestoredBound = () => {
      this.contextLost = false;
      this.cachedWorld = null;
      this.initWebGL2();
    };
    canvas.addEventListener('webglcontextlost', this.onLostBound, false);
    canvas.addEventListener('webglcontextrestored', this.onRestoredBound, false);

    if (!this.initWebGL2()) {
      this.mode = 'fallback-2d';
      this.ctx2d = canvas.getContext('2d', { alpha: true });
      this.initFallbackParticles();
    }
  }

  private initFallbackParticles(): void {
    this.fallbackParticles = [];
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    const n = Math.min(48, this.count);
    for (let i = 0; i < n; i++) {
      this.fallbackParticles.push({
        x: rand(),
        y: rand(),
        depth: 0.35 + rand() * 0.65,
        size: 1.8 + rand() * 3.2,
        speed: 0.55 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        colorMix: rand(),
      });
    }
  }

  private initWebGL2(): boolean {
    try {
      const gl = this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'low-power',
      });
      if (!gl) return false;

      const vs = compileAmbientShader(gl, gl.VERTEX_SHADER, AMBIENT_VERT_GLSL300);
      const fs = compileAmbientShader(gl, gl.FRAGMENT_SHADER, AMBIENT_FRAG_GLSL300);
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return false;
      }
      const prog = gl.createProgram();
      if (!prog) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return false;
      }
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        return false;
      }

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
      const quadVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const packed = new Uint16Array(this.count * 8);
      let seed = 4201337;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0xffffffff;
      };
      const q16 = (v: number) => Math.max(0, Math.min(65535, Math.round(v * 65535)));
      for (let i = 0; i < this.count; i++) {
        const base = i * 8;
        packed[base + 0] = q16(rand()); // baseX
        packed[base + 1] = q16(rand()); // baseY
        packed[base + 2] = q16(rand()); // depth
        packed[base + 3] = q16(rand()); // sizeNorm
        packed[base + 4] = q16(rand()); // speedMul
        packed[base + 5] = q16(rand()); // phase
        packed[base + 6] = q16(rand()); // colorMix
        packed[base + 7] = rand() < 0.5 ? 0 : 65535; // spinDir
      }

      const instVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_SHORT, true, 16, 0);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.UNSIGNED_SHORT, true, 16, 8);
      gl.vertexAttribDivisor(2, 1);

      gl.bindVertexArray(null);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      this.gl = gl;
      this.mode = 'webgl2';
      this.program = prog;
      this.vao = vao;
      this.quadVbo = quadVbo;
      this.instanceVbo = instVbo;
      this.uniforms = {
        timeDrift: gl.getUniformLocation(prog, 'uTimeDrift'),
        interact: gl.getUniformLocation(prog, 'uInteract'),
        tap: gl.getUniformLocation(prog, 'uTap'),
        audio: gl.getUniformLocation(prog, 'uAudio'),
        core: gl.getUniformLocation(prog, 'uCore'),
        mid: gl.getUniformLocation(prog, 'uMid'),
        outer: gl.getUniformLocation(prog, 'uOuter'),
        worldIdx: gl.getUniformLocation(prog, 'uWorldIdx'),
      };
      return true;
    } catch {
      return false;
    }
  }

  public resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
    const w = Math.max(1, Math.round(Math.max(1, cssWidth) * dpr));
    const h = Math.max(1, Math.round(Math.max(1, cssHeight) * dpr));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl && !this.contextLost) {
      this.gl.viewport(0, 0, w, h);
    }
  }

  public clear(): void {
    if (this.mode === 'webgl2' && this.gl && !this.contextLost) {
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      return;
    }
    if (this.ctx2d) {
      this.ctx2d.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  public render(params: WorldAmbientFrameParams): void {
    this.lastTimeSec = params.timeSec;
    // Use continuous smoothed scroll offset directly (zero % 100 teleport seams when scrolling up/down!)
    this.scrollAccum = params.scrollOffset;

    const pal = AMBIENT_PALETTES[params.world];
    const w = Math.max(1, this.canvas.width);
    const h = Math.max(1, this.canvas.height);
    const aspect = w / h;

    if (
      this.mode === 'webgl2' &&
      this.gl &&
      !this.contextLost &&
      this.program &&
      this.uniforms &&
      this.vao
    ) {
      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);

      if (this.cachedWorld !== params.world) {
        this.cachedWorld = params.world;
        gl.uniform4f(this.uniforms.core, pal.coreRgb[0], pal.coreRgb[1], pal.coreRgb[2], 1);
        gl.uniform4f(this.uniforms.mid, pal.midRgb[0], pal.midRgb[1], pal.midRgb[2], 1);
        gl.uniform4f(this.uniforms.outer, pal.outerRgb[0], pal.outerRgb[1], pal.outerRgb[2], 1);
        gl.uniform1f(this.uniforms.worldIdx, pal.index);
      }

      gl.uniform4f(
        this.uniforms.timeDrift,
        params.timeSec,
        pal.driftY,
        pal.driftX,
        pal.swayAmp
      );
      gl.uniform4f(
        this.uniforms.interact,
        params.parallaxX,
        params.parallaxY,
        this.scrollAccum,
        aspect
      );
      gl.uniform4f(
        this.uniforms.tap,
        params.tapX,
        params.tapY,
        params.tapAgeSec,
        pal.index
      );
      gl.uniform4f(
        this.uniforms.audio,
        params.audioBass,
        params.audioBeat,
        1 / Math.max(0.4, aspect),
        params.scrollVelY
      );

      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
      gl.bindVertexArray(null);
      return;
    }

    const ctx = this.ctx2d;
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < this.fallbackParticles.length; i++) {
      const pt = this.fallbackParticles[i];
      const spd = pt.speed * (0.65 + 0.5 * pt.depth);
      const rawX =
        pt.x + pal.driftX * params.timeSec * spd + Math.sin(params.timeSec + pt.phase) * pal.swayAmp + params.parallaxX * 0.04 * pt.depth;
      const rawY =
        pt.y - pal.driftY * params.timeSec * spd - this.scrollAccum * pt.depth + params.parallaxY * 0.03 * pt.depth;
      const nx = rawX - Math.floor(rawX);
      const ny = rawY - Math.floor(rawY);
      const alpha = 0.25 + 0.45 * pt.depth * (0.7 + 0.3 * Math.sin(params.timeSec * 3 + pt.phase));
      ctx.globalAlpha = Math.min(0.9, alpha * (1 + params.audioBeat * 0.4));
      ctx.fillStyle = pt.colorMix < 0.55 ? pal.cssColorA : pal.cssColorB;
      ctx.beginPath();
      ctx.arc(nx * w, ny * h, pt.size * pt.depth * (1 + params.audioBeat * 0.25), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  public dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestoredBound);
    if (this.gl) {
      const gl = this.gl;
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.quadVbo) gl.deleteBuffer(this.quadVbo);
      if (this.instanceVbo) gl.deleteBuffer(this.instanceVbo);
      this.gl = null;
    }
    this.ctx2d = null;
  }
}
