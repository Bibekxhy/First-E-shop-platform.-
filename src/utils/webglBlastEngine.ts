import { getMobileGpuProfile, type WorldSensoryStyle } from './worldMotionPrefs';

export type WebGLBlastPhaseMode = 0 | 1 | 2; // 0 = idle, 1 = buildup, 2 = detonate
export type WebGLGpuTier = 'lite' | 'balanced' | 'high';

export interface WebGLBlastFrameParams {
  world: WorldSensoryStyle;
  phaseMode: WebGLBlastPhaseMode;
  /** Normalized epicenter X in [0..1] (0 = left, 1 = right) */
  originX: number;
  /** Normalized epicenter Y in [0..1] (0 = top, 1 = bottom) */
  originY: number;
  /** Normalized buildup progress [0..1] when phaseMode === 1 */
  buildupProgress: number;
  /** Seconds elapsed since detonation start [0..1.35] when phaseMode === 2 */
  blastSec: number;
  /** Elapsed clock in seconds for smooth vortex animation */
  clockSec: number;
  /** Optional live Web Audio FFT sub-bass energy [0..1] */
  audioBass?: number;
  /** Optional live Web Audio FFT mid/vocal energy [0..1] */
  audioMid?: number;
  /** Optional live Web Audio FFT overall energy [0..1] */
  audioEnergy?: number;
  /** Optional live Web Audio transient beat punch [0..1] */
  audioBeat?: number;
}

interface WorldShaderPreset {
  index: number;
  coreRgb: readonly [number, number, number];
  midRgb: readonly [number, number, number];
  outerRgb: readonly [number, number, number];
  flashRgb: readonly [number, number, number];
  rayFreq: number;
  turbulence: number;
  gravity: number;
  swirl: number;
  peakFlashCss: string;
  waveCss: string;
}

const WORLD_PRESETS: Record<WorldSensoryStyle, WorldShaderPreset> = {
  tsukuyomi: {
    index: 0,
    coreRgb: [1.0, 0.92, 0.94],
    midRgb: [0.92, 0.08, 0.16],
    outerRgb: [0.22, 0.01, 0.04],
    flashRgb: [0.82, 0.05, 0.12],
    rayFreq: 4.2,
    turbulence: 1.75,
    gravity: 0.14,
    swirl: 2.65,
    peakFlashCss: '#180207',
    waveCss: 'rgba(220, 38, 38, 0.92)',
  },
  baryon: {
    index: 1,
    coreRgb: [1.0, 0.98, 0.86],
    midRgb: [1.0, 0.45, 0.06],
    outerRgb: [0.62, 0.1, 0.02],
    flashRgb: [1.0, 0.95, 0.82],
    rayFreq: 4.4,
    turbulence: 1.85,
    gravity: -0.26,
    swirl: 1.65,
    peakFlashCss: '#fefce8',
    waveCss: 'rgba(249, 115, 22, 0.9)',
  },
  jiraiya: {
    index: 2,
    coreRgb: [1.0, 0.99, 0.88],
    midRgb: [0.98, 0.78, 0.14],
    outerRgb: [0.18, 0.72, 0.32],
    flashRgb: [0.99, 0.98, 0.88],
    rayFreq: 3.2,
    turbulence: 1.35,
    gravity: -0.18,
    swirl: 1.9,
    peakFlashCss: '#fefce8',
    waveCss: 'rgba(234, 179, 8, 0.88)',
  },
  hinata: {
    index: 3,
    coreRgb: [1.0, 0.96, 0.98],
    midRgb: [0.96, 0.34, 0.64],
    outerRgb: [0.98, 0.68, 0.22],
    flashRgb: [1.0, 0.94, 0.97],
    rayFreq: 2.9,
    turbulence: 1.25,
    gravity: -0.08,
    swirl: 2.1,
    peakFlashCss: '#fff1f7',
    waveCss: 'rgba(236, 72, 153, 0.86)',
  },
  'shadow-monarch': {
    index: 4,
    coreRgb: [0.78, 0.96, 1.0],
    midRgb: [0.48, 0.18, 0.98],
    outerRgb: [0.06, 0.03, 0.18],
    flashRgb: [0.07, 0.04, 0.18],
    rayFreq: 4.1,
    turbulence: 1.72,
    gravity: -0.22,
    swirl: 2.45,
    peakFlashCss: '#09061a',
    waveCss: 'rgba(99, 102, 241, 0.92)',
  },
  saitama: {
    index: 5,
    coreRgb: [1.0, 0.97, 0.86],
    midRgb: [0.96, 0.24, 0.12],
    outerRgb: [0.76, 0.62, 0.44],
    flashRgb: [0.98, 0.96, 0.92],
    rayFreq: 4.8,
    turbulence: 1.9,
    gravity: 0.36,
    swirl: 1.35,
    peakFlashCss: '#f5ebd8',
    waveCss: 'rgba(239, 68, 68, 0.92)',
  },
};

// Crisp pixel-count budgets per GPU tier (paired with live 60fps frame-budget governor for throttled phones)
const TIER_PIXEL_BUDGET: Record<WebGLGpuTier, number> = {
  lite: 520_000,      // ~530x980 internal -> crisp sprites while staying 60fps on budget GPUs
  balanced: 1_050_000,// ~710x1480 internal -> crisp ~1.75x Retina mobile clarity
  high: 1_900_000,    // ~950x2000 internal -> full 2x Retina sharpness
};

const TIER_PARTICLE_COUNT: Record<WebGLGpuTier, number> = {
  lite: 96,
  balanced: 160,
  high: 240,
};

const LOW_END_GPU_REGEX =
  /Adreno\s*\(TM\)\s*(?:3\d\d|4\d\d|50\d|51\d|610|612|616|618)|Mali-(?:4\d\d|T[678]\d\d|G31|G51|G52|G57|G71|G72)|PowerVR\s*(?:GE8|Rogue)|Apple\s*A(?:9|10|11)\b|Intel\(R\)\s*(?:HD|UHD)\s*Graphics\s*(?:4\d\d|5\d\d|600|605)/i;

const SOFTWARE_WEBGL_REGEX =
  /SwiftShader|llvmpipe|Software|Microsoft Basic Render|Apple Software/i;

const TSUKUYOMI_MANGEKYO_TEX_URL =
  '/assets/category-png/itachi-uchiha/world/mangekyo.webp?v=20261222c';
const TSUKUYOMI_VORTEX_TEX_URL =
  '/assets/category-png/itachi-uchiha/world/amaterasu-vortex-ring.webp?v=20261222c';
const BARYON_CORE_TEX_URL =
  '/assets/category-png/naruto-uzumaki-2/world/baryon-core.webp?v=20261223a';
const BARYON_RING_TEX_URL =
  '/assets/category-png/naruto-uzumaki-2/world/baryon-flame-ring.webp?v=20261223a';
const JIRAIYA_HALO_TEX_URL =
  '/assets/category-png/jiraiya/world/sage-halo.webp?v=20261223b';

