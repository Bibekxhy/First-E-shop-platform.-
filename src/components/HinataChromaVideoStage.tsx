import React, { useEffect, useRef, useState } from 'react';
import type { HinataPhase } from './HinataParticleCanvas';
import {
  getActiveWorldBlastRequest,
  sampleBlastAudioElapsedMs,
} from '../utils/worldBlastOrchestrator';

interface HinataChromaVideoStageProps {
  /** Precisely trimmed MP4 URL of Naruto & Hinata run-to-embrace on flat #00FF00 green screen */
  videoUrl: string;
  phase: HinataPhase;
  approachKey: number;
  strikeKey: number;
  /** Duration of Act I approach in ms (1700ms music-synced, 1150ms silent) */
  approachDurationMs: number;
  /** True when Hinata pack + animations are active in Customer Shop so video warms lazily */
  warmPreload: boolean;
  disabled?: boolean;
  paused?: boolean;
}

// Measured frame-by-frame from hinata-embrace-cut.mp4 (4.000s, 24fps, trimmed cleanly at 1.000s..4.960s):
// 0.00s - 1.44s: Full-frame opposite-side sprint & outstretched-arms leap (zero empty intro frames!)
// 1.44s        : Exact leap-catch contact frame -> locked dead-on to the 1.70s music beat drop!
// 1.44s - 2.50s: Mid-air catch & arm wrap -> crisp natural 0.95x so the hug locks in cleanly.
// 2.50s - 4.00s: Tight full-body blushing embrace -> dreamy 0.46x slow-motion hold through 6.45s fade-out.
const EMBRACE_CONTACT_VIDEO_SEC = 1.44;
const EMBRACE_PRE_CONTACT_CAP_SEC = 1.48;
const EMBRACE_WRAP_DONE_VIDEO_SEC = 2.5;
const EMBRACE_CATCH_RATE = 0.95;
const EMBRACE_HOLD_SLOWMO_RATE = 0.46;
const CATCHUP_RATE = 1.95;
const MIN_SPRINT_RATE = 0.62;
const MAX_SPRINT_RATE = 1.95;

const VERTEX_SHADER_SRC = `
  attribute vec2 a_pos;
  attribute vec2 a_uv;
  varying vec2 v_uv;
  void main() {
    v_uv = a_uv;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

// Perceptual chroma-key green screen removal + edge despill + subtle split-world sakura/gold rim light
const FRAGMENT_SHADER_SRC = `
  precision mediump float;
  varying vec2 v_uv;
  uniform sampler2D u_tex;

  void main() {
    vec4 c = texture2D(u_tex, v_uv);
    float maxRB = max(c.r, c.b);
    float greenDom = c.g - maxRB;

    // Cleanly separates #00FF00 backdrop (greenDom > 0.6) from Naruto & Hinata (greenDom <= 0.03)
    float alpha = 1.0 - smoothstep(0.08, 0.27, greenDom);
    if (alpha < 0.015) {
      discard;
    }

    // Despill edge green bounce light down to max(r, b) for razor-clean anime ink outlines
    float spill = clamp((greenDom - 0.03) / 0.18, 0.0, 1.0);
    float cleanG = mix(c.g, maxRB, spill);
    vec3 rgb = vec3(c.r, cleanG, c.b);

    // Subtle atmospheric rim kiss matching Hinata's sakura-pink left & Naruto's golden right world
    float edgeGlow = smoothstep(0.96, 0.32, alpha) * 0.24;
    vec3 rimTone = mix(vec3(1.0, 0.62, 0.84), vec3(1.0, 0.84, 0.42), smoothstep(0.42, 0.58, v_uv.x));
    rgb = clamp(rgb + rimTone * edgeGlow, 0.0, 1.0);

    // Output premultiplied alpha to eliminate dark or green border fringing
    gl_FragColor = vec4(rgb * alpha, alpha);
  }