// ── PASS 1: ULTRA-FAST MEDIUMP (FP16) LUT-DRIVEN FULLSCREEN BLAST SHADER ──
// Replaces 16+ per-pixel procedural fBM hashes + atan/pow/exp with a SINGLE hardware bilinear
// 256x256 seamless RGBA8 noise LUT lookup + CPU-precomputed per-frame uniform curves (~85% ALU reduction!).
const BLAST_VERT_GLSL300 = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  // Single fullscreen triangle (zero vertex buffer binding overhead)
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = vec2(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5);
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const BLAST_FRAG_GLSL300 = `#version 300 es
precision mediump float;

in highp vec2 vUv;
out vec4 fragColor;

uniform sampler2D uNoiseTex;
uniform sampler2D uMangekyoTex;
uniform sampler2D uVortexRingTex;
uniform vec2 uTexReady;          // x=mangekyoReady(0/1), y=vortexRingReady(0/1)
uniform highp vec4 uSpriteAnim;  // x=eyeRadius, y=ringRadius, z=eyeSpinRad, w=ringSpinRad
uniform highp vec4 uTexMeta;     // xy=spriteCenterUv, z=canvasHeightPx, w=texSizePx
// Static/infrequently changed uniforms (cached on CPU; uploaded only when changed)
uniform highp vec4 uOriginAspect; // xy=originUv, z=aspect, w=worldIdx(0..3)
uniform vec4 uCore;         // rgb + rayFreq
uniform vec4 uMid;          // rgb + turbulence
uniform vec4 uOuter;        // rgb + unused
uniform vec4 uFlash;        // rgb + unused

// Per-frame CPU-precomputed scalar curves (zero pow/ease/mix-by-time per pixel!)
// uFrameA: x=subStage (0=idle, 1=buildup, 2=sakugaInk, 3=opaqueFlash, 4=reveal),
//          y=buildupP OR flashPhase OR revealT,
//          z=clockSec OR tearRadius,
//          w=inhale OR echoRadius
uniform vec4 uFrameA;
// uFrameB: x=maxGatherR OR waveInvWidth,
//          y=ringPhase1 OR ringInvThick,
//          z=ringPhase2 OR veilFade,
//          w=coreInvR OR waveFade
uniform vec4 uFrameB;
// uFrameC: x=anamorphicYScale, y=anamorphicXScale, z=anamorphicFade, w=endKill
uniform vec4 uFrameC;
// uAudio: x=bass, y=mid, z=energy, w=beat (all 0..1 from live Web Audio AnalyserNode)
uniform vec4 uAudio;

// Fast rational bell curve (~4x faster than exp(-x*x) on Mali/Adreno FP16 ALUs)
float fastBell(float x) {
  float x2 = x * x;
  return 1.0 / (1.0 + x2 * (1.25 + 0.55 * x2));
}

// Fast ACES filmic approximation (FP16-safe)
vec3 acesFast(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Exact Porter-Duff premultiplied source-over compositing (zero double-alpha darkening or edge haze!)
vec4 overPremul(vec4 dst, vec4 srcPremul, float opacity, float boost) {
  float a = clamp(srcPremul.a * opacity, 0.0, 1.0);
  vec3 rgb = min(srcPremul.rgb * boost, vec3(srcPremul.a)) * opacity;
  return vec4(rgb + dst.rgb * (1.0 - a), a + dst.a * (1.0 - a));
}

// Razor-sharp highp rotated sprite sampler using analytical textureLod:
// Eliminates BOTH non-uniform branch dFdx/dFdy mip corruption AND diagonal rotation sqrt(2) mip blur!
// Textures are uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL=1 for clean halo-free mipmaps.
vec4 sampleRotatedSprite(sampler2D tex, highp vec2 p, highp float radius, highp float angle) {
  highp vec2 q = p / max(0.001, radius);
  if (abs(q.x) > 1.0 || abs(q.y) > 1.0) return vec4(0.0);
  highp float c = cos(angle);
  highp float s = sin(angle);
  highp vec2 uv = vec2(q.x * c - q.y * s, q.x * s + q.y * c) * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
  highp float pxDiam = max(1.0, 2.0 * radius * uTexMeta.z);
  highp float lod = max(0.0, log2(uTexMeta.w / pxDiam) - 0.55);
  return textureLod(tex, uv, lod);
}

// Procedural fallback Mangekyo used ONLY during the first ~40ms if mangekyo.webp hasn't decoded yet
vec4 sampleMangekyoSprite(highp vec2 p, highp float radius, highp float spin) {
  if (uTexReady.x > 0.5) {
    return sampleRotatedSprite(uMangekyoTex, p, radius, spin);
  }
  highp float r = length(p) / max(0.001, radius * 0.85);
  if (r > 1.08) return vec4(0.0);
  highp float ang = atan(p.y, p.x) + spin;
  float iris = smoothstep(1.02, 0.95, r);
  float outerRing = smoothstep(1.02, 0.96, r) * smoothstep(0.84, 0.90, r);
  float blades = smoothstep(0.14, 0.28, sin(3.0 * (ang + r * 2.15)))
               * smoothstep(0.16, 0.28, r) * smoothstep(0.96, 0.88, r);
  float pupilRing = smoothstep(0.24, 0.18, r) * smoothstep(0.11, 0.15, r);
  float ink = clamp(outerRing + blades + pupilRing, 0.0, 1.0);
  vec3 col = mix(vec3(0.88, 0.04, 0.09), vec3(0.015, 0.0, 0.005), ink);
  return vec4(col * iris, iris);
}

// Procedural fallback Baryon nuclear seal used ONLY during the first ~40ms if baryon-core.webp hasn't decoded yet
vec4 sampleBaryonCoreSprite(highp vec2 p, highp float radius, highp float spin) {
  if (uTexReady.x > 0.5) {
    return sampleRotatedSprite(uMangekyoTex, p, radius, spin);
  }
  highp float r = length(p) / max(0.001, radius * 0.88);
  if (r > 1.08) return vec4(0.0);
  highp float ang = atan(p.y, p.x) + spin;
  float disc = smoothstep(1.02, 0.92, r);
  float sealRing = smoothstep(0.84, 0.78, r) * smoothstep(0.62, 0.68, r);
  float petals = smoothstep(0.15, 0.45, sin(8.0 * ang)) * smoothstep(0.66, 0.80, r) * disc;
  float spiral = smoothstep(0.05, 0.55, sin(5.0 * (ang + r * 3.8))) * smoothstep(0.64, 0.14, r);
  float coreHot = smoothstep(0.34, 0.04, r);
  vec3 col = mix(vec3(0.82, 0.16, 0.02), vec3(1.0, 0.56, 0.08), clamp(sealRing + petals * 0.7, 0.0, 1.0));
  col = mix(col, vec3(1.0, 0.96, 0.80), clamp(spiral * 0.7 + coreHot, 0.0, 1.0));
  return vec4(col * disc, disc);
}

// Procedural fallback Mount Myoboku Sage Halo used ONLY during the first ~40ms if sage-halo.webp hasn't decoded yet
vec4 sampleJiraiyaHaloSprite(highp vec2 p, highp float radius, highp float angle) {
  if (uTexReady.x > 0.5) {
    return sampleRotatedSprite(uMangekyoTex, p, radius, angle);
  }
  highp float r = length(p) / max(0.001, radius * 0.88);
  if (r > 1.08) return vec4(0.0);
  highp float ang = atan(p.y, p.x) + angle;
  float disc = smoothstep(1.02, 0.92, r);
  float crown = smoothstep(0.98, 0.90, r) * smoothstep(0.72, 0.80, r) * (0.65 + 0.35 * cos(16.0 * ang));
  float innerRing = smoothstep(0.62, 0.56, r) * smoothstep(0.46, 0.52, r);
  float sageSwirl = smoothstep(0.15, 0.65, sin(4.0 * (ang + r * 3.0))) * smoothstep(0.84, 0.44, r) * smoothstep(0.28, 0.44, r);
  vec3 col = mix(vec3(0.45, 0.28, 0.04), vec3(0.98, 0.82, 0.22), clamp(crown + innerRing, 0.0, 1.0));
  col = mix(col, vec3(0.58, 0.94, 0.34), sageSwirl * 0.65);
  col = mix(col, vec3(1.0, 0.99, 0.86), smoothstep(0.42, 0.06, r) * 0.65);
  return vec4(col * disc, disc);
}

void main() {
  float stage = uFrameA.x;
  if (stage < 0.5) {
    fragColor = vec4(0.0);
    return;
  }

  bool isTsukuyomi = uOriginAspect.w < 0.5;
  bool isBaryon = (uOriginAspect.w > 0.5 && uOriginAspect.w < 1.5);
  bool isJiraiya = (uOriginAspect.w > 1.5 && uOriginAspect.w < 2.5);
  highp vec2 d = (vUv - uOriginAspect.xy) * vec2(uOriginAspect.z, 1.0);
  float distSq = dot(d, d);
  float invDist = inversesqrt(distSq + 0.00015);
  float dist = distSq * invDist;
  vec2 dir = d * invDist;

  // ── STAGE 1: LOCALIZED VOLUMETRIC ENERGY GATHER ON BUTTON 4 ──
  if (stage < 1.5) {
    float p = uFrameA.y;
    float clock = uFrameA.z;
    float inhale = uFrameA.w;
    float maxGatherR = uFrameB.x;

    // Tsukuyomi buildup: starts compact at Grid 4 box level, spinning briskly & razor-sharp,
    // gradually expanding while pulling crimson aura rings, swirling chakra tendrils, and
    // energy streaks inward from across the viewport straight into the eye!
    if (isTsukuyomi) {
      highp vec2 spriteD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      highp float sDist = length(spriteD);
      highp vec2 sDir = spriteD / max(0.001, sDist);
      highp float eyeRadius = uSpriteAnim.x;
      highp float ringRadius = uSpriteAnim.y;
      highp float spinCw = uSpriteAnim.z;
      highp float spinCcw = uSpriteAnim.w;

      vec2 screenCenterD = (vUv - vec2(0.5, 0.48)) * vec2(uOriginAspect.z, 1.0);
      float edgeVignette = smoothstep(0.30, 0.96, length(screenCenterD)) * (0.24 * p + 0.36 * inhale);

      // Start with subtle dark Genjutsu tunnel vignette (premultiplied)
      vec4 outCol = vec4(vec3(0.03, 0.0, 0.008) * edgeVignette, edgeVignette);

      // ── RESTORED AURA-PULLING FIELD (inward-collapsing rings + spiraling chakra suction tendrils) ──
      float pullReach = 0.30 + 0.24 * p + 0.14 * inhale;
      if (sDist < pullReach + 0.08) {
        // Spiraling inward coordinate: radial distance advances OUTWARD in UV so tendrils visually stream INWARD!
        float swirlTwist = 2.4 + 1.8 * p;
        float ca = cos(sDist * swirlTwist - clock * (1.2 + p * 1.4));
        float sa = sin(sDist * swirlTwist - clock * (1.2 + p * 1.4));
        vec2 rotDir = vec2(sDir.x * ca - sDir.y * sa, sDir.x * sa + sDir.y * ca);
        vec2 pullUv = rotDir * (0.28 + sDist * 2.15) + sDir * (clock * (0.68 + p * 0.95));
        vec4 pullLut = texture(uNoiseTex, pullUv);

        // 3 staggered aura rings collapsing continuously from outer field INTO Grid 4
        float rp1 = uFrameB.y;
        float rp2 = uFrameB.z;
        float rp3 = fract(rp1 + 0.333);
        float r1 = rp1 * pullReach;
        float r2 = rp2 * pullReach;
        float r3 = rp3 * pullReach;
        float pullRing1 = fastBell((sDist - r1) * 26.0) * smoothstep(0.0, 0.18, rp1) * (1.0 - rp1 * 0.55);
        float pullRing2 = fastBell((sDist - r2) * 28.0) * smoothstep(0.0, 0.18, rp2) * (1.0 - rp2 * 0.55);
        float pullRing3 = fastBell((sDist - r3) * 30.0) * smoothstep(0.0, 0.18, rp3) * (1.0 - rp3 * 0.55);
        float rings = (pullRing1 + pullRing2 + pullRing3) * (0.45 + 0.65 * pullLut.r);

        // Converging chakra suction rays pulling resource energy straight into the Mangekyo
        float tendrilFade = smoothstep(pullReach + 0.06, max(0.03, eyeRadius * 0.85), sDist);
        float suctionTendrils = pullLut.a * pullLut.a * tendrilFade * (0.42 + 0.68 * p + 0.55 * inhale);
        float ridgeSparks = smoothstep(0.60, 0.90, pullLut.b) * tendrilFade * (0.30 + 0.55 * p);

        float auraEnergy = (rings * (0.46 + 0.64 * p) + suctionTendrils + ridgeSparks) * tendrilFade;
        vec3 auraCol = mix(vec3(0.28, 0.01, 0.04), vec3(0.92, 0.06, 0.14), clamp(auraEnergy * 1.15, 0.0, 1.0));
        auraCol = mix(auraCol, vec3(1.0, 0.82, 0.86), smoothstep(0.72, 1.45, auraEnergy));
        float auraAlpha = clamp(auraEnergy * (0.58 + 0.28 * inhale), 0.0, 0.84);
        outCol = overPremul(outCol, vec4(auraCol * auraAlpha, auraAlpha), 1.0, 1.0);
      }

      // Soft crimson chakra underglow tightly hugging the growing eye
      float glowA = fastBell(sDist / max(0.025, eyeRadius * 1.48)) * (0.36 + 0.44 * p) * 0.56;
      outCol = overPremul(outCol, vec4(vec3(0.88, 0.05, 0.12) * glowA, glowA), 1.0, 1.0);

      // Crisp counter-spinning Amaterasu Crimson Vortex Ring PNG framing the 4th grid box
      if (uTexReady.y > 0.5) {
        vec4 vortexTex = sampleRotatedSprite(uVortexRingTex, spriteD, ringRadius, spinCcw);
        outCol = overPremul(outCol, vortexTex, 0.76 + 0.24 * p, 1.12 + 0.25 * inhale);
      }

      // Razor-sharp Studio Mangekyo Sharingan PNG spinning briskly CW from Grid 4 box level
      vec4 mkTex = sampleMangekyoSprite(spriteD, eyeRadius, spinCw);
      outCol = overPremul(outCol, mkTex, 0.96 + 0.04 * inhale, 1.05 + 0.14 * inhale);

      fragColor = clamp(outCol, 0.0, 1.0);
      return;
    }

    // Baryon Mode buildup (Contained Reactor + Rapid Outward Solar Aura + Nine-Tails Chakra Whisker Arcs):
    // Keeps the Baryon Nuclear Seal spinning neatly inside the Grid 4 box while rapid-fire golden aura waves
    // and jagged Nine-Tails chakra lightning arcs lash rapidly outward at escalating speed!
    if (isBaryon) {
      highp vec2 spriteD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      highp float sDist = length(spriteD);
      highp vec2 sDir = spriteD / max(0.001, sDist);
      highp float coreRadius = uSpriteAnim.x;
      highp float ringRadius = uSpriteAnim.y;
      highp float spinCw = uSpriteAnim.z;
      highp float spinCcw = uSpriteAnim.w;

      vec4 outCol = vec4(0.0);

      // ── 1. RAPIDLY EXPANDING OUTWARD SOLAR AURA WAVES & RISING HEAT CORONA ──
      float auraReach = 0.24 + 0.34 * p + 0.16 * inhale;
      if (sDist < auraReach + 0.06) {
        vec2 flameUv = vec2(spriteD.x * 3.2, spriteD.y * 2.8 + clock * (2.1 + p * 2.2));
        vec4 flameLut = texture(uNoiseTex, flameUv);

        // 3 rapid-fire outward solar pressure waves shooting away from the contained box
        float waveRate = 2.35 + p * 2.55 + inhale * 1.35;
        float op1 = fract(clock * waveRate);
        float op2 = fract(op1 + 0.333);
        float op3 = fract(op1 + 0.667);
        float or1 = mix(coreRadius * 0.95, auraReach, op1 * (0.72 + 0.28 * op1));
        float or2 = mix(coreRadius * 0.95, auraReach, op2 * (0.72 + 0.28 * op2));
        float or3 = mix(coreRadius * 0.95, auraReach, op3 * (0.72 + 0.28 * op3));
        float r1 = fastBell((sDist - or1) * 34.0) * smoothstep(0.0, 0.10, op1) * (1.0 - op1) * (1.0 - op1);
        float r2 = fastBell((sDist - or2) * 34.0) * smoothstep(0.0, 0.10, op2) * (1.0 - op2) * (1.0 - op2);
        float r3 = fastBell((sDist - or3) * 34.0) * smoothstep(0.0, 0.10, op3) * (1.0 - op3) * (1.0 - op3);
        float ripples = (r1 + r2 + r3) * (0.58 + 0.52 * flameLut.r) * (0.48 + 0.62 * p + 0.35 * inhale);

        // Blazing upward-licking heat crown hugging the Nine-Tails Flame Ring
        float upBias = smoothstep(0.50, -0.75, sDir.y);
        float crownFalloff = fastBell(sDist / max(0.032, ringRadius * (1.35 + 0.45 * upBias + 0.35 * p)));
        float flameLick = crownFalloff * (0.48 + 0.62 * flameLut.b) * (0.34 + 0.48 * p + 0.36 * inhale);

        float solarEnergy = ripples + flameLick;
        vec3 solarCol = mix(vec3(0.96, 0.28, 0.02), vec3(1.0, 0.66, 0.10), clamp(solarEnergy * 1.25, 0.0, 1.0));
        solarCol = mix(solarCol, vec3(1.0, 0.98, 0.84), smoothstep(0.54, 1.18, solarEnergy));
        float solarAlpha = clamp(solarEnergy * (0.58 + 0.26 * inhale), 0.0, 0.82);
        outCol = overPremul(outCol, vec4(solarCol * solarAlpha, solarAlpha), 1.0, 1.0);

        // ── 2. NINE-TAILS "CHAKRA WHISKER" ENERGY ARCS (fast jagged Baryon plasma arcs crackling outward!) ──
        float arcReach = 0.20 + 0.32 * p + 0.16 * inhale;
        if (sDist > coreRadius * 0.72 && sDist < arcReach) {
          highp float ang = atan(spriteD.y, spriteD.x);
          // 22fps stepped anime Sakuga crackle cadence so lightning bolts snap sharply frame-to-frame
          float stepT1 = floor(clock * (18.0 + p * 10.0));
          float stepT2 = floor(clock * (24.0 + p * 12.0) + 3.7);
          vec4 arcLut1 = texture(uNoiseTex, vec2(sDist * 4.2 - clock * 3.4, stepT1 * 0.173 + ang * 0.22));
          vec4 arcLut2 = texture(uNoiseTex, vec2(sDist * 5.0 - clock * 4.2, stepT2 * 0.237 - ang * 0.28));

          float zig1 = (arcLut1.g - 0.5) * 0.56 + (arcLut1.b - 0.5) * 0.30;
          float zig2 = (arcLut2.g - 0.5) * 0.62 + (arcLut2.r - 0.5) * 0.32;

          // 6 whisker-like radiating bolts (3 left, 3 right) using seam-free sin(3 * theta)
          float boltWave1 = abs(sin(3.0 * (ang + 0.16 + zig1 * (0.48 + sDist * 3.4))));
          float boltWave2 = abs(sin(3.0 * (ang - 0.32 + zig2 * (0.52 + sDist * 3.8))));
          float boltDist1 = boltWave1 * max(0.018, sDist);
          float boltDist2 = boltWave2 * max(0.018, sDist);

          float core1 = fastBell(boltDist1 * 320.0);
          float glow1 = fastBell(boltDist1 * 76.0);
          float core2 = fastBell(boltDist2 * 300.0);
          float glow2 = fastBell(boltDist2 * 70.0);

          // Fast outward surge pulse running along each crackling bolt
          float surge1 = smoothstep(0.18, 0.82, fract(sDist * 4.4 - clock * (4.6 + p * 3.2) + arcLut1.r * 0.55));
          float surge2 = smoothstep(0.24, 0.86, fract(sDist * 5.2 - clock * (5.4 + p * 3.6) + arcLut2.r * 0.55));

          float radialEnv = smoothstep(coreRadius * 0.72, coreRadius * 1.08, sDist)
                          * smoothstep(arcReach, coreRadius * 1.05, sDist);
          float arcIntensity = (0.45 + 0.55 * p + 0.45 * inhale) * radialEnv;

          float boltCore = clamp((core1 * (0.55 + 0.45 * surge1) + core2 * (0.45 + 0.55 * surge2)) * arcIntensity, 0.0, 1.0);
          float boltGlow = clamp((glow1 * (0.45 + 0.55 * surge1) + glow2 * (0.35 + 0.65 * surge2)) * arcIntensity, 0.0, 1.0);

          vec3 arcCol = mix(vec3(1.0, 0.44, 0.04), vec3(1.0, 0.98, 0.86), clamp(boltCore * 1.45, 0.0, 1.0));
          float arcAlpha = clamp(boltGlow * 0.72 + boltCore * 0.92, 0.0, 0.95);
          outCol = overPremul(outCol, vec4(arcCol * arcAlpha, arcAlpha), 1.0, 1.0);
        }
      }

      // Tight incandescent nuclear white-gold glow hugging the contained Grid 4 box
      float glowA = fastBell(sDist / max(0.020, coreRadius * 1.42)) * (0.52 + 0.38 * p + 0.22 * inhale) * 0.74;
      vec3 glowRgb = mix(vec3(1.0, 0.46, 0.05), vec3(1.0, 0.98, 0.82), smoothstep(coreRadius * 0.90, 0.0, sDist));
      outCol = overPremul(outCol, vec4(glowRgb * glowA, glowA), 1.0, 1.0);

      // Blazing counter-spinning Nine-Tails Flame Ring tightly licking around the Grid 4 box edges
      if (uTexReady.y > 0.5) {
        vec4 flameRingTex = sampleRotatedSprite(uVortexRingTex, spriteD, ringRadius, spinCcw);
        outCol = overPremul(outCol, flameRingTex, 0.88 + 0.12 * p, 1.15 + 0.28 * inhale);
      }

      // Razor-sharp Studio Baryon Nuclear Kurama Seal spinning at high turbine speed neatly INSIDE the box
      vec4 coreTex = sampleBaryonCoreSprite(spriteD, coreRadius, spinCw);
      outCol = overPremul(outCol, coreTex, 0.98 + 0.02 * inhale, 1.08 + 0.20 * inhale);

      fragColor = clamp(outCol, 0.0, 1.0);
      return;
    }

    // Jiraiya Stage 1 (3D Mount Myoboku Heaven Door Harmonized Aura):
    // Zero duplicate halo over Grid 4 — emits ONLY a soft translucent golden-emerald aura breathing
    // around the centered 3D door medallion (0.5, 0.5) so the 3D Heaven Door shines cleanly!
    if (isJiraiya) {
      highp vec2 centerD = (vUv - vec2(0.5, 0.5)) * vec2(uOriginAspect.z, 1.0);
      highp float cDist = length(centerD);
      float enterEase = smoothstep(0.0, 0.92, p);

      vec4 lut = texture(uNoiseTex, vec2((vUv.x - 0.5) * 2.2 + 0.5, vUv.y * 1.15 - clock * 0.34));
      float seamRibbon = fastBell(centerD.x * (18.0 - 7.0 * p)) * (0.45 + 0.55 * lut.a);
      float ringPulse = fastBell((cDist - (0.14 + 0.09 * p)) * 22.0) * (0.42 + 0.58 * lut.b);
      float centerHalo = fastBell(cDist * 3.8) * (0.32 + 0.42 * p + 0.24 * inhale);

      vec3 auraCol = mix(vec3(0.58, 0.96, 0.26), vec3(1.0, 0.93, 0.52), clamp(centerHalo * 1.2 + seamRibbon * 0.7, 0.0, 1.0));
      auraCol = mix(auraCol, vec3(1.0, 0.99, 0.90), clamp(seamRibbon * 0.75, 0.0, 1.0));

      float alpha = clamp((seamRibbon * 0.24 + ringPulse * 0.20 + centerHalo * 0.22) * enterEase * (0.72 + 0.38 * inhale), 0.0, 0.36);
      fragColor = vec4(auraCol * alpha, alpha);
      return;
    }

    if (dist > maxGatherR + 0.05) {
      fragColor = vec4(0.0);
      return;
    }

    // Single LUT lookup for swirling chakra tendrils (zero procedural fBM loop!)
    vec2 swirlUv = dir * (0.35 + dist * 2.4) + vec2(-clock * 0.42, clock * 0.31);
    vec4 lut = texture(uNoiseTex, swirlUv);

    float r1 = uFrameB.y * maxGatherR;
    float r2 = uFrameB.z * maxGatherR;
    float ring1 = fastBell((dist - r1) * 24.0) * (1.0 - uFrameB.y * 0.65);
    float ring2 = fastBell((dist - r2) * 26.0) * (1.0 - uFrameB.z * 0.65);

    float core = fastBell(dist * uFrameB.w) * (0.58 + p * 0.92);
    float rays = lut.a * lut.a * smoothstep(maxGatherR, 0.02, dist) * inhale * 0.95;

    float edgeMask = smoothstep(maxGatherR + 0.04, 0.025, dist);
    float energy = ((ring1 + ring2) * (0.52 + 0.72 * lut.r) * (0.4 + 0.6 * p) + core + rays) * edgeMask;

    vec3 col = mix(uOuter.rgb, uMid.rgb, clamp(energy * 1.1, 0.0, 1.0));
    col = mix(col, uCore.rgb, smoothstep(0.55, 1.35, energy));
    col = acesFast(col * (1.15 + inhale * 0.85));

    float alpha = clamp(energy * 0.92, 0.0, 0.96);
    fragColor = vec4(col * alpha, alpha);
    return;
  }

  // ── STAGE 2: 2-FRAME 100% OPAQUE SAKUGA IMPACT SILHOUETTE (alpha = 1.0) ──
  if (stage < 2.5) {
    float tNorm = uFrameA.y;

    // Tsukuyomi signature: Stark Negative-Film B&W + Blood-Crimson Genjutsu Snap with BOLD step-expansion!
    if (isTsukuyomi) {
      highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec2 cDir = centerD / max(0.001, cDist);
      vec4 lut = texture(uNoiseTex, cDir * (0.34 + cDist * 1.15) - vec2(tNorm * 0.25, tNorm * 0.18));

      // Razor jagged reality-fracture lines splitting the negative B&W void
      float shatterCracks = smoothstep(0.74, 0.90, lut.b * 0.65 + lut.a * 0.55);
      float inkRays = smoothstep(0.42, 0.76, lut.a * 0.82 + lut.r * 0.35);

      // Pure stark Tsukuyomi ink-black & bone-white negative backdrop
      vec3 negCol = mix(vec3(0.015, 0.003, 0.008), vec3(0.94, 0.92, 0.93), inkRays * 0.88);
      negCol = mix(negCol, vec3(0.95, 0.04, 0.11), shatterCracks * 0.94);

      vec4 outCol = vec4(negCol, 1.0);

      // Counter-spinning Amaterasu Crimson Vortex Ring punching outward on the exact audio beat
      if (uTexReady.y > 0.5) {
        vec4 vortex = sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w);
        outCol = overPremul(outCol, vortex, 0.98, 1.22);
      }

      // Giant razor-sharp Studio Mangekyo Sharingan PNG snapping outward on the beat
      vec4 mk = sampleMangekyoSprite(centerD, uSpriteAnim.x, uSpriteAnim.z);
      outCol = overPremul(outCol, mk, 1.0, 1.10);

      fragColor = vec4(clamp(outCol.rgb, 0.0, 1.0), 1.0);
      return;
    }

    // Baryon Mode signature: Blinding Solar White-Gold Supernova Ignition Flash (distinct from Itachi's dark negative snap!)
    if (isBaryon) {
      highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec2 cDir = centerD / max(0.001, cDist);
      vec4 lut = texture(uNoiseTex, cDir * (0.32 + cDist * 0.92) - vec2(tNorm * 0.30, tNorm * 0.22));

      float sunRays = smoothstep(0.32, 0.74, lut.a * 0.86 + lut.r * 0.32);
      float coreBlaze = smoothstep(0.95, 0.06, cDist);
      float shockRim = fastBell((cDist - (0.26 + tNorm * 0.24)) * 12.0);

      // Radiant molten-gold -> incandescent solar white supernova backdrop
      vec3 impactCol = mix(vec3(0.92, 0.30, 0.02), vec3(1.0, 0.98, 0.86), clamp(coreBlaze * 0.72 + sunRays * 0.55, 0.0, 1.0));
      impactCol += vec3(1.0, 0.86, 0.45) * shockRim * 0.55;

      vec4 outCol = vec4(acesFast(impactCol * 1.35), 1.0);

      // Counter-spinning Nine-Tails Flame Ring erupting outward on the exact 1730ms beat drop
      if (uTexReady.y > 0.5) {
        vec4 flameRing = sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w);
        outCol = overPremul(outCol, flameRing, 1.0, 1.24);
      }

      // Giant razor-sharp Studio Baryon Nuclear Kurama Seal surging outward on the beat
      vec4 core = sampleBaryonCoreSprite(centerD, uSpriteAnim.x, uSpriteAnim.z);
      outCol = overPremul(outCol, core, 1.0, 1.14);

      fragColor = vec4(clamp(outCol.rgb, 0.0, 1.0), 1.0);
      return;
    }

    // Jiraiya Stage 2 (Exact 690ms Blast Drop): Translucent Golden-Emerald Door Seam Unlock Flash!
    // Never paints an opaque wall over the 3D Heaven Door (the closed door itself masks the 4-col swap cleanly!)
    if (isJiraiya) {
      highp vec2 centerD = (vUv - vec2(0.5, 0.5)) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec4 lut = texture(uNoiseTex, vec2((vUv.x - 0.5) * 3.0 + 0.5, vUv.y * 1.1 - tNorm * 0.22));

      float seamBeam = fastBell(centerD.x * (11.5 - 4.5 * tNorm)) * (0.65 + 0.35 * lut.a);
      float unlockRing = fastBell((cDist - (0.14 + tNorm * 0.24)) * 15.0) * (0.62 + 0.48 * lut.b);
      float coreFlare = fastBell(cDist * 3.2);

      vec3 col = mix(vec3(0.56, 0.96, 0.28), vec3(1.0, 0.92, 0.46), clamp(coreFlare * 0.9 + seamBeam * 0.6, 0.0, 1.0));
      col = mix(col, vec3(1.0, 0.99, 0.92), clamp(seamBeam * 0.82 + coreFlare * 0.55, 0.0, 1.0));

      float alpha = clamp(seamBeam * 0.48 + unlockRing * 0.36 + coreFlare * 0.32, 0.0, 0.62);
      fragColor = vec4(acesFast(col * 1.25) * alpha, alpha);
      return;
    }

    vec2 rayUv = dir * (0.28 + dist * 0.95) - vec2(tNorm * 0.35, tNorm * 0.22);
    vec4 lut = texture(uNoiseTex, rayUv);
    float sakugaRays = smoothstep(0.32, 0.72, lut.a * 0.75 + lut.r * 0.42);
    float coreBlast = smoothstep(0.34, 0.04, dist);
    float ringCut = fastBell((dist - 0.22 - tNorm * 0.24) * 14.0);

    vec3 darkInk = mix(vec3(0.05, 0.0, 0.01), vec3(0.04, 0.02, 0.01), step(0.5, uOriginAspect.w));
    vec3 brightInk = mix(uCore.rgb, vec3(1.0), 0.68);
    vec3 col = mix(darkInk, brightInk, clamp(sakugaRays * 0.88 + coreBlast, 0.0, 1.0));
    col = mix(col, uMid.rgb * 1.45, ringCut * 0.85);
    fragColor = vec4(acesFast(col * 1.35), 1.0);
    return;
  }

  // ── STAGE 3: 100% OPAQUE IMPACT PEAK (alpha = 1.0 — Atomic Swap Window!) ──
  if (stage < 3.5) {
    float flashPhase = uFrameA.y;

    // Tsukuyomi peak: Blood-Crimson & Obsidian Eclipse continuing the large audio-drop expansion step!
    if (isTsukuyomi) {
      highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec2 cDir = centerD / max(0.001, cDist);
      vec4 lut = texture(uNoiseTex, cDir * (0.42 + cDist * 1.05) + vec2(flashPhase * 0.22, -flashPhase * 0.16));

      float crackWeb = smoothstep(0.68, 0.90, lut.b * 0.75 + lut.g * 0.45);
      float bloodHalo = smoothstep(1.22, 0.06, cDist);
      float flareH = fastBell(centerD.y * 30.0) * fastBell(centerD.x * 2.0);

      vec3 col = mix(vec3(0.04, 0.002, 0.008), vec3(0.78, 0.04, 0.10), bloodHalo * 0.78 + lut.a * 0.20);
      col += vec3(1.0, 0.80, 0.84) * (crackWeb * 0.72 + flareH * 0.62);
      col = acesFast(col * 1.25);

      vec4 outCol = vec4(col, 1.0);

      // Blazing counter-rotating Amaterasu Crimson Vortex Ring expanding boldly around the eye
      if (uTexReady.y > 0.5) {
        vec4 vortex = sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w);
        outCol = overPremul(outCol, vortex, 1.0, 1.18);
      }

      // Giant razor-sharp Studio Mangekyo Sharingan PNG expanding cleanly during the hidden swap
      vec4 mk = sampleMangekyoSprite(centerD, uSpriteAnim.x, uSpriteAnim.z);
      outCol = overPremul(outCol, mk, 1.0, 1.12);

      fragColor = vec4(clamp(outCol.rgb, 0.0, 1.0), 1.0);
      return;
    }

    // Baryon Mode peak: Molten Solar-Gold & Crimson Nuclear Eclipse during the hidden atomic swap window!
    if (isBaryon) {
      highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec2 cDir = centerD / max(0.001, cDist);
      vec4 lut = texture(uNoiseTex, cDir * (0.44 + cDist * 1.08) + vec2(flashPhase * 0.24, -flashPhase * 0.18));

      float plasmaWeb = smoothstep(0.66, 0.88, lut.b * 0.76 + lut.g * 0.46);
      float solarHalo = smoothstep(1.25, 0.06, cDist);
      float flareH = fastBell(centerD.y * 28.0) * fastBell(centerD.x * 1.9);

      vec3 col = mix(vec3(0.08, 0.015, 0.004), vec3(0.98, 0.42, 0.04), solarHalo * 0.82 + lut.a * 0.22);
      col += vec3(1.0, 0.95, 0.76) * (plasmaWeb * 0.78 + flareH * 0.72);
      col = acesFast(col * 1.32);

      vec4 outCol = vec4(col, 1.0);

      // Blazing counter-rotating Nine-Tails Flame Ring expanding boldly around the Baryon seal
      if (uTexReady.y > 0.5) {
        vec4 flameRing = sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w);
        outCol = overPremul(outCol, flameRing, 1.0, 1.22);
      }

      // Giant razor-sharp Studio Baryon Nuclear Kurama Seal expanding cleanly during the hidden swap
      vec4 core = sampleBaryonCoreSprite(centerD, uSpriteAnim.x, uSpriteAnim.z);
      outCol = overPremul(outCol, core, 1.0, 1.15);

      fragColor = vec4(clamp(outCol.rgb, 0.0, 1.0), 1.0);
      return;
    }

    // Jiraiya Stage 3 (40-125ms): Translucent Cathedral Light Pouring Out of the Cracking Seam!
    // Keeps the ornate 3D Heaven Doors 100% crisp and visible as they begin swinging open!
    if (isJiraiya) {
      highp vec2 centerD = (vUv - vec2(0.5, 0.5)) * vec2(uOriginAspect.z, 1.0);
      float cDist = length(centerD);
      vec4 lut = texture(uNoiseTex, vec2((vUv.x - 0.5) * 2.6 + 0.5, vUv.y * 1.4 - flashPhase * 0.24));

      float seamBeam = fastBell(centerD.x * (7.2 - 2.6 * flashPhase)) * (0.58 + 0.42 * lut.a);
      float auraWave = fastBell((cDist - (0.28 + flashPhase * 0.26)) * 12.5) * (0.55 + 0.45 * lut.b);
      float haloCross = fastBell(centerD.y * 28.0) * fastBell(centerD.x * 2.4);

      vec3 col = mix(vec3(0.58, 0.96, 0.28), vec3(1.0, 0.90, 0.42), clamp(seamBeam * 0.85 + auraWave * 0.5, 0.0, 1.0));
      col = mix(col, vec3(1.0, 0.99, 0.92), clamp(seamBeam * 0.72 + haloCross * 0.65, 0.0, 1.0));

      float alpha = clamp(seamBeam * 0.44 + auraWave * 0.30 + haloCross * 0.28, 0.0, 0.56);
      fragColor = vec4(acesFast(col * 1.24) * alpha, alpha);
      return;
    }

    float radialHeat = smoothstep(1.35, 0.05, dist);
    float flareH = fastBell(d.y * 26.0) * fastBell(d.x * 2.2);
    vec4 lut = texture(uNoiseTex, dir * 0.45 + vec2(flashPhase * 0.18, -flashPhase * 0.14));
    vec3 col = mix(uFlash.rgb, vec3(1.0), 0.56 + 0.34 * radialHeat);
    col += uMid.rgb * (lut.a * 0.28 + flareH * 0.48) * (0.4 + 0.6 * flashPhase);
    fragColor = vec4(acesFast(col * 1.65), 1.0);
    return;
  }

  // ── STAGE 4: VOLUMETRIC LUT SHOCKWAVE TEAR & REVEAL ──
  float revealT = uFrameA.y;
  float tearRadius = uFrameA.z;
  float echoR = uFrameA.w;
  float waveInvWidth = uFrameB.x;
  float ringInvThick = uFrameB.y;
  float veilFade = uFrameB.z;
  float waveFade = uFrameB.w;

  // SINGLE hardware-filtered RGBA8 LUT fetch supplies fBM (R), fine detail (G), ridge plasma (B), god-rays (A)!
  vec2 flow = vec2(revealT * 0.52, revealT * 0.38);
  vec4 lut = texture(uNoiseTex, dir * (0.32 + dist * uMid.w) - flow);
  // Secondary angular ray fetch only on inner-to-mid zone
  float raySample = texture(uNoiseTex, vec2(dir.x * uCore.w * 0.18 + 0.5, dir.y * uCore.w * 0.18 + 0.5) - flow * 0.35).a;

  float n = lut.r;
  float nFine = lut.g;
  float rays = (lut.a * 0.58 + raySample * 0.52);
  rays = rays * rays * smoothstep(0.015, 0.22, dist);

  float warpedDist = dist + (n - 0.5) * 0.19 * (1.0 - revealT * 0.45);

  // Outer flash veil ahead of expanding tear front
  float flashVeil = smoothstep(tearRadius - 0.18, tearRadius + 0.08, warpedDist);
  float outerCoverAlpha = flashVeil * veilFade;

  // Primary volumetric plasma/ink/celestial/sakura wavefront
  float mainWave = fastBell((warpedDist - tearRadius) * waveInvWidth);
  float mainWaveAlpha = mainWave * (0.68 + 0.58 * lut.b) * waveFade;

  // Chromatic prism dispersion crests (R / G / B radially offset)
  float invRev = 1.0 - revealT;
  float chR = fastBell((dist - tearRadius * 1.035) * ringInvThick);
  float chG = fastBell((dist - tearRadius) * ringInvThick);
  float chB = fastBell((dist - tearRadius * 0.962) * ringInvThick);
  vec3 chromaticRing = vec3(chR, chG, chB) * invRev * 1.08;

  // Secondary echo pressure wave
  float echoWave = fastBell((warpedDist - echoR) * 17.5) * (0.45 + 0.55 * nFine);
  echoWave *= smoothstep(0.04, 0.18, revealT) * veilFade * 0.95;

  // Anamorphic horizontal lens flare decaying from epicenter
  float anamorphic = fastBell(d.y * uFrameC.x) * fastBell(d.x * uFrameC.y) * uFrameC.z;

  // Volumetric god-rays
  float volumetricRays = rays * veilFade * (0.45 + 0.55 * smoothstep(tearRadius + 0.25, tearRadius - 0.12, dist));

  // Tsukuyomi custom dark-reality shatter reveal: expanding Amaterasu Vortex Ring PNG shockwave
  // + pitch-black Amaterasu ink tear + haunting Studio Mangekyo PNG dissolving into Blood-Moon sky!
  if (isTsukuyomi) {
    highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
    float irisFade = smoothstep(0.68, 0.06, revealT);
    vec4 mk = irisFade > 0.01
      ? sampleMangekyoSprite(centerD, uSpriteAnim.x, uSpriteAnim.z)
      : vec4(0.0);

    // Expanding Amaterasu Crimson Vortex Ring PNG roaring outward across the viewport!
    float vortexFade = smoothstep(0.84, 0.08, revealT);
    vec4 vortex = (uTexReady.y > 0.5 && vortexFade > 0.01)
      ? sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w)
      : vec4(0.0);

    // Amaterasu ink-black inner tear edged with blazing scarlet fire
    float inkCore = fastBell((warpedDist - tearRadius * 0.97) * (waveInvWidth * 1.18)) * waveFade;
    float crackGlow = smoothstep(0.64, 0.90, lut.b) * mainWaveAlpha;

    vec3 outerVoidCol = mix(vec3(0.04, 0.002, 0.008), vec3(0.72, 0.04, 0.10), clamp(lut.r * 0.85 + lut.a * 0.35, 0.0, 1.0));
    vec3 waveCol = mix(vec3(0.02, 0.0, 0.008), vec3(0.96, 0.06, 0.14), clamp(lut.b * 1.25, 0.0, 1.0));

    vec3 hdr = outerVoidCol * (outerCoverAlpha * 1.2)
             + waveCol * (mainWaveAlpha * 1.6)
             + vec3(1.0, 0.78, 0.82) * (crackGlow * 1.25)
             + vec3(0.95, 0.05, 0.12) * (chromaticRing.r * 0.95 + echoWave * 1.15 + volumetricRays * 0.78)
             + vec3(1.0, 0.86, 0.88) * (anamorphic * 1.15);

    hdr = mix(hdr, vec3(0.02, 0.0, 0.008), clamp(inkCore * 0.58 * (1.0 - crackGlow), 0.0, 0.58));

    float baseAlpha = clamp(
      outerCoverAlpha
        + mainWaveAlpha * 0.90
        + inkCore * 0.50
        + chR * invRev * 0.48
        + echoWave * 0.56
        + volumetricRays * 0.32
        + anamorphic * 0.50,
      0.0,
      1.0
    );

    vec3 ldr = acesFast(hdr);
    vec4 outCol = vec4(ldr * baseAlpha, baseAlpha);

    // Composite roaring expanding Amaterasu Vortex Ring PNG (premultiplied Porter-Duff)
    if (vortexFade > 0.01) {
      outCol = overPremul(outCol, vortex, vortexFade * 0.96, 1.14);
    }

    // Composite crisp Studio Mangekyo Sharingan PNG dissolving smoothly in the Blood-Moon sky
    if (irisFade > 0.01) {
      outCol = overPremul(outCol, mk, irisFade * 0.94, 1.08);
    }

    fragColor = clamp(outCol, 0.0, 1.0) * uFrameC.w;
    return;
  }

  // Baryon Mode custom volcanic nuclear plasma reveal: roaring expanding Nine-Tails Flame Ring
  // shockwave + incandescent solar-gold crest + Studio Baryon Seal dissolving into volcanic sky!
  if (isBaryon) {
    highp vec2 centerD = (vUv - uTexMeta.xy) * vec2(uOriginAspect.z, 1.0);
    float coreFade = smoothstep(0.66, 0.06, revealT);
    vec4 core = coreFade > 0.01
      ? sampleBaryonCoreSprite(centerD, uSpriteAnim.x, uSpriteAnim.z)
      : vec4(0.0);

    // Expanding Nine-Tails Flame Ring roaring outward across the entire viewport!
    float flameRingFade = smoothstep(0.86, 0.08, revealT);
    vec4 flameRing = (uTexReady.y > 0.5 && flameRingFade > 0.01)
      ? sampleRotatedSprite(uVortexRingTex, centerD, uSpriteAnim.y, uSpriteAnim.w)
      : vec4(0.0);

    float solarCrest = smoothstep(0.62, 0.90, lut.b) * mainWaveAlpha;
    vec3 outerHeatCol = mix(vec3(0.09, 0.015, 0.004), vec3(0.94, 0.36, 0.04), clamp(lut.r * 0.85 + lut.a * 0.38, 0.0, 1.0));
    vec3 waveCol = mix(vec3(0.72, 0.14, 0.02), vec3(1.0, 0.56, 0.08), clamp(lut.b * 1.25, 0.0, 1.0));

    vec3 hdr = outerHeatCol * (outerCoverAlpha * 1.28)
             + waveCol * (mainWaveAlpha * 1.75)
             + vec3(1.0, 0.96, 0.78) * (solarCrest * 1.40 + mainWave * mainWave * invRev * 1.15)
             + vec3(1.0, 0.52, 0.08) * (chromaticRing.r * 1.0 + echoWave * 1.20 + volumetricRays * 0.88)
             + vec3(1.0, 0.95, 0.80) * (anamorphic * 1.32);

    float baseAlpha = clamp(
      outerCoverAlpha
        + mainWaveAlpha * 0.92
        + chR * invRev * 0.50
        + echoWave * 0.58
        + volumetricRays * 0.36
        + anamorphic * 0.56,
      0.0,
      1.0
    );

    vec3 ldr = acesFast(hdr);
    vec4 outCol = vec4(ldr * baseAlpha, baseAlpha);

    // Composite roaring expanding Nine-Tails Flame Ring (premultiplied Porter-Duff)
    if (flameRingFade > 0.01) {
      outCol = overPremul(outCol, flameRing, flameRingFade * 0.98, 1.18);
    }

    // Composite crisp Studio Baryon Nuclear Seal dissolving smoothly in the volcanic sky
    if (coreFade > 0.01) {
      outCol = overPremul(outCol, core, coreFade * 0.94, 1.10);
    }

    fragColor = clamp(outCol, 0.0, 1.0) * uFrameC.w;
    return;
  }

  // Jiraiya Stage 4 (3D Heaven Door Parting Sunbeams):
  // Zero murky outerCoverAlpha veil and zero duplicate WebGL2 halo — ONLY crisp translucent
  // golden-emerald cathedral sunbeams & soft aura rings streaming cleanly through the open doorway!
  if (isJiraiya) {
    highp vec2 centerD = (vUv - vec2(0.5, 0.5)) * vec2(uOriginAspect.z, 1.0);
    float cDist = length(centerD);
    float smoothFade = pow(1.0 - revealT, 1.55);

    // Expanding soft golden-emerald aura wave matching the spinning circle medallion
    float auraRing = fastBell((cDist - (0.28 + revealT * 1.08)) * 11.5) * (0.55 + 0.45 * lut.b) * smoothFade;

    // Twin parting diagonal cathedral sunbeam curtains sweeping cleanly along the opening doorway
    float partShift = 0.06 + revealT * 0.38;
    float curtainL = fastBell(((vUv.x - (0.5 - partShift)) + vUv.y * 0.14) * 5.2);
    float curtainR = fastBell(((vUv.x - (0.5 + partShift)) - vUv.y * 0.14) * 5.2);
    float skyRay = texture(uNoiseTex, vec2((vUv.x - 0.5) * (2.2 - vUv.y * 0.75) + 0.5, vUv.y * 0.42 - revealT * 0.22)).a;
    float sunbeams = (skyRay * skyRay * 0.58 + (curtainL + curtainR) * (0.42 + 0.58 * skyRay))
                   * smoothstep(1.06, 0.0, vUv.y) * smoothFade;

    vec3 hdr = vec3(1.0, 0.96, 0.78) * (sunbeams * 0.88)
             + vec3(0.64, 0.98, 0.32) * (auraRing * 0.86)
             + vec3(1.0, 0.99, 0.90) * (anamorphic * 0.42);

    float alpha = clamp(sunbeams * 0.34 + auraRing * 0.34 + anamorphic * 0.22, 0.0, 0.48) * uFrameC.w;
    vec3 ldr = acesFast(hdr);
    fragColor = vec4(ldr * alpha, alpha);
    return;
  }

  // Branchless per-world color modulation (Hinata only: index 3)
  float isHinata = step(2.5, uOriginAspect.w) * step(uOriginAspect.w, 3.5);
  float lr = smoothstep(0.28, 0.72, vUv.x);
  vec3 worldMid = mix(uMid.rgb, mix(uMid.rgb, uOuter.rgb, lr), isHinata);
  vec3 worldOuter = mix(uOuter.rgb, mix(uOuter.rgb, uMid.rgb, lr * 0.65), isHinata);

  // Composite HDR radiance (amplified subtly on live audio bass/beat hits)
  float audioFlare = 1.0 + uAudio.x * 0.24 + uAudio.w * 0.38;
  vec3 hdr = uFlash.rgb * (outerCoverAlpha * 1.35)
           + mix(worldOuter, worldMid, clamp(n * 1.35, 0.0, 1.0)) * (mainWaveAlpha * 1.85 * audioFlare)
           + uCore.rgb * (mainWave * mainWave * invRev * 1.45 * audioFlare)
           + mix(worldMid, uCore.rgb, 0.45) * (chromaticRing * 0.96 * audioFlare)
           + mix(worldOuter, worldMid, 0.65) * (echoWave * 1.24 * (1.0 + uAudio.z * 0.25))
           + mix(worldMid, uCore.rgb, 0.5) * (volumetricRays * 0.98 * audioFlare)
           + mix(uCore.rgb, worldMid, 0.25) * (anamorphic * 1.55 * audioFlare);

  float chMax = max(chR, max(chG, chB));
  float alpha = outerCoverAlpha
              + mainWaveAlpha * 0.92
              + chMax * invRev * 0.55
              + echoWave * 0.62
              + volumetricRays * 0.40
              + anamorphic * 0.70;
  alpha = clamp(alpha, 0.0, 1.0) * uFrameC.w;

  vec3 ldr = acesFast(hdr);
  fragColor = vec4(ldr * alpha, alpha);
}
`;

// ── PASS 2: SINGLE INTERLEAVED 16-BYTE QUANTIZED VBO + 4-VERTEX TRIANGLE_STRIP INSTANCED PARTICLES ──
// 50% smaller vertex buffer (16B vs 32B/instance), 33% fewer vertex shader invocations (4 vs 6 verts),
// and FP16 mediump fragment shader with uniform-coherent world shape dispatch.
const PARTICLE_VERT_GLSL300 = `#version 300 es
precision highp float;

// Per-vertex unit quad corner via TRIANGLE_STRIP (4 verts instead of 6)
layout(location = 0) in vec2 aCorner;
// Single interleaved 16-byte packed instance buffer (8 x uint16 normalized [0..1]):
// aPackedA: x=angle/(2pi), y=speedNorm, z=sizeNorm, w=spinNorm
layout(location = 1) in vec4 aPackedA;
// aPackedB: x=lifeNorm, y=delayNorm, z=colorMix, w=curlFlag(<0.5 ? -1 : +1)
layout(location = 2) in vec4 aPackedB;

uniform vec4 uOriginGl; // xy=originClip(-1..1), z=invAspect, w=worldIdx
uniform vec4 uPartTime; // Detonate: x=blastSec(>0), y=gravity, z=swirl, w=stretchBase
                        // PullMode: x=-(0.001+buildupP)(<0), y=clockSec, z=inhale, w=eyeRadius

out vec2 vLocal;
out float vAlpha;
out float vColorMix;
out float vPullMode;

const float TWO_PI = 6.28318530718;

void main() {
  // ── STAGE 1 BUILDUP GPU PARTICLES (per-world distinct physics!) ──
  if (uPartTime.x < 0.0) {
    float p = clamp(-uPartTime.x - 0.001, 0.0, 1.0);
    float clock = uPartTime.y;
    float inhale = uPartTime.z;
    float eyeR = max(0.02, uPartTime.w);

    // BARYON MODE: High-Velocity Outward Solar Plasma Streaks & Fast-Rising Fox-Fire Embers jetting off the contained box!
    if (uOriginGl.w > 0.5 && uOriginGl.w < 1.5) {
      float baseAngle = aPackedA.x * TWO_PI;
      float speedVar = 0.68 + aPackedA.y * 1.05;
      // Blazing fast outward cadence (2.3x faster than before!)
      float rate = (1.65 + p * 2.15 + inhale * 1.35) * speedVar;
      float u = fract(aPackedB.y + clock * rate);
      float curlSign = aPackedB.w < 0.5 ? -1.0 : 1.0;

      // Spawn tightly at the contained Grid 4 box edge & whip rapidly far outward!
      float spawnR = eyeR * (0.95 + aPackedB.x * 0.35);
      float maxReach = 0.20 + aPackedA.y * 0.24 + p * 0.20 + inhale * 0.10;
      float burstR = spawnR + maxReach * pow(u, 0.72);
      float swayAng = baseAngle + curlSign * (0.55 * u + sin(clock * 11.0 + baseAngle * 3.0) * 0.12 * u);
      vec2 pos0 = vec2(cos(swayAng), sin(swayAng)) * burstR;
      // Energetic upward flame lift on embers
      bool isSpark = aPackedB.z < 0.62;
      float lift = isSpark ? (0.04 + p * 0.05) : (0.11 + aPackedB.x * 0.16 + p * 0.10);
      pos0.y -= lift * u * u;

      float uNext = min(0.999, u + 0.032);
      float burstNext = spawnR + maxReach * pow(uNext, 0.72);
      float swayNext = baseAngle + curlSign * (0.55 * uNext + sin(clock * 11.0 + baseAngle * 3.0) * 0.12 * uNext);
      vec2 pos1 = vec2(cos(swayNext), sin(swayNext)) * burstNext;
      pos1.y -= lift * uNext * uNext;

      vec2 vel = pos1 - pos0;
      float rot = atan(-vel.y, vel.x);
      vec2 centerClip = uOriginGl.xy + vec2(pos0.x * 2.0 * uOriginGl.z, -pos0.y * 2.0);
      float cs = cos(rot);
      float sn = sin(rot);

      float sz = (0.0028 + aPackedA.z * 0.0044) * (0.88 + 0.42 * p) * (1.0 - 0.50 * u);
      float stretchX = isSpark ? (3.8 + u * 2.8 + inhale * 1.6) : (1.35 + u * 0.5);
      vec2 localScaled = vec2(aCorner.x * stretchX, aCorner.y) * sz;
      vec2 rotated = vec2(
        localScaled.x * cs - localScaled.y * sn,
        localScaled.x * sn + localScaled.y * cs
      );

      gl_Position = vec4(
        centerClip + vec2(rotated.x * 2.0 * uOriginGl.z, rotated.y * 2.0),
        0.0,
        1.0
      );

      vLocal = aCorner;
      float fadeIn = smoothstep(0.0, 0.10, u);
      float fadeOut = (1.0 - u) * (1.0 - u);
      vAlpha = fadeIn * fadeOut * (0.68 + 0.30 * p + 0.14 * inhale);
      vColorMix = aPackedB.z;
      vPullMode = 1.0;
      return;
    }

    // JIRAIYA (Heavenly Sage Ascension): Serene 4-point Golden Celestial Stars & Emerald-Gold Sage Motes
    // floating gracefully STRAIGHT UPWARD inside the descending cathedral light beam!
    if (uOriginGl.w > 1.5 && uOriginGl.w < 2.5) {
      float rate = (0.72 + aPackedA.y * 0.75) * (0.95 + p * 0.85 + inhale * 0.55);
      float u = fract(aPackedB.y + clock * rate);
      float curlSign = aPackedB.w < 0.5 ? -1.0 : 1.0;

      // Spread across the vertical cathedral light column centered on Grid 4 & ascend serenely skyward!
      float laneX = (aPackedA.x - 0.5) * 2.0 * (0.045 + 0.085 * aPackedB.x + 0.045 * p);
      float swayX = sin(clock * 4.5 + aPackedA.x * TWO_PI) * 0.012 * curlSign;
      float startY = 0.065 + aPackedB.x * 0.06;
      float riseDist = 0.24 + aPackedA.y * 0.22 + p * 0.14;
      vec2 pos0 = vec2(laneX + swayX, startY - u * riseDist);

      vec2 centerClip = uOriginGl.xy + vec2(pos0.x * 2.0 * uOriginGl.z, -pos0.y * 2.0);
      float rot = (aPackedA.w - 0.5) * 3.0 + clock * curlSign * 1.4;
      float cs = cos(rot);
      float sn = sin(rot);
      float twinkle = 0.72 + 0.36 * sin(clock * 14.0 + aPackedA.x * 31.0);
      float sz = (0.0052 + aPackedA.z * 0.0085) * (0.85 + 0.35 * p) * twinkle;

      vec2 localScaled = aCorner * sz;
      vec2 rotated = vec2(
        localScaled.x * cs - localScaled.y * sn,
        localScaled.x * sn + localScaled.y * cs
      );

      gl_Position = vec4(
        centerClip + vec2(rotated.x * 2.0 * uOriginGl.z, rotated.y * 2.0),
        0.0,
        1.0
      );

      vLocal = aCorner;
      float fadeIn = smoothstep(0.0, 0.18, u);
      float fadeOut = smoothstep(1.0, 0.68, u);
      vAlpha = fadeIn * fadeOut * (0.62 + 0.34 * p + 0.14 * inhale);
      vColorMix = aPackedB.z;
      vPullMode = 1.0;
      return;
    }

    // TSUKUYOMI: Inward Gravitational Resource-Pulling Vortex drawing streaks into Grid 4!
    float baseAngle = aPackedA.x * TWO_PI;
    float speedVar = 0.62 + aPackedA.y * 0.95;
    float pullRate = (0.68 + p * 1.35 + inhale * 0.85) * speedVar;
    float u = fract(aPackedB.y + clock * pullRate);

    // Gravitational inward acceleration: starts out across the shop & whips straight into the eye!
    float outerR = 0.24 + aPackedB.x * 0.56 + p * 0.12;
    float innerStop = eyeR * 0.78;
    float dist = mix(outerR, innerStop, u * u);

    float curlSign = aPackedB.w < 0.5 ? -1.0 : 1.0;
    float swirlAmt = (1.15 + p * 1.45 + inhale * 0.75) * u * u;
    float ang = baseAngle + curlSign * swirlAmt;

    // Sample tiny step ahead along inward trajectory to orient the energy streak along its exact pull curve
    float uNext = min(0.999, u + 0.03);
    float distNext = mix(outerR, innerStop, uNext * uNext);
    float angNext = baseAngle + curlSign * (1.15 + p * 1.45 + inhale * 0.75) * uNext * uNext;

    vec2 pos0 = vec2(cos(ang), sin(ang)) * dist;
    vec2 pos1 = vec2(cos(angNext), sin(angNext)) * distNext;
    vec2 vel = pos1 - pos0;
    float rot = atan(-vel.y, vel.x);

    vec2 centerClip = uOriginGl.xy + vec2(pos0.x * 2.0 * uOriginGl.z, -pos0.y * 2.0);
    float cs = cos(rot);
    float sn = sin(rot);

    // Sleek tapered energy streaks + glowing resource orbs accelerating into the vortex
    bool isStreak = aPackedB.z < 0.76;
    float thick = (0.0028 + aPackedA.z * 0.0044) * (0.78 + 0.45 * p) * (1.15 - 0.35 * u);
    float stretchX = isStreak ? (4.6 + u * 5.2 + inhale * 3.0) : (1.35 + u * 0.9);
    vec2 localScaled = vec2(aCorner.x * stretchX, aCorner.y) * thick;
    vec2 rotated = vec2(
      localScaled.x * cs - localScaled.y * sn,
      localScaled.x * sn + localScaled.y * cs
    );

    gl_Position = vec4(
      centerClip + vec2(rotated.x * 2.0 * uOriginGl.z, rotated.y * 2.0),
      0.0,
      1.0
    );

    vLocal = aCorner;
    // Fade in smoothly out in the shop & vanish cleanly as it enters the Mangekyo iris
    float fadeIn = smoothstep(0.0, 0.16, u);
    float fadeCore = smoothstep(1.0, 0.84, u);
    vAlpha = fadeIn * fadeCore * (0.48 + 0.48 * p + 0.16 * inhale);
    vColorMix = aPackedB.z;
    vPullMode = 1.0;
    return;
  }

  float delay = aPackedB.y * 0.13;
  float life = 0.58 + aPackedB.x * 0.56;
  float age = uPartTime.x - (0.08 + delay);

  // Immediately clip offscreen for unborn/dead instances (0 fragments rasterized!)
  if (age <= 0.0 || age >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vLocal = vec2(0.0);
    vAlpha = 0.0;
    vColorMix = 0.0;
    vPullMode = 0.0;
    return;
  }

  float u = age / life;
  float invU = 1.0 - u;
  float baseAngle = aPackedA.x * TWO_PI;
  float speed = 0.55 + aPackedA.y * 1.95;
  float size = 0.011 + aPackedA.z * 0.032;
  float spin = (aPackedA.w - 0.5) * 11.0;
  float curlSign = aPackedB.w < 0.5 ? -1.0 : 1.0;

  // Analytical exponential-drag radial ballistic physics (100% GPU, zero JS loop)
  float distTravel = speed * (1.0 - exp(-2.65 * age)) * 0.3773585;
  float ang = baseAngle + curlSign * uPartTime.z * (0.25 * u * u);

  vec2 offset = vec2(cos(ang), sin(ang)) * distTravel;
  offset.y += 0.5 * uPartTime.y * age * age;

  bool isJiraiyaStar = (uOriginGl.w > 1.5 && uOriginGl.w < 2.5);
  if (isJiraiyaStar) {
    // Buoyant heavenly breeze sway & extra upward lift so Jiraiya's stars float weightlessly
    offset.x += sin(age * 6.5 + baseAngle * 3.0) * 0.022 * curlSign * u;
    offset.y -= 0.08 * u * u;
  }

  vec2 centerClip = uOriginGl.xy + vec2(offset.x * 2.0 * uOriginGl.z, -offset.y * 2.0);

  bool isTsukuyomiCrow = (uOriginGl.w < 0.5) && (aPackedB.z > 0.54);
  float rot = isTsukuyomiCrow
    ? (ang * 0.35 + sin(age * 16.0 + baseAngle) * 0.22)
    : isJiraiyaStar
    ? (spin * age * 0.45)
    : (ang + spin * age);
  float cs = cos(rot);
  float sn = sin(rot);
  float appear = smoothstep(0.0, isJiraiyaStar ? 0.14 : 0.08, u);
  float twinkle = isJiraiyaStar ? (0.76 + 0.34 * sin(age * 16.0 + baseAngle * 7.0)) : 1.0;
  float scale = size * mix(isTsukuyomiCrow ? 1.65 : 1.15, isTsukuyomiCrow ? 0.52 : 0.28, u) * appear * twinkle;
  float stretchX = isTsukuyomiCrow
    ? 1.48
    : isJiraiyaStar
    ? 1.0
    : (uPartTime.w + invU * (uOriginGl.w > 0.5 && uOriginGl.w < 1.5 ? 1.25 : 0.35));

  vec2 localScaled = vec2(aCorner.x * stretchX, aCorner.y) * scale;
  vec2 rotated = vec2(
    localScaled.x * cs - localScaled.y * sn,
    localScaled.x * sn + localScaled.y * cs
  );

  gl_Position = vec4(
    centerClip + vec2(rotated.x * 2.0 * uOriginGl.z, rotated.y * 2.0),
    0.0,
    1.0
  );

  vLocal = aCorner;
  vAlpha = appear * invU * sqrt(invU);
  vColorMix = aPackedB.z;
  vPullMode = 0.0;
}
`;