`;

interface GlChromaPipeline {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  buffer: WebGLBuffer;
  destroy: () => void;
}

function createGlChromaPipeline(canvas: HTMLCanvasElement): GlChromaPipeline | null {
  const opts: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  };
  const gl =
    (canvas.getContext('webgl2', opts) as WebGL2RenderingContext | null) ||
    (canvas.getContext('webgl', opts) as WebGLRenderingContext | null);
  if (!gl) return null;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  if (!buffer || !texture) {
    if (buffer) gl.deleteBuffer(buffer);
    if (texture) gl.deleteTexture(texture);
    gl.deleteProgram(program);
    return null;
  }

  const quad = new Float32Array([
    -1, -1, 0, 1,
     1, -1, 1, 1,
    -1,  1, 0, 0,
     1,  1, 1, 0,
  ]);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

  gl.useProgram(program);
  const posLoc = gl.getAttribLocation(program, 'a_pos');
  const uvLoc = gl.getAttribLocation(program, 'a_uv');
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(uvLoc);
  gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const texLoc = gl.getUniformLocation(program, 'u_tex');
  if (texLoc) {
    gl.uniform1i(texLoc, 0);
  }
  gl.clearColor(0, 0, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clear(gl.COLOR_BUFFER_BIT);

  return {
    canvas,
    gl,
    program,
    texture,
    buffer,
    destroy: () => {
      try {
        gl.deleteTexture(texture);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
      } catch {
        // Ignore teardown errors on lost context
      }
    },
  };
}

/** Fallback 2D canvas chroma-key pass for environments without WebGL */
function drawChromaFrame2D(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  w: number,
  h: number
): void {
  ctx.drawImage(video, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const len = d.length;
  for (let i = 0; i < len; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const maxRB = r > b ? r : b;
    const greenDom = g - maxRB;
    if (greenDom >= 68) {
      d[i + 3] = 0;
    } else if (greenDom > 20) {
      const t = (greenDom - 20) / 48;
      const smooth = t * t * (3 - 2 * t);
      d[i + 3] = Math.round(255 * (1 - smooth));
      const spill = Math.min(1, (greenDom - 8) / 44);
      d[i + 1] = Math.round(g * (1 - spill) + maxRB * spill);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Hardware-accelerated GPU Chroma-Key Video Stage for Hinata's Grid 4 Naruto & Hinata MP4.
 * - Keeps ONE persistent <canvas> & WebGL2 pipeline across approach -> embrace -> celebrate (never remounted!).
 * - Plays the precisely trimmed hinata-embrace-cut.mp4 exclusively from Frame 0 (full sprint) through
 *   the 1.70s beat-drop leap-catch (0.95x natural wrap) and tender embrace hold (0.46x slow-mo).
 * - Zero idle CPU/GPU usage when settled in Grid 4 (`active`) or outside Grid 4 (`idle`).
 */
export const HinataChromaVideoStage: React.FC<HinataChromaVideoStageProps> = ({
  videoUrl,
  phase,
  approachKey,
  strikeKey,
  approachDurationMs,
  warmPreload,
  disabled = false,
  paused = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const glPipelineRef = useRef<GlChromaPipeline | null>(null);
  const ctx2dRef = useRef<CanvasRenderingContext2D | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDrawnTimeRef = useRef<number>(-1);
  const lastApproachKeyRef = useRef<number>(-1);
  const lastStrikeKeyRef = useRef<number>(-1);
  const hasDrawnRef = useRef<boolean>(false);
  const [hasFrame, setHasFrame] = useState(false);

  const isVisiblePhase =
    !disabled &&
    Boolean(videoUrl) &&
    (phase === 'approach' || phase === 'embrace' || phase === 'celebrate');

  const shouldMountStage = !disabled && Boolean(videoUrl) && (warmPreload || isVisiblePhase);

  // Proactively warm video metadata & first keyframe when Hinata pack is active so Frame 0 hits immediately
  useEffect(() => {
    if (!shouldMountStage || !warmPreload) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.readyState === 0) {
      try {
        video.load();
      } catch {
        // Ignore warm preload error
      }
    }
  }, [shouldMountStage, warmPreload, videoUrl]);

  // Clean up GPU resources only when the stage itself unmounts
  useEffect(() => {
    if (!shouldMountStage) {
      if (glPipelineRef.current) {
        glPipelineRef.current.destroy();
        glPipelineRef.current = null;
      }
      ctx2dRef.current = null;
      return;
    }
    return () => {
      if (glPipelineRef.current) {
        glPipelineRef.current.destroy();
        glPipelineRef.current = null;
      }
      ctx2dRef.current = null;
    };
  }, [shouldMountStage]);

  // Synchronize video playback speed, seeking, and GPU render loop across approach -> embrace -> celebrate
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    const stopLoop = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    if (!video || !canvas || !isVisiblePhase) {
      stopLoop();
      if (video && !video.paused) {
        try {
          video.pause();
        } catch {
          // Ignore pause error
        }
      }
      if (phase === 'idle' || phase === 'active' || phase === 'closing') {
        hasDrawnRef.current = false;
        lastDrawnTimeRef.current = -1;
        setHasFrame(false);
        if (stageRef.current) {
          stageRef.current.style.opacity = '0';
        }
        const glPipe = glPipelineRef.current;
        if (glPipe && glPipe.canvas === canvas) {
          glPipe.gl.clear(glPipe.gl.COLOR_BUFFER_BIT);
        } else if (ctx2dRef.current && canvas) {
          ctx2dRef.current.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
      return stopLoop;
    }

    // Lazily initialize WebGL chroma pipeline on the active canvas (and auto-recover if canvas changed)
    if (glPipelineRef.current && glPipelineRef.current.canvas !== canvas) {
      glPipelineRef.current.destroy();
      glPipelineRef.current = null;
    }
    if (!glPipelineRef.current && !ctx2dRef.current) {
      const pipeline = createGlChromaPipeline(canvas);
      if (pipeline) {
        glPipelineRef.current = pipeline;
      } else {
        ctx2dRef.current = canvas.getContext('2d', { willReadFrequently: true });
      }
    }

    // Handle pause (modal open / tab hidden)
    if (paused) {
      stopLoop();
      if (!video.paused) {
        try {
          video.pause();
        } catch {
          // Ignore pause error
        }
      }
      return stopLoop;
    }

    video.muted = true;
    video.playsInline = true;

    const startPlayback = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay restriction fallback: stay gracefully silent/hidden without throwing
        });
      }
    };

    let catchingUpToEmbrace = false;
    const approachStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (phase === 'approach') {
      const targetApproachSec = Math.max(0.48, approachDurationMs / 1000);
      const sprintRate = Math.max(
        MIN_SPRINT_RATE,
        Math.min(MAX_SPRINT_RATE, EMBRACE_CONTACT_VIDEO_SEC / targetApproachSec)
      );

      if (approachKey !== lastApproachKeyRef.current) {
        lastApproachKeyRef.current = approachKey;
        hasDrawnRef.current = false;
        lastDrawnTimeRef.current = -1;
        setHasFrame(false);
        if (stageRef.current) {
          stageRef.current.style.opacity = '0';
        }
        if (video.currentTime > 0.03) {
          try {
            video.currentTime = 0;
          } catch {
            // Will start from 0 once metadata loads
          }
        }
      }
      video.playbackRate = sprintRate;
      startPlayback();
    } else if (phase === 'embrace') {
      if (strikeKey !== lastStrikeKeyRef.current) {
        lastStrikeKeyRef.current = strikeKey;
        if (video.readyState >= 1) {
          const cur = video.currentTime;
          // If entered directly without running approach (e.g., pinch-to-zoom), jump straight to leap-catch contact.
          // If slightly behind due to cold network decode, catch up smoothly without freezing!
          if (cur < 0.2 || cur > EMBRACE_CONTACT_VIDEO_SEC + 0.65) {
            try {
              video.currentTime = EMBRACE_CONTACT_VIDEO_SEC - 0.02;
            } catch {
              // Ignore seek race
            }
          } else if (cur < EMBRACE_CONTACT_VIDEO_SEC - 0.12) {
            catchingUpToEmbrace = true;
          }
        }
      }
      video.playbackRate = catchingUpToEmbrace
        ? CATCHUP_RATE
        : video.currentTime >= EMBRACE_WRAP_DONE_VIDEO_SEC
        ? EMBRACE_HOLD_SLOWMO_RATE
        : EMBRACE_CATCH_RATE;
      if (video.paused && !video.ended) {
        startPlayback();
      }
    } else if (phase === 'celebrate') {
      video.playbackRate =
        video.currentTime >= EMBRACE_WRAP_DONE_VIDEO_SEC
          ? EMBRACE_HOLD_SLOWMO_RATE
          : EMBRACE_CATCH_RATE;
      if (video.paused && !video.ended) {
        startPlayback();
      }
    }

    const isCompactViewport = typeof window !== 'undefined' && window.innerWidth < 520;
    const maxCanvasW = isCompactViewport ? 720 : 960;

    const uploadCurrentFrame = () => {
      if (!video || !canvas) return;
      if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

      // 3-Stage Cinematic Speed Control:
      // 1. Act I Sprint (0.00s -> 1.44s): Smoothly audio-clock locked (~0.85x music / ~1.25x silent), never stalls early.
      // 2. Act II Catch & Hug Wrap (1.44s -> 2.50s): Crisp natural 0.95x so they jump & wrap arms cleanly.
      // 3. Act III Embrace Hold (2.50s -> 4.00s): Dreamy 0.46x slow-motion hold through the vocal chorus.
      if (phase === 'approach') {
        if (video.currentTime >= EMBRACE_PRE_CONTACT_CAP_SEC) {
          if (!video.paused) {
            try {
              video.pause();
            } catch {
              // Ignore pause race
            }
          }
        } else {
          const blastReq = getActiveWorldBlastRequest();
          const impactMs =
            blastReq && blastReq.world === 'hinata' && blastReq.impactMs > 180
              ? blastReq.impactMs
              : Math.max(480, approachDurationMs);
          const audioElapsedMs =
            blastReq && blastReq.world === 'hinata' ? sampleBlastAudioElapsedMs(blastReq) : null;
          const elapsedMs =
            audioElapsedMs !== null && audioElapsedMs >= 0
              ? audioElapsedMs
              : Math.max(
                  0,
                  (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
                    approachStartedAt
                );
          const progress = Math.min(1, elapsedMs / Math.max(240, impactMs));
          const targetVideoSec = Math.min(
            EMBRACE_CONTACT_VIDEO_SEC,
            progress * EMBRACE_CONTACT_VIDEO_SEC
          );
          const driftSec = targetVideoSec - video.currentTime;
          const baseRate = EMBRACE_CONTACT_VIDEO_SEC / (impactMs / 1000);
          const lockedRate = Math.max(
            MIN_SPRINT_RATE,
            Math.min(MAX_SPRINT_RATE, baseRate + driftSec * 1.85)
          );
          if (Math.abs(video.playbackRate - lockedRate) > 0.035) {
            video.playbackRate = lockedRate;
          }
        }
      } else {
        if (catchingUpToEmbrace && video.currentTime >= EMBRACE_CONTACT_VIDEO_SEC - 0.03) {
          catchingUpToEmbrace = false;
        }
        const desiredRate = catchingUpToEmbrace
          ? CATCHUP_RATE
          : video.currentTime >= EMBRACE_WRAP_DONE_VIDEO_SEC
          ? EMBRACE_HOLD_SLOWMO_RATE
          : EMBRACE_CATCH_RATE;
        if (Math.abs(video.playbackRate - desiredRate) > 0.03) {
          video.playbackRate = desiredRate;
        }
      }

      const currentTime = video.currentTime;
      if (hasDrawnRef.current && Math.abs(currentTime - lastDrawnTimeRef.current) <= 0.001) {
        return;
      }

      const targetW = Math.min(maxCanvasW, video.videoWidth);
      const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW) || 405;

      const glPipe = glPipelineRef.current;
      if (glPipe && glPipe.canvas === canvas) {
        try {
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
            glPipe.gl.viewport(0, 0, targetW, targetH);
          }
          const { gl, program, texture } = glPipe;
          gl.useProgram(program);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } catch {
          // Skip transient frame upload error and retry next frame
          return;
        }
      } else if (ctx2dRef.current) {
        const w2d = Math.min(640, targetW);
        const h2d = Math.round((video.videoHeight / video.videoWidth) * w2d) || 360;
        if (canvas.width !== w2d || canvas.height !== h2d) {
          canvas.width = w2d;
          canvas.height = h2d;
        }
        drawChromaFrame2D(ctx2dRef.current, video, w2d, h2d);
      }

      lastDrawnTimeRef.current = currentTime;
      if (!hasDrawnRef.current) {
        hasDrawnRef.current = true;
        if (stageRef.current) {
          stageRef.current.style.opacity = '1';
        }
        setHasFrame(true);
      }
    };

    const renderFrame = () => {
      uploadCurrentFrame();
      rafRef.current = window.requestAnimationFrame(renderFrame);
    };

    // Draw immediately if frame is already buffered, and react instantly to first decoded frame events
    uploadCurrentFrame();
    const onVideoReady = () => uploadCurrentFrame();
    video.addEventListener('loadeddata', onVideoReady);
    video.addEventListener('canplay', onVideoReady);
    video.addEventListener('seeked', onVideoReady);

    rafRef.current = window.requestAnimationFrame(renderFrame);
    return () => {
      stopLoop();
      video.removeEventListener('loadeddata', onVideoReady);
      video.removeEventListener('canplay', onVideoReady);
      video.removeEventListener('seeked', onVideoReady);
    };
  }, [isVisiblePhase, phase, approachKey, strikeKey, approachDurationMs, paused]);

  if (!shouldMountStage) return null;

  const isEmbracePhase = phase === 'embrace' || phase === 'celebrate';
  const stageClass = isVisiblePhase
    ? isEmbracePhase
      ? 'np-hinata-video-wrap np-hinata-video-wrap--embrace'
      : 'np-hinata-video-wrap np-hinata-video-wrap--approach'
    : 'np-hinata-video-wrap np-hinata-video-wrap--hidden';

  return (
    <>
      {/* 1x1 near-invisible muted video element (non-zero box prevents Chromium/Safari decoder throttling!) */}
      <video
        ref={videoRef}
        src={videoUrl}
        muted
        playsInline
        preload={warmPreload ? 'auto' : 'metadata'}
        aria-hidden="true"
        tabIndex={-1}
        className="fixed top-0 left-0 w-px h-px opacity-[0.001] pointer-events-none"
      />

      {/* Persistent GPU-keyed Naruto & Hinata stage (ONE persistent <canvas> across approach -> embrace -> celebrate!) */}
      <div
        ref={stageRef}
        aria-hidden="true"
        data-testid="hinata-chroma-video-stage"
        data-hinata-video-phase={phase}
        className="fixed inset-0 z-[57] pointer-events-none overflow-hidden select-none flex items-center justify-center"
        style={
          {
            visibility: isVisiblePhase ? 'visible' : 'hidden',
            opacity: isVisiblePhase && hasFrame ? 1 : 0,
            transition: isVisiblePhase ? 'opacity 85ms ease-out' : 'none',
            '--hinata-approach-ms': `${approachDurationMs}ms`,
          } as React.CSSProperties
        }
      >
        <div className={stageClass}>
          <canvas
            ref={canvasRef}
            width={960}
            height={540}
            className="w-full h-auto aspect-video block np-hinata-video-canvas"
          />
        </div>
      </div>
    </>
  );
};