const PARTICLE_FRAG_GLSL300 = `#version 300 es
precision mediump float;

in vec2 vLocal;
in float vAlpha;
in float vColorMix;
in float vPullMode;
out vec4 fragColor;

uniform vec4 uCore;
uniform vec4 uMid;
uniform vec4 uOuter;
uniform float uWorldIdx;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 p = vLocal;
  float shape = 0.0;
  vec3 col = mix(uMid.rgb, uCore.rgb, vColorMix);

  // Stage 1 Buildup Particles: Tsukuyomi crimson inward streaks OR Baryon rising solar fox-fire embers
  if (vPullMode > 0.5) {
    if (uWorldIdx < 0.5) {
      // Tsukuyomi: tapered glowing anime energy streak pointing inward (+x)
      float headMask = smoothstep(-1.0, 0.65, p.x);
      float tailTaper = mix(0.28, 1.0, smoothstep(-1.0, 0.55, p.x));
      vec2 q = vec2(p.x * 0.92, p.y / max(0.25, tailTaper));
      float r2 = dot(q, q);
      shape = (1.0 / (1.0 + r2 * (3.2 + 2.8 * r2))) * smoothstep(1.05, 0.35, r2);
      float isDarkEmber = step(0.84, vColorMix);
      vec3 streakCol = mix(vec3(0.88, 0.05, 0.14), vec3(1.0, 0.88, 0.90), smoothstep(0.32, 0.95, shape * headMask));
      vec3 darkSpark = mix(vec3(0.06, 0.0, 0.015), vec3(0.95, 0.08, 0.16), smoothstep(0.25, 0.82, shape));
      col = mix(streakCol, darkSpark, isDarkEmber);
    } else if (uWorldIdx > 1.5 && uWorldIdx < 2.5) {
      // Jiraiya: Twinkling 4-point celestial gold star + luminous Mount Myoboku emerald-gold sage orb
      vec2 ap = abs(p);
      float star = 1.0 / (1.0 + (ap.x * 5.2 + ap.y) * 2.4) + 1.0 / (1.0 + (ap.y * 5.2 + ap.x) * 2.4);
      float orb = 1.0 / (1.0 + dot(p, p) * 4.8);
      shape = clamp(mix(orb, star * 0.78, step(0.42, vColorMix)), 0.0, 1.0) * smoothstep(1.0, 0.32, dot(p, p));
      col = mix(vec3(0.56, 0.94, 0.28), vec3(1.0, 0.84, 0.22), smoothstep(0.20, 0.65, vColorMix));
      col = mix(col, vec3(1.0, 0.99, 0.90), smoothstep(0.52, 0.94, shape));
    } else {
      // Baryon Mode: crisp luminous solar ember & glowing fox-fire spark rising off the flame ring
      float r2 = dot(p, p);
      shape = (1.0 / (1.0 + r2 * (3.8 + 3.0 * r2))) * smoothstep(1.02, 0.32, r2);
      col = mix(vec3(0.95, 0.24, 0.02), vec3(1.0, 0.62, 0.08), smoothstep(0.14, 0.58, shape));
      col = mix(col, vec3(1.0, 0.98, 0.84), smoothstep(0.55, 0.94, shape));
    }
    float a = shape * vAlpha;
    if (a <= 0.004) discard;
    fragColor = vec4(col * a, a);
    return;
  }

  // Uniform-driven world shape dispatch (zero SIMD warp divergence across draw call!)
  if (uWorldIdx < 0.5) {
    // Tsukuyomi: Mix of swooping obsidian crow silhouettes (with scarlet Sharingan eye) + crimson-rimmed crow feathers
    if (vColorMix > 0.54) {
      // Swept twin-wing silhouette crow
      float ax = abs(p.x);
      float wingCurve = p.y - (0.34 - ax * 0.62) + 0.16 * ax * ax;
      float wing = 1.0 - smoothstep(0.14, 0.34, abs(wingCurve)) * step(0.0, ax);
      wing *= smoothstep(1.0, 0.72, ax);
      float body = 1.0 - smoothstep(0.18, 0.36, length(vec2(p.x * 1.5, p.y * 1.15)));
      shape = clamp(max(wing, body), 0.0, 1.0);
      float redEye = smoothstep(0.14, 0.05, length(p - vec2(0.0, -0.06)));
      float rim = smoothstep(0.18, 0.55, shape) * (1.0 - smoothstep(0.55, 0.92, shape));
      col = mix(vec3(0.025, 0.004, 0.012), vec3(0.95, 0.08, 0.16), clamp(rim * 1.6 + redEye * 1.4, 0.0, 1.0));
    } else {
      // Razor obsidian crow feather with blood-crimson rim
      float feather = 1.0 - smoothstep(0.32, 1.0, abs(p.x) * 0.92 + abs(p.y) * (1.28 + 0.65 * abs(p.x)));
      float rim = smoothstep(0.18, 0.68, feather) - smoothstep(0.68, 0.95, feather);
      shape = feather;
      col = mix(vec3(0.03, 0.005, 0.012), vec3(0.94, 0.08, 0.16), clamp(rim * 2.1 + vColorMix * 0.42, 0.0, 1.0));
    }
  } else if (uWorldIdx < 1.5) {
    // Baryon: Incandescent solar ember streak
    vec2 q = vec2(p.x * 0.72, p.y * 1.28);
    float r2 = dot(q, q);
    shape = 1.0 / (1.0 + r2 * (3.6 + 2.8 * r2));
    shape *= smoothstep(1.05, 0.45, r2);
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.15, 0.65, shape));
    col = mix(col, uCore.rgb, smoothstep(0.55, 0.95, shape));
  } else if (uWorldIdx < 2.5) {
    // Jiraiya: 4-point celestial star sparkle + sage puff orb
    vec2 ap = abs(p);
    float star = 1.0 / (1.0 + (ap.x * 5.0 + ap.y) * 2.2) + 1.0 / (1.0 + (ap.y * 5.0 + ap.x) * 2.2);
    float orb = 1.0 / (1.0 + dot(p, p) * 4.5);
    shape = clamp(mix(orb, star * 0.75, step(0.45, vColorMix)), 0.0, 1.0) * smoothstep(1.0, 0.35, dot(p, p));
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.2, 0.7, vColorMix));
    col = mix(col, uCore.rgb, smoothstep(0.55, 0.95, shape));
  } else if (uWorldIdx < 3.5) {
    // Hinata: Notched sakura petal & sunset-gold sparkle
    vec2 q = vec2(p.x * 1.1, p.y - 0.12 * abs(p.x));
    float notch = smoothstep(0.12, 0.32, length(p - vec2(0.0, 0.72)));
    shape = (1.0 - smoothstep(0.42, 0.96, length(q))) * notch;
    col = mix(uMid.rgb, uOuter.rgb, vColorMix);
    col = mix(col, uCore.rgb, smoothstep(0.55, 0.95, shape) * 0.6);
  } else {
    // Shadow Monarch (Sung Jinwoo): Razor ARISE obsidian-violet & ice-cyan mana shard
    vec2 ap = abs(p);
    float diamond = 1.0 - smoothstep(0.28, 0.95, ap.x * 0.85 + ap.y * 1.45);
    float coreBeam = 1.0 / (1.0 + (ap.y * 5.2 + ap.x * 1.35) * 2.8);
    shape = clamp(max(diamond, coreBeam * 0.78), 0.0, 1.0) * smoothstep(1.05, 0.45, dot(p, p));
    col = mix(uOuter.rgb, uMid.rgb, smoothstep(0.12, 0.62, shape + vColorMix * 0.25));
    col = mix(col, uCore.rgb, smoothstep(0.54, 0.96, shape));
  }

  float a = shape * vAlpha;
  if (a <= 0.004) discard;
  fragColor = vec4(col * a, a);
}
`;

// ── PASS 3 & 4: MULTI-PASS HDR KAWASE BLOOM + RADIAL SHOCKWAVE HEAT-WAVE COMPOSITE ──
// Runs on balanced & high GPU tiers (auto-bypassed on lite / throttled devices for locked 60fps).
const POST_VERT_GLSL300 = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const BLOOM_EXTRACT_FRAG_GLSL300 = `#version 300 es
precision mediump float;
in highp vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSceneTex;
uniform vec4 uExtractMeta; // xy=texelSize, z=threshold, w=knee

void main() {
  vec2 d = uExtractMeta.xy;
  vec4 s0 = texture(uSceneTex, vUv + vec2(-d.x, -d.y));
  vec4 s1 = texture(uSceneTex, vUv + vec2( d.x, -d.y));
  vec4 s2 = texture(uSceneTex, vUv + vec2(-d.x,  d.y));
  vec4 s3 = texture(uSceneTex, vUv + vec2( d.x,  d.y));
  vec4 c = (s0 + s1 + s2 + s3) * 0.25;
  float luma = dot(c.rgb, vec3(0.299, 0.587, 0.114));
  float thr = uExtractMeta.z;
  float knee = max(0.05, uExtractMeta.w);
  float soft = clamp((luma - thr + knee) / (2.0 * knee), 0.0, 1.0);
  float contrib = max(luma - thr, 0.0) + soft * soft * knee * 0.65;
  float scale = contrib / max(0.001, luma);
  vec3 glow = c.rgb * scale * 1.45;
  float a = clamp(max(glow.r, max(glow.g, glow.b)), 0.0, 1.0) * c.a;
  fragColor = vec4(glow, a);
}
`;

const KAWASE_BLUR_FRAG_GLSL300 = `#version 300 es
precision mediump float;
in highp vec2 vUv;
out vec4 fragColor;
uniform sampler2D uBloomTex;
uniform vec2 uTexelStep;

void main() {
  vec2 o = uTexelStep;
  vec4 sum = texture(uBloomTex, vUv + vec2(-o.x, -o.y))
           + texture(uBloomTex, vUv + vec2( o.x, -o.y))
           + texture(uBloomTex, vUv + vec2(-o.x,  o.y))
           + texture(uBloomTex, vUv + vec2( o.x,  o.y));
  fragColor = sum * 0.25;
}
`;

const COMPOSITE_FRAG_GLSL300 = `#version 300 es
precision mediump float;
in highp vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform sampler2D uNoiseTex;
uniform highp vec4 uOriginAspect; // xy=originCssUv(top-down), z=aspect, w=worldIdx
uniform vec4 uPostMeta;           // x=bloomStrength, y=distortStrength, z=shockRadius, w=clockSec

void main() {
  highp vec2 screenUv = vec2(vUv.x, 1.0 - vUv.y);
  highp vec2 delta = (screenUv - uOriginAspect.xy) * vec2(uOriginAspect.z, 1.0);
  highp float dist = length(delta);
  highp vec2 dir = dist > 0.0005 ? (delta / dist) : vec2(0.0, 1.0);
  highp vec2 dirUv = vec2(dir.x / max(0.4, uOriginAspect.z), -dir.y);

  float distortAmt = uPostMeta.y;
  vec4 base;
  if (distortAmt > 0.0005) {
    float ringFocus = 1.0 / (1.0 + pow((dist - uPostMeta.z) * 5.6, 2.0));
    float heatNoise = texture(uNoiseTex, vUv * 2.4 + vec2(uPostMeta.w * 0.45, -uPostMeta.w * 0.62)).r - 0.5;
    float shift = distortAmt * (0.35 + 0.65 * ringFocus) * (1.0 + heatNoise * 0.55);
    vec2 uvR = clamp(vUv + dirUv * shift * 1.15, vec2(0.001), vec2(0.999));
    vec2 uvG = clamp(vUv + dirUv * shift * 0.35, vec2(0.001), vec2(0.999));
    vec2 uvB = clamp(vUv - dirUv * shift * 0.95, vec2(0.001), vec2(0.999));
    vec4 sR = texture(uSceneTex, uvR);
    vec4 sG = texture(uSceneTex, uvG);
    vec4 sB = texture(uSceneTex, uvB);
    float a = clamp(max(sG.a, max(sR.a, sB.a) * 0.92), 0.0, 1.0);
    base = vec4(sR.r, sG.g, sB.b, a);
  } else {
    base = texture(uSceneTex, vUv);
  }

  vec4 bloom = texture(uBloomTex, vUv);
  float bStr = uPostMeta.x;
  vec3 bloomRgb = bloom.rgb * bStr;
  // Premultiplied soft HDR additive screen glow without muddy clipping or dark halo
  vec3 outRgb = base.rgb + bloomRgb * (1.0 - base.rgb * 0.45);
  float bloomAlpha = clamp(max(bloomRgb.r, max(bloomRgb.g, bloomRgb.b)) * 0.85, 0.0, 1.0);
  float outAlpha = clamp(max(base.a, bloomAlpha), 0.0, 1.0);
  fragColor = vec4(min(outRgb, vec3(outAlpha)), outAlpha);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function inspectWebGLRenderer(gl: WebGL2RenderingContext): { isSoftware: boolean; isLowEnd: boolean } {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return { isSoftware: false, isLowEnd: false };
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return {
      isSoftware: SOFTWARE_WEBGL_REGEX.test(renderer),
      isLowEnd: LOW_END_GPU_REGEX.test(renderer),
    };
  } catch {
    return { isSoftware: false, isLowEnd: false };
  }
}

/**
 * Generates a compact 256x256 seamless tileable RGBA8 noise lookup texture ONCE at init (~3ms on CPU):
 *   R = 3-octave tileable fBM (volumetric plasma / crimson ink / sage cloud turbulence)
 *   G = high-frequency tileable detail noise (echo pressure grain)
 *   B = turbulent billow ridge noise (bright plasma/flame wave edges)
 *   A = directional streaks / god-ray modulation
 */
function buildSeamlessNoiseLut(size = 256): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  // Precompute small periodic value grid
  const hashGrid = (gx: number, gy: number, period: number, seed: number): number => {
    const wx = ((gx % period) + period) % period;
    const wy = ((gy % period) + period) % period;
    let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };

  const samplePeriodic = (u: number, v: number, period: number, seed: number): number => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hashGrid(ix, iy, period, seed);
    const b = hashGrid(ix + 1, iy, period, seed);
    const c = hashGrid(ix, iy + 1, period, seed);
    const d = hashGrid(ix + 1, iy + 1, period, seed);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const o1 = samplePeriodic(u, v, 6, 11);
      const o2 = samplePeriodic(u, v, 12, 37);
      const o3 = samplePeriodic(u, v, 24, 73);
      const fbm = o1 * 0.56 + o2 * 0.29 + o3 * 0.15;

      const fine = samplePeriodic(u, v, 32, 109) * 0.65 + samplePeriodic(u, v, 64, 151) * 0.35;
      const ridge = 1.0 - Math.abs(fbm * 2.0 - 1.0);
      const billow = Math.min(1, Math.max(0, ridge * ridge * 0.72 + fbm * 0.42));

      // Anisotropic streak pattern for crisp anime speed-lines / god-rays
      const angStreak =
        samplePeriodic(u * 2.0, v * 0.5, 16, 199) * 0.62 +
        samplePeriodic(u * 4.0, v * 0.5, 32, 241) * 0.38;

      const idx = (y * size + x) * 4;
      data[idx + 0] = Math.round(fbm * 255);
      data[idx + 1] = Math.round(fine * 255);
      data[idx + 2] = Math.round(billow * 255);
      data[idx + 3] = Math.round(angStreak * 255);
    }
  }
  return data;
}

export class WebGLBlastEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private mode: 'webgl2' | 'fallback-2d' = 'fallback-2d';
  private gpuTier: WebGLGpuTier = 'balanced';
  private contextLost = false;

  private noiseTex: WebGLTexture | null = null;
  private mangekyoTex: WebGLTexture | null = null;
  private vortexRingTex: WebGLTexture | null = null;
  private baryonCoreTex: WebGLTexture | null = null;
  private baryonRingTex: WebGLTexture | null = null;
  private jiraiyaHaloTex: WebGLTexture | null = null;
  private mangekyoTexReady = 0;
  private vortexTexReady = 0;
  private baryonCoreTexReady = 0;
  private baryonRingTexReady = 0;
  private jiraiyaHaloTexReady = 0;
  private spriteTexSize = 1024;
  private baryonTexSize = 1024;
  private jiraiyaTexSize = 1024;
  private lastBuildupSpin = 3.4;
  private disposed = false;

  private blastProgram: WebGLProgram | null = null;
  private blastVao: WebGLVertexArrayObject | null = null;
  private blastUniforms: {
    noiseTex: WebGLUniformLocation | null;
    mangekyoTex: WebGLUniformLocation | null;
    vortexRingTex: WebGLUniformLocation | null;
    texReady: WebGLUniformLocation | null;
    spriteAnim: WebGLUniformLocation | null;
    texMeta: WebGLUniformLocation | null;
    originAspect: WebGLUniformLocation | null;
    core: WebGLUniformLocation | null;
    mid: WebGLUniformLocation | null;
    outer: WebGLUniformLocation | null;
    flash: WebGLUniformLocation | null;
    frameA: WebGLUniformLocation | null;
    frameB: WebGLUniformLocation | null;
    frameC: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
  } | null = null;

  private particleProgram: WebGLProgram | null = null;
  private particleVao: WebGLVertexArrayObject | null = null;
  private particleQuadVbo: WebGLBuffer | null = null;
  private particleInstanceVbo: WebGLBuffer | null = null;
  private particleCount = 0;
  private particleUniforms: {
    originGl: WebGLUniformLocation | null;
    partTime: WebGLUniformLocation | null;
    core: WebGLUniformLocation | null;
    mid: WebGLUniformLocation | null;
    outer: WebGLUniformLocation | null;
    worldIdx: WebGLUniformLocation | null;
  } | null = null;

  // Multi-pass HDR Kawase Bloom + Radial Shockwave Composite FBO resources (balanced & high GPU tiers)
  private bloomExtractProgram: WebGLProgram | null = null;
  private bloomExtractUniforms: {
    sceneTex: WebGLUniformLocation | null;
    extractMeta: WebGLUniformLocation | null;
  } | null = null;
  private kawaseProgram: WebGLProgram | null = null;
  private kawaseUniforms: {
    bloomTex: WebGLUniformLocation | null;
    texelStep: WebGLUniformLocation | null;
  } | null = null;
  private compositeProgram: WebGLProgram | null = null;
  private compositeUniforms: {
    sceneTex: WebGLUniformLocation | null;
    bloomTex: WebGLUniformLocation | null;
    noiseTex: WebGLUniformLocation | null;
    originAspect: WebGLUniformLocation | null;
    postMeta: WebGLUniformLocation | null;
  } | null = null;
  private sceneFbo: WebGLFramebuffer | null = null;
  private sceneTex: WebGLTexture | null = null;
  private bloomFboA: WebGLFramebuffer | null = null;
  private bloomTexA: WebGLTexture | null = null;
  private bloomFboB: WebGLFramebuffer | null = null;
  private bloomTexB: WebGLTexture | null = null;
  private postW = 0;
  private postH = 0;
  private bloomW = 0;
  private bloomH = 0;
  private postReady = false;

  // Uniform state cache so static world/origin uniforms are never re-uploaded redundantly
  private cachedBlastWorld: WorldSensoryStyle | null = null;
  private cachedParticleWorld: WorldSensoryStyle | null = null;

  private cssWidth = 390;
  private cssHeight = 844;
  private dynamicScale = 1.0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private warmedUpWorlds = new Set<WorldSensoryStyle>();
  private loadedSpriteWorlds = new Set<WorldSensoryStyle>();
  private activeWorld: WorldSensoryStyle | null = null;

  private onContextLostBound: (ev: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(canvas: HTMLCanvasElement, initialWorld: WorldSensoryStyle | null = null) {
    this.canvas = canvas;
    this.activeWorld = initialWorld;
    this.onContextLostBound = (ev: Event) => {
      ev.preventDefault();
      this.contextLost = true;
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      this.cachedBlastWorld = null;
      this.cachedParticleWorld = null;
      this.warmedUpWorlds.clear();
      this.loadedSpriteWorlds.clear();
      this.initWebGL2();
      if (this.activeWorld) {
        this.ensureWorldSpriteTextures(this.activeWorld);
        if (this.isCanvasHidden()) {
          this.warmUp(this.activeWorld);
        }
      }
    };
    canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);

    if (!this.initWebGL2()) {
      this.mode = 'fallback-2d';
      this.ctx2d = canvas.getContext('2d', { alpha: true });
    }
  }

  public getMode(): 'webgl2' | 'fallback-2d' {
    return this.mode;
  }

  public getGpuTier(): WebGLGpuTier {
    return this.gpuTier;
  }

  /**
   * Adjusts internal render resolution multiplier dynamically (used by the 60fps frame-budget governor).
   * Zero context rebuild, zero buffer reallocation, instant pixel-fill relief on thermally throttled phones.
   */
  public setDynamicRenderScale(scale: number): void {
    const clamped = Math.max(0.52, Math.min(1.0, scale));
    if (Math.abs(clamped - this.dynamicScale) < 0.04) return;
    this.dynamicScale = clamped;
    this.resize(this.cssWidth, this.cssHeight);
  }

  public getDynamicRenderScale(): number {
    return this.dynamicScale;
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
        powerPreference: 'high-performance',
      });
      if (!gl) return false;

      const info = inspectWebGLRenderer(gl);
      if (info.isSoftware) return false;

      const profile = getMobileGpuProfile();
      this.gpuTier = info.isLowEnd ? 'lite' : profile.tier;

      const blastProg = linkProgram(gl, BLAST_VERT_GLSL300, BLAST_FRAG_GLSL300);
      const partProg = linkProgram(gl, PARTICLE_VERT_GLSL300, PARTICLE_FRAG_GLSL300);
      if (!blastProg || !partProg) {
        if (blastProg) gl.deleteProgram(blastProg);
        if (partProg) gl.deleteProgram(partProg);
        return false;
      }

      this.gl = gl;
      this.mode = 'webgl2';
      this.blastProgram = blastProg;
      this.blastVao = gl.createVertexArray();
      this.blastUniforms = {
        noiseTex: gl.getUniformLocation(blastProg, 'uNoiseTex'),
        mangekyoTex: gl.getUniformLocation(blastProg, 'uMangekyoTex'),
        vortexRingTex: gl.getUniformLocation(blastProg, 'uVortexRingTex'),
        texReady: gl.getUniformLocation(blastProg, 'uTexReady'),
        spriteAnim: gl.getUniformLocation(blastProg, 'uSpriteAnim'),
        texMeta: gl.getUniformLocation(blastProg, 'uTexMeta'),
        originAspect: gl.getUniformLocation(blastProg, 'uOriginAspect'),
        core: gl.getUniformLocation(blastProg, 'uCore'),
        mid: gl.getUniformLocation(blastProg, 'uMid'),
        outer: gl.getUniformLocation(blastProg, 'uOuter'),
        flash: gl.getUniformLocation(blastProg, 'uFlash'),
        frameA: gl.getUniformLocation(blastProg, 'uFrameA'),
        frameB: gl.getUniformLocation(blastProg, 'uFrameB'),
        frameC: gl.getUniformLocation(blastProg, 'uFrameC'),
        audio: gl.getUniformLocation(blastProg, 'uAudio'),
      };

      this.particleProgram = partProg;
      this.particleUniforms = {
        originGl: gl.getUniformLocation(partProg, 'uOriginGl'),
        partTime: gl.getUniformLocation(partProg, 'uPartTime'),
        core: gl.getUniformLocation(partProg, 'uCore'),
        mid: gl.getUniformLocation(partProg, 'uMid'),
        outer: gl.getUniformLocation(partProg, 'uOuter'),
        worldIdx: gl.getUniformLocation(partProg, 'uWorldIdx'),
      };

      this.initPostProcessPrograms(gl);
      this.uploadNoiseLutTexture(gl);
      this.initWorldSpriteTextures(gl);
      this.setupInterleavedParticleBuffers(gl);

      // Bind static sampler units 0, 1, 2 once
      gl.useProgram(blastProg);
      gl.uniform1i(this.blastUniforms.noiseTex, 0);
      gl.uniform1i(this.blastUniforms.mangekyoTex, 1);
      gl.uniform1i(this.blastUniforms.vortexRingTex, 2);

      // Fixed pipeline state (set once, never toggled per frame)
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.DITHER);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    } catch {
      return false;
    }
  }

  private initPostProcessPrograms(gl: WebGL2RenderingContext): void {
    this.postReady = false;
    this.postW = 0;
    this.postH = 0;
    if (this.gpuTier === 'lite') return;

    const extractProg = linkProgram(gl, POST_VERT_GLSL300, BLOOM_EXTRACT_FRAG_GLSL300);
    const kawaseProg = linkProgram(gl, POST_VERT_GLSL300, KAWASE_BLUR_FRAG_GLSL300);
    const compProg = linkProgram(gl, POST_VERT_GLSL300, COMPOSITE_FRAG_GLSL300);
    if (!extractProg || !kawaseProg || !compProg) {
      if (extractProg) gl.deleteProgram(extractProg);
      if (kawaseProg) gl.deleteProgram(kawaseProg);
      if (compProg) gl.deleteProgram(compProg);
      return;
    }

    this.bloomExtractProgram = extractProg;
    this.bloomExtractUniforms = {
      sceneTex: gl.getUniformLocation(extractProg, 'uSceneTex'),
      extractMeta: gl.getUniformLocation(extractProg, 'uExtractMeta'),
    };
    gl.useProgram(extractProg);
    gl.uniform1i(this.bloomExtractUniforms.sceneTex, 3);

    this.kawaseProgram = kawaseProg;
    this.kawaseUniforms = {
      bloomTex: gl.getUniformLocation(kawaseProg, 'uBloomTex'),
      texelStep: gl.getUniformLocation(kawaseProg, 'uTexelStep'),
    };
    gl.useProgram(kawaseProg);
    gl.uniform1i(this.kawaseUniforms.bloomTex, 4);

    this.compositeProgram = compProg;
    this.compositeUniforms = {
      sceneTex: gl.getUniformLocation(compProg, 'uSceneTex'),
      bloomTex: gl.getUniformLocation(compProg, 'uBloomTex'),
      noiseTex: gl.getUniformLocation(compProg, 'uNoiseTex'),
      originAspect: gl.getUniformLocation(compProg, 'uOriginAspect'),
      postMeta: gl.getUniformLocation(compProg, 'uPostMeta'),
    };
    gl.useProgram(compProg);
    gl.uniform1i(this.compositeUniforms.noiseTex, 0);
    gl.uniform1i(this.compositeUniforms.sceneTex, 3);
    gl.uniform1i(this.compositeUniforms.bloomTex, 4);
  }

  private createFboTarget(
    gl: WebGL2RenderingContext,
    w: number,
    h: number
  ): { fbo: WebGLFramebuffer; tex: WebGLTexture } | null {
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    return { fbo, tex };
  }

  private destroyPostFbos(gl: WebGL2RenderingContext): void {
    if (this.sceneFbo) gl.deleteFramebuffer(this.sceneFbo);
    if (this.sceneTex) gl.deleteTexture(this.sceneTex);
    if (this.bloomFboA) gl.deleteFramebuffer(this.bloomFboA);
    if (this.bloomTexA) gl.deleteTexture(this.bloomTexA);
    if (this.bloomFboB) gl.deleteFramebuffer(this.bloomFboB);
    if (this.bloomTexB) gl.deleteTexture(this.bloomTexB);
    this.sceneFbo = null;
    this.sceneTex = null;
    this.bloomFboA = null;
    this.bloomTexA = null;
    this.bloomFboB = null;
    this.bloomTexB = null;
    this.postReady = false;
    this.postW = 0;
    this.postH = 0;
  }

  private ensurePostFbos(gl: WebGL2RenderingContext, w: number, h: number): boolean {
    if (
      this.gpuTier === 'lite' ||
      !this.bloomExtractProgram ||
      !this.kawaseProgram ||
      !this.compositeProgram ||
      w < 16 ||
      h < 16
    ) {
      return false;
    }
    if (this.postReady && this.postW === w && this.postH === h) {
      return true;
    }
    this.destroyPostFbos(gl);
    const bw = Math.max(4, w >> 2);
    const bh = Math.max(4, h >> 2);
    const scene = this.createFboTarget(gl, w, h);
    const bloomA = this.createFboTarget(gl, bw, bh);
    const bloomB = this.createFboTarget(gl, bw, bh);
    if (!scene || !bloomA || !bloomB) {
      if (scene) {
        gl.deleteFramebuffer(scene.fbo);
        gl.deleteTexture(scene.tex);
      }
      if (bloomA) {
        gl.deleteFramebuffer(bloomA.fbo);
        gl.deleteTexture(bloomA.tex);
      }
      if (bloomB) {
        gl.deleteFramebuffer(bloomB.fbo);
        gl.deleteTexture(bloomB.tex);
      }
      this.postReady = false;
      return false;
    }
    this.sceneFbo = scene.fbo;
    this.sceneTex = scene.tex;
    this.bloomFboA = bloomA.fbo;
    this.bloomTexA = bloomA.tex;
    this.bloomFboB = bloomB.fbo;
    this.bloomTexB = bloomB.tex;
    this.postW = w;
    this.postH = h;
    this.bloomW = bw;
    this.bloomH = bh;
    this.postReady = true;
    return true;
  }

  private createPlaceholderSpriteTex(gl: WebGL2RenderingContext, unit: number): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0])
    );
    return tex;
  }

  private isCanvasHidden(): boolean {
    return (
      this.canvas.style.visibility !== 'visible' &&
      (this.canvas.style.opacity === '' || this.canvas.style.opacity === '0')
    );
  }

  public prepareWorld(world: WorldSensoryStyle | null): void {
    this.activeWorld = world;
    if (world) {
      this.ensureWorldSpriteTextures(world);
    }
  }

  private initWorldSpriteTextures(gl: WebGL2RenderingContext): void {
    this.mangekyoTexReady = 0;
    this.vortexTexReady = 0;
    this.baryonCoreTexReady = 0;
    this.baryonRingTexReady = 0;
    this.jiraiyaHaloTexReady = 0;
    this.loadedSpriteWorlds.clear();
    this.mangekyoTex = this.createPlaceholderSpriteTex(gl, 1);
    this.vortexRingTex = this.createPlaceholderSpriteTex(gl, 2);
    this.baryonCoreTex = this.createPlaceholderSpriteTex(gl, 1);
    this.baryonRingTex = this.createPlaceholderSpriteTex(gl, 2);
    this.jiraiyaHaloTex = this.createPlaceholderSpriteTex(gl, 1);

    if (this.activeWorld) {
      this.ensureWorldSpriteTextures(this.activeWorld);
    }
  }

  private ensureWorldSpriteTextures(world: WorldSensoryStyle): void {
    if (this.disposed || this.contextLost || !this.gl || this.loadedSpriteWorlds.has(world)) return;
    this.loadedSpriteWorlds.add(world);
    const gl = this.gl;

    const anisoExt =
      gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    const maxAniso = anisoExt
      ? Math.min(4, Number(gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1))
      : 1;

    const loadIntoTex = (
      url: string,
      unit: number,
      getTex: () => WebGLTexture | null,
      onReady: (size: number) => void
    ) => {
      if (typeof Image === 'undefined') return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (this.disposed || this.contextLost || this.gl !== gl) return;
        const targetTex = getTex();
        if (!targetTex) return;
        try {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, targetTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
          // Premultiply alpha BEFORE mipmap generation so crimson/gold/ink edges stay tack-sharp with zero dark fringe
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          if (anisoExt && maxAniso > 1) {
            gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
          }
          gl.generateMipmap(gl.TEXTURE_2D);
          onReady(Math.max(256, img.naturalWidth || 1024));
        } catch {
          // Keep safe fallback if GPU texture upload fails
        }
      };
      img.src = url;
    };

    if (world === 'tsukuyomi') {
      loadIntoTex(TSUKUYOMI_MANGEKYO_TEX_URL, 1, () => this.mangekyoTex, (sz) => {
        this.mangekyoTexReady = 1;
        this.spriteTexSize = sz;
      });
      loadIntoTex(TSUKUYOMI_VORTEX_TEX_URL, 2, () => this.vortexRingTex, () => {
        this.vortexTexReady = 1;
      });
    } else if (world === 'baryon') {
      loadIntoTex(BARYON_CORE_TEX_URL, 1, () => this.baryonCoreTex, (sz) => {
        this.baryonCoreTexReady = 1;
        this.baryonTexSize = sz;
      });
      loadIntoTex(BARYON_RING_TEX_URL, 2, () => this.baryonRingTex, () => {
        this.baryonRingTexReady = 1;
      });
    } else if (world === 'jiraiya') {
      loadIntoTex(JIRAIYA_HALO_TEX_URL, 1, () => this.jiraiyaHaloTex, (sz) => {
        this.jiraiyaHaloTexReady = 1;
        this.jiraiyaTexSize = sz;
      });
    }
  }

  private uploadNoiseLutTexture(gl: WebGL2RenderingContext): void {
    const size = 256;
    const pixels = buildSeamlessNoiseLut(size);
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.noiseTex = tex;
  }

  /**
   * Builds a SINGLE 16-byte cache-aligned interleaved Uint16Array instanced VBO (50% less VRAM & memory bandwidth
   * than dual Float32 buffers) paired with a 4-vertex TRIANGLE_STRIP quad (33% fewer vertex shader invocations).
   */
  private setupInterleavedParticleBuffers(gl: WebGL2RenderingContext): void {
    this.particleCount = TIER_PARTICLE_COUNT[this.gpuTier];

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    // 4-vertex TRIANGLE_STRIP unit quad (-1..1) -> 33% fewer vertex shader runs than 6-vertex TRIANGLES
    const quad = new Int8Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    const quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.BYTE, false, 0, 0);

    // Single interleaved 16-byte-per-instance buffer: 8 x uint16 normalized [0..1]
    const packed = new Uint16Array(this.particleCount * 8);
    let s = 133791;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const quant16 = (v: number) => Math.max(0, Math.min(65535, Math.round(v * 65535)));

    for (let i = 0; i < this.particleCount; i++) {
      const angleNorm = ((i / this.particleCount) + (rand() - 0.5) * 0.038 + 1) % 1;
      const speedNorm = Math.pow(rand(), 0.72);
      const sizeNorm = Math.pow(rand(), 1.35);
      const spinNorm = rand();

      const lifeNorm = rand();
      const delayNorm = rand();
      const colorMix = rand();
      const curlFlag = rand() < 0.5 ? 0 : 1;

      const base = i * 8;
      packed[base + 0] = quant16(angleNorm);
      packed[base + 1] = quant16(speedNorm);
      packed[base + 2] = quant16(sizeNorm);
      packed[base + 3] = quant16(spinNorm);
      packed[base + 4] = quant16(lifeNorm);
      packed[base + 5] = quant16(delayNorm);
      packed[base + 6] = quant16(colorMix);
      packed[base + 7] = curlFlag ? 65535 : 0;
    }

    const instanceVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);

    // Stride = 16 bytes (single GPU cache line per instance!)
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_SHORT, true, 16, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_SHORT, true, 16, 8);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(null);
    this.particleVao = vao;
    this.particleQuadVbo = quadVbo;
    this.particleInstanceVbo = instanceVbo;
  }

  /**
   * Pre-warms shader programs ONLY for the active world while the canvas is strictly hidden
   * so Frame 0 has zero driver JIT stall and another world (like Tsukuyomi/Itachi) can NEVER flash onto a live canvas.
   */
  public warmUp(targetWorld?: WorldSensoryStyle | null): void {
    const world = targetWorld ?? this.activeWorld;
    if (
      !world ||
      world === 'jiraiya' ||
      this.warmedUpWorlds.has(world) ||
      this.mode !== 'webgl2' ||
      !this.gl ||
      this.contextLost ||
      !this.isCanvasHidden()
    ) {
      return;
    }
    this.warmedUpWorlds.add(world);
    this.ensureWorldSpriteTextures(world);
    if (this.canvas.width === 0 || this.canvas.height === 0) {
      this.canvas.width = 8;
      this.canvas.height = 8;
    }
    const base = {
      world,
      originX: 0.5,
      originY: 0.2,
      clockSec: 0.12,
    };
    this.render({ ...base, phaseMode: 1, buildupProgress: 0.5, blastSec: 0 });
    this.render({ ...base, phaseMode: 2, buildupProgress: 1, blastSec: 0.02 });
    this.render({ ...base, phaseMode: 2, buildupProgress: 1, blastSec: 0.06 });
    this.render({ ...base, phaseMode: 2, buildupProgress: 1, blastSec: 0.24 });
    this.clear();
  }

  /**
   * Pixel-budgeted resize: caps total shaded pixels per GPU tier (multiplied by dynamicScale)
   * while preserving exact viewport aspect ratio, preventing 3x DPR budget phones from shading 3M+ pixels!
   */
  public resize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);

    const profile = getMobileGpuProfile();
    const rawDpr = Math.min(window.devicePixelRatio || 1, profile.maxDpr);
    const maxPixels = TIER_PIXEL_BUDGET[this.gpuTier] * (this.dynamicScale * this.dynamicScale);
    const cssPixels = this.cssWidth * this.cssHeight;
    const budgetDpr = Math.sqrt(maxPixels / Math.max(1, cssPixels));
    const effectiveDpr = Math.max(0.45, Math.min(rawDpr, budgetDpr));

    const w = Math.max(1, Math.round(this.cssWidth * effectiveDpr));
    const h = Math.max(1, Math.round(this.cssHeight * effectiveDpr));
    if (w === this.width && h === this.height && Math.abs(effectiveDpr - this.dpr) < 0.01) return;

    this.width = w;
    this.height = h;
    this.dpr = effectiveDpr;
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

  public render(params: WebGLBlastFrameParams): void {
    // Jiraiya uses the dedicated full-screen 3D Heaven's Gate only (no blast/flash/particles)
    if (params.phaseMode === 0 || params.world === 'jiraiya') {
      this.clear();
      return;
    }

    this.ensureWorldSpriteTextures(params.world);
    const preset = WORLD_PRESETS[params.world];

    if (
      this.mode === 'webgl2' &&
      this.gl &&
      !this.contextLost &&
      this.blastProgram &&
      this.blastUniforms
    ) {
      const gl = this.gl;
      const w = Math.max(1, this.canvas.width);
      const h = Math.max(1, this.canvas.height);
      const aspect = w / h;

      const audioBass = Math.max(0, Math.min(1, params.audioBass ?? 0));
      const audioMid = Math.max(0, Math.min(1, params.audioMid ?? 0));
      const audioEnergy = Math.max(0, Math.min(1, params.audioEnergy ?? 0));
      const audioBeat = Math.max(0, Math.min(1, params.audioBeat ?? 0));

      const usePostFx =
        this.dynamicScale >= 0.70 &&
        this.ensurePostFbos(gl, w, h) &&
        this.sceneFbo !== null &&
        this.bloomFboA !== null &&
        this.bloomFboB !== null;

      gl.bindFramebuffer(gl.FRAMEBUFFER, usePostFx ? this.sceneFbo : null);
      gl.viewport(0, 0, w, h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      // ── PASS 1: FULLSCREEN LUT-DRIVEN VOLUMETRIC BLAST (1 DRAW CALL) ──
      gl.useProgram(this.blastProgram);
      gl.bindVertexArray(this.blastVao);
      gl.uniform4f(this.blastUniforms.audio, audioBass, audioMid, audioEnergy, audioBeat);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      let activeTexSize = this.spriteTexSize;
      if (params.world === 'tsukuyomi') {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.mangekyoTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.vortexRingTex);
        gl.uniform2f(this.blastUniforms.texReady, this.mangekyoTexReady, this.vortexTexReady);
      } else if (params.world === 'baryon') {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.baryonCoreTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.baryonRingTex);
        gl.uniform2f(this.blastUniforms.texReady, this.baryonCoreTexReady, this.baryonRingTexReady);
        activeTexSize = this.baryonTexSize;
      } else {
        gl.uniform2f(this.blastUniforms.texReady, 0, 0);
      }

      if (this.cachedBlastWorld !== params.world) {
        this.cachedBlastWorld = params.world;
        gl.uniform4f(
          this.blastUniforms.core,
          preset.coreRgb[0],
          preset.coreRgb[1],
          preset.coreRgb[2],
          preset.rayFreq
        );
        gl.uniform4f(
          this.blastUniforms.mid,
          preset.midRgb[0],
          preset.midRgb[1],
          preset.midRgb[2],
          preset.turbulence
        );
        gl.uniform4f(
          this.blastUniforms.outer,
          preset.outerRgb[0],
          preset.outerRgb[1],
          preset.outerRgb[2],
          0
        );
        gl.uniform4f(
          this.blastUniforms.flash,
          preset.flashRgb[0],
          preset.flashRgb[1],
          preset.flashRgb[2],
          0
        );
      }

      gl.uniform4f(
        this.blastUniforms.originAspect,
        params.originX,
        params.originY,
        aspect,
        preset.index
      );

      // Precompute ALL nonlinear frame curves on CPU ONCE per frame (zero pow() per pixel!)
      let buildupEyeRadius = 0.022;
      let buildupInhale = 0;
      let buildupP = 0;
      if (params.phaseMode === 1) {
        const p = Math.max(0, Math.min(1, params.buildupProgress));
        buildupP = p;
        const inhale = p <= 0.68 ? 0 : Math.min(1, (p - 0.68) / 0.32);
        const inhaleSmooth = inhale * inhale * (3 - 2 * inhale);
        buildupInhale = inhaleSmooth;
        const maxGatherR = 0.24 + (0.34 - 0.24) * inhaleSmooth;
        const speed = 1.45 + p * 1.45;
        const raw1 = 1 - params.clockSec * speed;
        const ringPhase1 = raw1 - Math.floor(raw1);
        const raw2 = raw1 + 0.5;
        const ringPhase2 = raw2 - Math.floor(raw2);
        const coreR = 0.045 + (0.078 - 0.045) * inhaleSmooth;

        // World-specific buildup sprite choreography:
        // - Tsukuyomi: hypnotic inward pull growing around the Mangekyo eye
        // - Baryon: Baryon Core stays neatly contained INSIDE the Grid 4 button box at blazing turbine spin,
        //           while the flame ring licks tightly around the edges & aura/whisker-arcs/sparks shoot outward fast!
        const growCurve = p * 0.42 + p * p * 0.58;
        const isBaryonWorld = params.world === 'baryon';
        let eyeRadius: number;
        let ringRadius: number;
        let spinBase: number;
        const spriteCy = params.originY;
        const audioPulse = 1 + audioBass * 0.08 + audioBeat * 0.14;
        if (isBaryonWorld) {
          // Fit neatly inside the ~38-42px Grid 4 button across any viewport height!
          const boxRadiusUv = Math.min(0.030, Math.max(0.018, 20 / Math.max(420, this.cssHeight)));
          const reactorPulse = (1 + 0.045 * Math.sin(params.clockSec * 22.0) * (0.35 + 0.65 * p)) * audioPulse;
          eyeRadius = boxRadiusUv * (0.94 + 0.10 * p) * reactorPulse;
          // Outer Nine-Tails Flame Ring licks briskly just outside the box edges like jet afterburner flames
          const flarePulse = (1 + 0.09 * Math.sin(params.clockSec * 24.0 - 0.8) * (0.4 + 0.6 * p)) * (1 + audioBeat * 0.18);
          ringRadius = boxRadiusUv * (1.46 + 0.36 * p + 0.18 * inhaleSmooth) * flarePulse;
          // Fast razor-sharp turbine spin accelerating smoothly right up to the containment breach!
          spinBase = 4.2 * p + 13.8 * p * p * p + audioEnergy * 0.65;
        } else {
          eyeRadius = (0.022 + growCurve * 0.076) * audioPulse;
          ringRadius = (0.036 + growCurve * 0.136) * (1 + audioBass * 0.10 + audioBeat * 0.18);
          spinBase = 2.4 * p + 5.6 * p * p * p + audioEnergy * 0.45;
        }
        buildupEyeRadius = eyeRadius;
        this.lastBuildupSpin = spinBase;

        gl.uniform4f(
          this.blastUniforms.spriteAnim,
          eyeRadius,
          ringRadius,
          -spinBase,
          spinBase * 0.96
        );
        gl.uniform4f(this.blastUniforms.texMeta, params.originX, spriteCy, h, activeTexSize);
        gl.uniform4f(this.blastUniforms.frameA, 1, p, params.clockSec, inhaleSmooth);
        gl.uniform4f(this.blastUniforms.frameB, maxGatherR, ringPhase1, ringPhase2, 1 / coreR);
        gl.uniform4f(this.blastUniforms.frameC, 0, 0, 0, 1);
      } else {
        const t = Math.max(0, Math.min(1.35, params.blastSec));
        const isBaryonWorld = params.world === 'baryon';
        const detSpin =
          this.lastBuildupSpin +
          t * (isBaryonWorld ? 9.4 : 7.4) -
          Math.min(t, 1.05) * t * (isBaryonWorld ? 3.2 : 2.4);
        const eyeSpin = -detSpin;
        const ringSpin = detSpin * 0.96;

        if (t < 0.040) {
          // STAGE 2 (0–40ms right at audio transition): BOLD LARGER STEP EXPANSION!
          const tNorm = t / 0.040;
          const stepEase = 1 - Math.pow(1 - tNorm, 2.2);
          const eyeRadius = (isBaryonWorld ? 0.24 : 0.22) + stepEase * 0.09;
          const ringRadius = (isBaryonWorld ? 0.42 : 0.38) + stepEase * 0.18;
          const glide = 0.32 + stepEase * 0.34;
          const cx = params.originX + (0.5 - params.originX) * glide;
          const cy = params.originY + (0.40 - params.originY) * glide;

          gl.uniform4f(this.blastUniforms.spriteAnim, eyeRadius, ringRadius, eyeSpin, ringSpin);
          gl.uniform4f(this.blastUniforms.texMeta, cx, cy, h, activeTexSize);
          gl.uniform4f(this.blastUniforms.frameA, 2, tNorm, 0, 0);
          gl.uniform4f(this.blastUniforms.frameB, 0, 0, 0, 0);
          gl.uniform4f(this.blastUniforms.frameC, 0, 0, 0, 1);
        } else if (t < 0.125) {
          // STAGE 3 (40–125ms opaque eclipse swap window): Continues the bold expansion punch!
          const flashPhase = (t - 0.040) / (0.125 - 0.040);
          const punchEase = 1 - Math.pow(1 - flashPhase, 2.0);
          const eyeRadius = (isBaryonWorld ? 0.33 : 0.30) + punchEase * 0.12;
          const ringRadius = (isBaryonWorld ? 0.60 : 0.54) + punchEase * 0.26;
          const glide = 0.66 + punchEase * 0.34;
          const cx = params.originX + (0.5 - params.originX) * glide;
          const cy = params.originY + (0.40 - params.originY) * glide;

          gl.uniform4f(this.blastUniforms.spriteAnim, eyeRadius, ringRadius, eyeSpin, ringSpin);
          gl.uniform4f(this.blastUniforms.texMeta, cx, cy, h, activeTexSize);
          gl.uniform4f(this.blastUniforms.frameA, 3, flashPhase, 0, 0);
          gl.uniform4f(this.blastUniforms.frameB, 0, 0, 0, 0);
          gl.uniform4f(this.blastUniforms.frameC, 0, 0, 0, 1);
        } else {
          const normT = Math.min(1, t / 1.22);
          const revealT = Math.max(0, Math.min(1, (t - 0.125) / (1.22 - 0.125)));
          const invRev = 1 - revealT;
          const easeOut = 1 - Math.pow(invRev, 3.1);
          const easeWave = 1 - Math.pow(invRev, 2.4);
          const maxScreenR = Math.max(aspect, 1) * 1.52;
          const tearRadius = easeOut * maxScreenR * 1.18;
          const echoR = easeWave * maxScreenR * 0.78;
          const waveWidth = 0.18 + (0.09 - 0.18) * revealT;
          const ringThick = 0.036 + (0.018 - 0.036) * revealT;
          const veilFade = Math.pow(invRev, 1.85);
          const waveFade = Math.pow(invRev, 1.05);
          const anamorphicFade = Math.pow(invRev, 2.6);
          const endRaw = Math.max(0, Math.min(1, (1.0 - normT) / 0.14));
          const endKill = endRaw * endRaw * (3 - 2 * endRaw);

          const eyeRadius = (isBaryonWorld ? 0.45 : 0.42) + easeOut * 0.16;
          const ringRadius = (isBaryonWorld ? 0.86 : 0.78) + tearRadius * 0.98;
          // Baryon Core gently ascends like a rising sun
          const revealCy = isBaryonWorld ? 0.40 - easeOut * 0.055 : 0.40;

          gl.uniform4f(this.blastUniforms.spriteAnim, eyeRadius, ringRadius, eyeSpin, ringSpin);
          gl.uniform4f(this.blastUniforms.texMeta, 0.5, revealCy, h, activeTexSize);
          gl.uniform4f(this.blastUniforms.frameA, 4, revealT, tearRadius, echoR);
          gl.uniform4f(this.blastUniforms.frameB, 1 / waveWidth, 1 / ringThick, veilFade, waveFade);
          gl.uniform4f(
            this.blastUniforms.frameC,
            24 + revealT * 34,
            1.3 + revealT * 2.8,
            anamorphicFade,
            endKill
          );
        }
      }

      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // ── PASS 2: HARDWARE-INSTANCED INTERLEAVED PARTICLE BURST + STAGE-1 WORLD PARTICLES ──
      const runPullParticles =
        params.phaseMode === 1 &&
        (params.world === 'tsukuyomi' || params.world === 'baryon');
      const runDetonateParticles =
        params.phaseMode === 2 && params.blastSec > 0.08 && params.blastSec < 1.32;
      if (
        (runPullParticles || runDetonateParticles) &&
        this.particleProgram &&
        this.particleUniforms &&
        this.particleVao
      ) {
        gl.useProgram(this.particleProgram);
        gl.bindVertexArray(this.particleVao);

        if (this.cachedParticleWorld !== params.world) {
          this.cachedParticleWorld = params.world;
          gl.uniform4f(
            this.particleUniforms.core,
            preset.coreRgb[0],
            preset.coreRgb[1],
            preset.coreRgb[2],
            1
          );
          gl.uniform4f(
            this.particleUniforms.mid,
            preset.midRgb[0],
            preset.midRgb[1],
            preset.midRgb[2],
            1
          );
          gl.uniform4f(
            this.particleUniforms.outer,
            preset.outerRgb[0],
            preset.outerRgb[1],
            preset.outerRgb[2],
            1
          );
          gl.uniform1f(this.particleUniforms.worldIdx, preset.index);
        }

        const originGlX = params.originX * 2 - 1;
        const originGlY = (1 - params.originY) * 2 - 1;
        const invAspect = 1 / Math.max(0.5, aspect);

        gl.uniform4f(this.particleUniforms.originGl, originGlX, originGlY, invAspect, preset.index);
        if (runPullParticles) {
          // Negative x signals Stage-1 buildup GPU particles (Tsukuyomi inward pull vs Baryon rising fox-fire embers!)
          gl.uniform4f(
            this.particleUniforms.partTime,
            -(0.001 + buildupP),
            params.clockSec,
            buildupInhale,
            buildupEyeRadius
          );
          const buildupRatio = params.world === 'baryon' ? 0.58 : 0.65;
          const buildupCount = Math.max(32, Math.round(this.particleCount * buildupRatio));
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, buildupCount);
        } else {
          const stretchBase = preset.index === 1 ? 1.65 : preset.index === 0 ? 1.32 : 1.15;
          gl.uniform4f(
            this.particleUniforms.partTime,
            params.blastSec,
            preset.gravity,
            preset.swirl,
            stretchBase
          );
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleCount);
        }
      }

      if (
        usePostFx &&
        this.bloomExtractProgram &&
        this.bloomExtractUniforms &&
        this.kawaseProgram &&
        this.kawaseUniforms &&
        this.compositeProgram &&
        this.compositeUniforms &&
        this.sceneTex &&
        this.bloomTexA &&
        this.bloomTexB &&
        this.bloomFboA &&
        this.bloomFboB
      ) {
        // Compute shockwave lens refraction & HDR bloom intensity (strictly 0 distortion during opaque swap peak!)
        let bloomStrength = 0.46 + audioEnergy * 0.24 + audioBeat * 0.34;
        let distortStrength = 0;
        let shockRadius = 0.22;
        if (params.phaseMode === 1) {
          distortStrength = 0.004 * buildupInhale * (1 + audioBeat * 0.5);
          shockRadius = Math.max(0.08, buildupEyeRadius * 2.1);
        } else {
          const t = Math.max(0, Math.min(1.35, params.blastSec));
          if (t < 0.125) {
            distortStrength = 0;
            bloomStrength = 0.62 + audioBeat * 0.28;
          } else {
            const normT = Math.min(1, t / 1.22);
            const revealT = Math.max(0, Math.min(1, (t - 0.125) / (1.22 - 0.125)));
            const invRev = 1 - revealT;
            const easeOut = 1 - Math.pow(invRev, 3.1);
            const endRaw = Math.max(0, Math.min(1, (1.0 - normT) / 0.14));
            const endKill = endRaw * endRaw * (3 - 2 * endRaw);
            const maxScreenR = Math.max(aspect, 1) * 1.52;
            shockRadius = easeOut * maxScreenR * 1.18;
            distortStrength = 0.019 * invRev * endKill * (1 + audioBeat * 0.45);
            bloomStrength = (0.56 + audioEnergy * 0.24 + audioBeat * 0.36) * endKill;
          }
        }

        gl.disable(gl.BLEND);
        gl.bindVertexArray(this.blastVao);

        // ── PASS 3A: QUARTER-RES HDR BLOOM EXTRACT ──
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboA);
        gl.viewport(0, 0, this.bloomW, this.bloomH);
        gl.useProgram(this.bloomExtractProgram);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
        gl.uniform4f(
          this.bloomExtractUniforms.extractMeta,
          1 / w,
          1 / h,
          Math.max(0.24, 0.42 - audioEnergy * 0.10),
          0.22
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // ── PASS 3B: DUAL KAWASE BLUR PING-PONG (A -> B -> A) ──
        gl.useProgram(this.kawaseProgram);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboB);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomTexA);
        gl.uniform2f(this.kawaseUniforms.texelStep, 1.25 / this.bloomW, 1.25 / this.bloomH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomFboA);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomTexB);
        gl.uniform2f(this.kawaseUniforms.texelStep, 2.35 / this.bloomW, 2.35 / this.bloomH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // ── PASS 4: FINAL SCREEN COMPOSITE (BLOOM + RADIAL HEAT-WAVE / CHROMATIC SHOCKWAVE) ──
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.useProgram(this.compositeProgram);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, this.bloomTexA);
        gl.uniform4f(
          this.compositeUniforms.originAspect,
          params.originX,
          params.originY,
          aspect,
          preset.index
        );
        gl.uniform4f(
          this.compositeUniforms.postMeta,
          bloomStrength,
          distortStrength,
          shockRadius,
          params.clockSec
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      gl.bindVertexArray(null);
      return;
    }

    // ── SAFE LIGHTWEIGHT 2D FALLBACK (Software WebGL / WebGL-disabled devices) ──
    const ctx = this.ctx2d;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    const ox = params.originX * w;
    const oy = params.originY * h;
    const maxR = Math.hypot(Math.max(ox, w - ox), Math.max(oy, h - oy)) + 40;

    if (params.phaseMode === 1) {
      const p = Math.max(0, Math.min(1, params.buildupProgress));
      const r = Math.min(w, h) * (0.08 + p * 0.08);
      const grad = ctx.createRadialGradient(ox, oy, 2, ox, oy, r);
      grad.addColorStop(0, preset.peakFlashCss);
      grad.addColorStop(0.5, preset.waveCss);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.35 + p * 0.55;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ox, oy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }

    const t = params.blastSec;
    if (t < 0.115) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = t < 0.036 ? '#09090b' : preset.peakFlashCss;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    const revealT = Math.max(0, Math.min(1, (t - 0.115) / 0.85));
    const ease = 1 - Math.pow(1 - revealT, 3);
    const r = ease * maxR * 1.15;
    const fade = Math.pow(1 - revealT, 1.5);
    ctx.globalAlpha = fade * 0.72;
    ctx.fillStyle = preset.peakFlashCss;
    ctx.fillRect(0, 0, w, h);

    ctx.globalAlpha = fade;
    ctx.strokeStyle = preset.waveCss;
    ctx.lineWidth = Math.max(6, (1 - revealT) * 48 * this.dpr);
    ctx.beginPath();
    ctx.arc(ox, oy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  public dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestoredBound);
    if (this.gl) {
      const gl = this.gl;
      this.destroyPostFbos(gl);
      if (this.bloomExtractProgram) gl.deleteProgram(this.bloomExtractProgram);
      if (this.kawaseProgram) gl.deleteProgram(this.kawaseProgram);
      if (this.compositeProgram) gl.deleteProgram(this.compositeProgram);
      if (this.noiseTex) gl.deleteTexture(this.noiseTex);
      if (this.mangekyoTex) gl.deleteTexture(this.mangekyoTex);
      if (this.vortexRingTex) gl.deleteTexture(this.vortexRingTex);
      if (this.baryonCoreTex) gl.deleteTexture(this.baryonCoreTex);
      if (this.baryonRingTex) gl.deleteTexture(this.baryonRingTex);
      if (this.jiraiyaHaloTex) gl.deleteTexture(this.jiraiyaHaloTex);
      if (this.blastProgram) gl.deleteProgram(this.blastProgram);
      if (this.blastVao) gl.deleteVertexArray(this.blastVao);
      if (this.particleProgram) gl.deleteProgram(this.particleProgram);
      if (this.particleVao) gl.deleteVertexArray(this.particleVao);
      if (this.particleQuadVbo) gl.deleteBuffer(this.particleQuadVbo);
      if (this.particleInstanceVbo) gl.deleteBuffer(this.particleInstanceVbo);
      this.gl = null;
    }
    this.ctx2d = null;
  }
}
