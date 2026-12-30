import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Captions,
  Check,
  ChevronRight,
  Download,
  Loader2,
  Maximize,
  Minimize,
  MoreVertical,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import {
  CUSTOMER_GUIDE_VIDEO,
  resolveGuideVideoSource,
  type GuideCaptionCode,
  type GuideVideoMeta
} from '../data/guideVideo';

type CaptionMode = GuideCaptionCode | 'off';

interface ParsedCue {
  start: number;
  end: number;
  text: string;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const;

function parseVttTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function parseWebVtt(vttText: string): ParsedCue[] {
  const normalized = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) {
      continue;
    }
    const timeIdx = lines.findIndex((line) => line.includes('-->'));
    if (timeIdx === -1) continue;
    const [startRaw, endRawWithSettings] = lines[timeIdx].split('-->');
    if (!startRaw || !endRawWithSettings) continue;
    const endRaw = endRawWithSettings.trim().split(/\s+/)[0];
    const start = parseVttTimestamp(startRaw);
    const end = parseVttTimestamp(endRaw);
    const text = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (text && end > start) {
      cues.push({ start, end, text });
    }
  }
  return cues;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface GuideVideoModalProps {
  onClose: () => void;
  guide?: GuideVideoMeta;
}

export const GuideVideoModal: React.FC<GuideVideoModalProps> = ({
  onClose,
  guide = CUSTOMER_GUIDE_VIDEO
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(guide.durationSeconds);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  const defaultCaption = useMemo<CaptionMode>(() => {
    const def = guide.captions.find((c) => c.default) || guide.captions[0];
    return def ? def.code : 'off';
  }, [guide.captions]);

  const [captionMode, setCaptionMode] = useState<CaptionMode>(defaultCaption);
  const [cueMap, setCueMap] = useState<Partial<Record<GuideCaptionCode, ParsedCue[]>>>({});
  const [captionMenuOpen, setCaptionMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [downloadState, setDownloadState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const downloadResetRef = useRef<number | null>(null);

  const { videoUrl: resolvedVideoUrl, posterUrl: resolvedPosterUrl } = useMemo(
    () => resolveGuideVideoSource(guide),
    [guide]
  );

  useEffect(() => {
    setIsPlaying(false);
    setHasStarted(false);
    setIsLoading(true);
    setIsBuffering(false);
    setHasError(false);
    setCurrentTime(0);
    setBufferedEnd(0);
    setDuration(guide.durationSeconds);
    setCaptionMode(defaultCaption);
  }, [resolvedVideoUrl, guide.durationSeconds, defaultCaption]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (downloadResetRef.current) window.clearTimeout(downloadResetRef.current);
    };
  }, [onClose]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (moreMenuRef.current && e.target instanceof Node && !moreMenuRef.current.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [moreMenuOpen]);

  const handleDownloadVideo = useCallback(async () => {
    setMoreMenuOpen(false);
    if (downloadState === 'saving') return;
    setDownloadState('saving');
    const filename = guide.downloadFilename || `${guide.id}.mp4`;
    try {
      const res = await fetch(resolvedVideoUrl, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      const a = document.createElement('a');
      a.href = resolvedVideoUrl;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setDownloadState('saved');
      if (downloadResetRef.current) window.clearTimeout(downloadResetRef.current);
      downloadResetRef.current = window.setTimeout(() => setDownloadState('idle'), 2600);
    }
  }, [downloadState, guide.downloadFilename, guide.id, resolvedVideoUrl]);

  // Load VTT caption tracks so our custom responsive overlay stays identical across mobile & desktop
  useEffect(() => {
    let cancelled = false;
    const loadTracks = async () => {
      const results = await Promise.all(
        guide.captions.map(async (track) => {
          try {
            const res = await fetch(track.src, { cache: 'no-cache' });
            if (!res.ok) return [track.code, [] as ParsedCue[]] as const;
            const text = await res.text();
            return [track.code, parseWebVtt(text)] as const;
          } catch {
            return [track.code, [] as ParsedCue[]] as const;
          }
        })
      );
      if (cancelled) return;
      const next: Partial<Record<GuideCaptionCode, ParsedCue[]>> = {};
      for (const [code, cues] of results) next[code] = cues;
      setCueMap(next);
    };
    void loadTracks();
    return () => {
      cancelled = true;
    };
  }, [guide.captions]);

  // Keep native HTMLTextTrack hidden during custom overlay rendering so captions never double up
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = 'disabled';
    }
  }, [captionMode, retryKey, hasStarted]);

  const activeCaptionText = useMemo(() => {
    if (captionMode === 'off') return '';
    const cues = cueMap[captionMode];
    if (!cues || !cues.length) return '';
    for (let i = 0; i < cues.length; i++) {
      if (currentTime >= cues[i].start && currentTime <= cues[i].end) {
        return cues[i].text;
      }
    }
    return '';
  }, [captionMode, cueMap, currentTime]);

  const activeChapter = useMemo(() => {
    const list = guide.chapters;
    if (!list.length) return null;
    let match = list[0];
    for (const ch of list) {
      if (currentTime + 0.35 >= ch.startSec) match = ch;
    }
    return match;
  }, [guide.chapters, currentTime]);

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimerRef.current) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    setControlsVisible(true);
    if (isPlaying && !isScrubbing && !captionMenuOpen && !moreMenuOpen) {
      hideControlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 3200);
    }
  }, [isPlaying, isScrubbing, captionMenuOpen, moreMenuOpen]);

  useEffect(() => {
    if (!isPlaying) {
      if (hideControlsTimerRef.current) {
        window.clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
      setControlsVisible(true);
    } else {
      scheduleHideControls();
    }
    return () => {
      if (hideControlsTimerRef.current) window.clearTimeout(hideControlsTimerRef.current);
    };
  }, [isPlaying, scheduleHideControls]);

  const togglePlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video || hasError) return;
    setCaptionMenuOpen(false);
    if (video.paused || video.ended) {
      try {
        setHasStarted(true);
        await video.play();
      } catch {
        setIsPlaying(false);
      }
    } else {
      video.pause();
    }
  }, [hasError]);

  const seekTo = useCallback(
    (seconds: number, autoPlay = false) => {
      const video = videoRef.current;
      if (!video) return;
      const safeDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
      const target = Math.max(0, Math.min(safeDur || 0, seconds));
      video.currentTime = target;
      setCurrentTime(target);
      if (autoPlay) {
        setHasStarted(true);
        void video.play().catch(() => {
          /* autoplay blocked */
        });
      }
      scheduleHideControls();
    },
    [duration, scheduleHideControls]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted || video.volume === 0) {
      const nextVol = volume > 0 ? volume : 0.8;
      video.muted = false;
      video.volume = nextVol;
      setVolume(nextVol);
      setIsMuted(false);
    } else {
      video.muted = true;
      setIsMuted(true);
    }
    scheduleHideControls();
  }, [volume, scheduleHideControls]);

  const handleVolumeChange = useCallback(
    (next: number) => {
      const video = videoRef.current;
      if (!video) return;
      const clamped = Math.max(0, Math.min(1, next));
      video.volume = clamped;
      video.muted = clamped === 0;
      setVolume(clamped);
      setIsMuted(clamped === 0);
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  const cycleSpeed = useCallback(() => {
    const video = videoRef.current;
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const nextRate = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(nextRate);
    if (video) video.playbackRate = nextRate;
    scheduleHideControls();
  }, [playbackRate, scheduleHideControls]);

  const toggleFullscreen = useCallback(async () => {
    const stage = stageRef.current;
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
      webkitExitFullscreen?: () => void;
    }) | null;

    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const currentlyFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
      if (currentlyFs) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
        return;
      }
      if (stage?.requestFullscreen) {
        await stage.requestFullscreen();
      } else if (stage && 'webkitRequestFullscreen' in stage) {
        await (stage as HTMLElement & { webkitRequestFullscreen: () => Promise<void> }).webkitRequestFullscreen();
      } else if (video?.webkitEnterFullscreen) {
        // iOS Safari native fullscreen fallback: enable active track natively
        if (video.textTracks && captionMode !== 'off') {
          for (let i = 0; i < video.textTracks.length; i++) {
            video.textTracks[i].mode = video.textTracks[i].language === captionMode ? 'showing' : 'disabled';
          }
        }
        video.webkitEnterFullscreen();
      }
    } catch {
      /* ignore fullscreen rejection */
    }
  }, [captionMode]);

  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element };
      setIsFullscreen(Boolean(document.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener);
    };
  }, []);

  // Keyboard shortcuts inside modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const key = e.key.toLowerCase();
      if (key === 'escape') {
        if (moreMenuOpen) {
          setMoreMenuOpen(false);
          return;
        }
        if (captionMenuOpen) {
          setCaptionMenuOpen(false);
          return;
        }
        if (!document.fullscreenElement) {
          e.preventDefault();
          onClose();
        }
      } else if (key === ' ' || key === 'k') {
        e.preventDefault();
        void togglePlay();
      } else if (key === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (key === 'arrowleft') {
        e.preventDefault();
        seekTo(currentTime - 5);
      } else if (key === 'arrowright') {
        e.preventDefault();
        seekTo(currentTime + 5);
      } else if (key === 'c' && guide.captions.length > 0) {
        e.preventDefault();
        setCaptionMode((prev) => (prev === 'ne' ? 'en' : prev === 'en' ? 'off' : 'ne'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captionMenuOpen, moreMenuOpen, currentTime, guide.captions.length, onClose, seekTo, toggleFullscreen, toggleMute, togglePlay]);

  const updateScrubFromClientX = useCallback(
    (clientX: number) => {
      const bar = progressRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const safeDur = duration > 0 ? duration : guide.durationSeconds;
      seekTo(ratio * safeDur);
    },
    [duration, guide.durationSeconds, seekTo]
  );

  const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    updateScrubFromClientX(e.clientX);
  };

  const handleProgressPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    updateScrubFromClientX(e.clientX);
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    scheduleHideControls();
  };

  const handleRetry = () => {
    setHasError(false);
    setIsLoading(true);
    setIsBuffering(false);
    setRetryKey((k) => k + 1);
  };

  const safeDuration = duration > 0 ? duration : guide.durationSeconds;
  const playedPct = safeDuration > 0 ? Math.min(100, (currentTime / safeDuration) * 100) : 0;
  const bufferedPct = safeDuration > 0 ? Math.min(100, (bufferedEnd / safeDuration) * 100) : 0;
  const videoSrc =
    retryKey > 0
      ? `${resolvedVideoUrl}${resolvedVideoUrl.includes('?') ? '&' : '?'}r=${retryKey}`
      : resolvedVideoUrl;

  const captionShortLabel =
    captionMode === 'off'
      ? 'CC Off'
      : guide.captions.find((c) => c.code === captionMode)?.shortLabel || 'CC';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-video-modal-title"
      data-testid="guide-video-modal"
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs cursor-pointer"
        aria-label="Close guide video"
      />

      {/* Dialog Sheet / Widescreen Container */}
      <div className="relative z-10 w-full sm:max-w-4xl max-h-[96dvh] sm:max-h-[92vh] bg-[#FAF9F7] dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 rounded-t-2xl sm:rounded-2xl border border-slate-200/90 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Clean Header */}
        <header className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111620] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="guide-video-modal-title"
              className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white truncate"
            >
              {guide.title}
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              <span>{guide.narrationLanguage}</span>
              <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
              <span className="font-mono tabular-nums">{formatTime(safeDuration)}</span>
              <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
              <span>{guide.chapters.length} Chapters</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 -mr-1 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            aria-label="Close Guide Video"
            data-testid="guide-video-close"
          >
            <X size={20} strokeWidth={2.2} />
          </button>
        </header>

        {/* Scrollable Content Body (Video + Chapters) */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* 16:9 Cinema Stage */}
          <div
            ref={stageRef}
            onMouseMove={scheduleHideControls}
            onTouchStart={scheduleHideControls}
            className={`relative w-full bg-black select-none ${
              isFullscreen ? 'h-full flex items-center justify-center' : 'aspect-video'
            }`}
            data-testid="guide-video-stage"
          >
            <video
              key={`${resolvedVideoUrl}-${retryKey}`}
              ref={videoRef}
              src={videoSrc}
              poster={resolvedPosterUrl}
              playsInline
              preload="metadata"
              onClick={() => {
                setCaptionMenuOpen(false);
                setMoreMenuOpen(false);
                void togglePlay();
              }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                  setDuration(v.duration);
                }
                v.volume = volume;
                v.muted = isMuted;
                v.playbackRate = playbackRate;
                setIsLoading(false);
                setHasError(false);
              }}
              onCanPlay={() => {
                setIsLoading(false);
                setIsBuffering(false);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsPlaying(true);
                setIsLoading(false);
                setIsBuffering(false);
              }}
              onPause={() => setIsPlaying(false)}
              onEnded={() => {
                setIsPlaying(false);
                setControlsVisible(true);
              }}
              onTimeUpdate={(e) => {
                if (!isScrubbing) setCurrentTime(e.currentTarget.currentTime);
              }}
              onProgress={(e) => {
                const v = e.currentTarget;
                if (v.buffered.length > 0) {
                  setBufferedEnd(v.buffered.end(v.buffered.length - 1));
                }
              }}
              onError={() => {
                setIsPlaying(false);
                setIsLoading(false);
                setIsBuffering(false);
                setHasError(true);
              }}
              className="w-full h-full object-contain cursor-pointer"
              data-testid="guide-video-element"
            >
              {guide.captions.map((track) => (
                <track
                  key={track.code}
                  kind="subtitles"
                  label={track.label}
                  srcLang={track.srclang}
                  src={track.src}
                />
              ))}
            </video>

            {/* Initial Poster Play CTA Overlay */}
            {!hasStarted && !hasError && (
              <button
                type="button"
                onClick={() => void togglePlay()}
                className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/30 hover:bg-slate-950/20 transition-colors cursor-pointer group"
                aria-label="Play Guide Video"
                data-testid="guide-video-start-overlay"
              >
                <span className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-emerald-600/95 group-hover:bg-emerald-500 text-white shadow-2xl flex items-center justify-center transition-transform group-active:scale-95 ring-4 ring-white/25">
                  <Play size={30} className="ml-1 fill-current" />
                </span>
                <span className="px-3 py-1 rounded-lg bg-slate-950/80 text-white text-xs sm:text-sm font-semibold tracking-tight">
                  {guide.titleNe}
                </span>
              </button>
            )}

            {/* Loading / Buffering Spinner */}
            {(isBuffering || (isLoading && hasStarted)) && !hasError && (
              <div
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/25"
                role="status"
                aria-live="polite"
              >
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-950/85 text-white flex items-center gap-2 text-xs font-semibold shadow-lg">
                  <Loader2 size={16} className="animate-spin text-emerald-400" />
                  <span>Loading video…</span>
                </div>
              </div>
            )}

            {/* Network / Playback Error Fallback */}
            {hasError && (
              <div
                className="absolute inset-0 z-30 flex flex-col items-center justify-center p-5 text-center bg-slate-950/92 text-white"
                role="alert"
                data-testid="guide-video-error"
              >
                <AlertCircle size={32} className="text-amber-400 mb-2.5" />
                <p className="text-sm sm:text-base font-bold">Could not load the guide video</p>
                <p className="text-xs text-slate-300 mt-1 max-w-sm">
                  Please check your internet connection and tap Retry to reload the walkthrough.
                </p>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="mt-4 min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <RotateCcw size={15} />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {/* Synchronized Responsive Captions Overlay (positioned cleanly above controls) */}
            {guide.captions.length > 0 && activeCaptionText && !hasError && (
              <div
                className={`pointer-events-none absolute inset-x-3 sm:inset-x-8 z-20 flex justify-center transition-all duration-200 ${
                  controlsVisible || !isPlaying ? 'bottom-[76px] sm:bottom-[80px]' : 'bottom-4 sm:bottom-6'
                }`}
                aria-live="polite"
                data-testid="guide-video-caption-display"
              >
                <p className="max-w-[92%] sm:max-w-[82%] px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg bg-slate-950/82 text-white text-center text-[13px] sm:text-[16px] md:text-[17px] font-medium leading-snug tracking-normal shadow-lg whitespace-pre-line">
                  {activeCaptionText}
                </p>
              </div>
            )}

            {/* Bottom Controls Bar */}
            {!hasError && (
              <div
                className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/92 via-black/70 to-transparent pt-6 pb-2 px-2.5 sm:px-4 transition-opacity duration-200 ${
                  controlsVisible || !isPlaying || isScrubbing || captionMenuOpen
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none'
                }`}
                onClick={(e) => e.stopPropagation()}
              >
                {/* Scrubbing Progress Bar with Buffered Rail, Chapter Ticks & Mobile Flanking Timestamps */}
                <div className="flex items-center gap-3 sm:block">
                  <span
                    className="sm:hidden font-mono text-[11px] font-medium tabular-nums text-white/95 whitespace-nowrap shrink-0 min-w-[2.4rem]"
                    data-testid="guide-video-time-current-mobile"
                  >
                    {formatTime(currentTime)}
                  </span>

                  <div
                    ref={progressRef}
                    role="slider"
                    tabIndex={0}
                    aria-label="Video progress"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(safeDuration)}
                    aria-valuenow={Math.round(currentTime)}
                    onPointerDown={handleProgressPointerDown}
                    onPointerMove={handleProgressPointerMove}
                    onPointerUp={handleProgressPointerUp}
                    className="group relative flex-1 sm:w-full h-6 flex items-center cursor-pointer touch-none"
                    data-testid="guide-video-progress"
                  >
                    <div className="relative w-full h-1.5 group-hover:h-2 rounded-full bg-white/25 overflow-hidden transition-all">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/40"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-emerald-500"
                        style={{ width: `${playedPct}%` }}
                      />
                      {/* Chapter markers */}
                      {guide.chapters.slice(1).map((ch) => {
                        const pct = safeDuration > 0 ? (ch.startSec / safeDuration) * 100 : 0;
                        if (pct <= 0 || pct >= 100) return null;
                        return (
                          <span
                            key={ch.id}
                            aria-hidden="true"
                            className="absolute top-0 bottom-0 w-[2px] bg-black/60"
                            style={{ left: `${pct}%` }}
                          />
                        );
                      })}
                    </div>
                    {/* Playhead Thumb */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-white shadow-md"
                      style={{ left: `${playedPct}%` }}
                    />
                  </div>

                  <span
                    className="sm:hidden font-mono text-[11px] font-medium tabular-nums text-white/75 whitespace-nowrap shrink-0 min-w-[2.4rem] text-right"
                    data-testid="guide-video-time-duration-mobile"
                  >
                    {formatTime(safeDuration)}
                  </span>
                </div>

                {/* Controls Row */}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-0.5 text-white">
                  {/* Left: Play/Pause, Volume, Timestamp (desktop/tablet inline) */}
                  <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      data-testid="guide-video-play-toggle"
                    >
                      {isPlaying ? <Pause size={18} className="fill-current" /> : <Play size={18} className="ml-0.5 fill-current" />}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={toggleMute}
                        className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
                        data-testid="guide-video-mute-toggle"
                      >
                        {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={isMuted ? 0 : volume}
                        onChange={(e) => handleVolumeChange(Number(e.target.value))}
                        aria-label="Volume"
                        className="hidden sm:block w-14 md:w-20 accent-emerald-500 cursor-pointer h-1.5"
                        data-testid="guide-video-volume-slider"
                      />
                    </div>

                    <span
                      className="hidden sm:inline-block ml-1 font-mono text-xs tabular-nums text-white/90 whitespace-nowrap shrink-0"
                      data-testid="guide-video-time-desktop"
                    >
                      {formatTime(currentTime)} <span className="text-white/50">/</span> {formatTime(safeDuration)}
                    </span>
                  </div>

                  {/* Right: Speed, Captions Switcher, Fullscreen, More */}
                  <div className="flex items-center gap-1 sm:gap-1.5 relative shrink-0">
                    <button
                      type="button"
                      onClick={cycleSpeed}
                      className="min-w-[40px] h-9 px-2 rounded-lg hover:bg-white/15 font-mono text-[11px] sm:text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      aria-label={`Playback speed ${playbackRate}x`}
                      title="Playback speed"
                      data-testid="guide-video-speed"
                    >
                      {playbackRate}×
                    </button>

                    {/* Captions Selector Popover (shown only when caption tracks are configured) */}
                    {guide.captions.length > 0 && (
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            setCaptionMenuOpen((o) => !o);
                          }}
                          className={`h-9 px-2 sm:px-2.5 rounded-lg flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                            captionMode !== 'off'
                              ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                              : 'hover:bg-white/15 text-white/85'
                          }`}
                          aria-label="Subtitles and captions"
                          aria-expanded={captionMenuOpen}
                          data-testid="guide-video-caption-button"
                        >
                          <Captions size={16} className="shrink-0" />
                          <span>{captionShortLabel}</span>
                        </button>

                        {captionMenuOpen && (
                          <div
                            className="absolute right-0 bottom-12 w-36 rounded-xl bg-slate-950/95 border border-white/15 shadow-2xl p-1.5 z-30"
                            role="menu"
                            data-testid="guide-video-caption-menu"
                          >
                            {guide.captions.map((track) => (
                              <button
                                key={track.code}
                                type="button"
                                role="menuitemradio"
                                aria-checked={captionMode === track.code}
                                onClick={() => {
                                  setCaptionMode(track.code);
                                  setCaptionMenuOpen(false);
                                }}
                                className={`w-full min-h-[38px] px-2.5 rounded-lg text-left text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                                  captionMode === track.code
                                    ? 'bg-emerald-600 text-white'
                                    : 'text-slate-200 hover:bg-white/10'
                                }`}
                                data-testid={`guide-caption-opt-${track.code}`}
                              >
                                <span>{track.label}</span>
                                {captionMode === track.code && <span className="text-[10px]">✓</span>}
                              </button>
                            ))}
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={captionMode === 'off'}
                              onClick={() => {
                                setCaptionMode('off');
                                setCaptionMenuOpen(false);
                              }}
                              className={`w-full min-h-[38px] px-2.5 rounded-lg text-left text-xs font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                                captionMode === 'off'
                                  ? 'bg-slate-700 text-white'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                              data-testid="guide-caption-opt-off"
                            >
                              <span>Off</span>
                              {captionMode === 'off' && <span className="text-[10px]">✓</span>}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Owner Hub: Direct Download Button */}
                    {guide.variant === 'owner' && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadVideo()}
                        disabled={downloadState === 'saving'}
                        className="h-9 px-2 sm:px-2.5 rounded-lg bg-white/15 hover:bg-emerald-600/90 text-white flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-70"
                        aria-label="Download Owner Guide Video"
                        title="Download Guide Video (MP4)"
                        data-testid="guide-video-download-btn"
                      >
                        {downloadState === 'saving' ? (
                          <Loader2 size={15} className="animate-spin shrink-0" />
                        ) : downloadState === 'saved' ? (
                          <Check size={15} className="text-emerald-300 shrink-0" />
                        ) : (
                          <Download size={15} className="shrink-0" />
                        )}
                        <span className="hidden sm:inline">
                          {downloadState === 'saving' ? 'Saving...' : downloadState === 'saved' ? 'Saved' : 'Download'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      data-testid="guide-video-fullscreen"
                    >
                      {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                    </button>

                    {/* Customer Hub: Three-Dot Menu with Download Video */}
                    {guide.variant !== 'owner' && (
                      <div ref={moreMenuRef} className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setCaptionMenuOpen(false);
                            setMoreMenuOpen((o) => !o);
                          }}
                          className="w-9 h-9 rounded-lg hover:bg-white/15 flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                          aria-label="More video options"
                          aria-expanded={moreMenuOpen}
                          aria-haspopup="menu"
                          title="More options"
                          data-testid="guide-video-more-button"
                        >
                          <MoreVertical size={18} />
                        </button>

                        {moreMenuOpen && (
                          <div
                            className="absolute right-0 bottom-12 w-44 rounded-xl bg-slate-950/95 border border-white/15 shadow-2xl p-1.5 z-30"
                            role="menu"
                            data-testid="guide-video-more-menu"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => void handleDownloadVideo()}
                              disabled={downloadState === 'saving'}
                              className="w-full min-h-[40px] px-2.5 rounded-lg text-left text-xs font-semibold text-slate-100 hover:bg-white/10 flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-70"
                              data-testid="guide-video-more-download"
                            >
                              {downloadState === 'saving' ? (
                                <Loader2 size={15} className="animate-spin text-emerald-400 shrink-0" />
                              ) : downloadState === 'saved' ? (
                                <Check size={15} className="text-emerald-400 shrink-0" />
                              ) : (
                                <Download size={15} className="text-emerald-400 shrink-0" />
                              )}
                              <span>
                                {downloadState === 'saving'
                                  ? 'Downloading...'
                                  : downloadState === 'saved'
                                    ? 'Download Started'
                                    : 'Download Video'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Interactive Chapter Jump Section */}
          <section className="p-3.5 sm:p-4 bg-[#FAF9F7] dark:bg-[#0D1017] space-y-2.5">
            <div className="flex items-baseline justify-between gap-2 px-0.5">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Chapters · च्याप्टरहरू
                </h3>
              </div>
              {activeChapter && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 truncate">
                  Now: {activeChapter.index} · {activeChapter.title}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {guide.chapters.map((ch) => {
                const isActive = activeChapter?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => seekTo(ch.startSec, true)}
                    className={`min-h-[54px] px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      isActive
                        ? 'bg-emerald-50/90 dark:bg-emerald-500/12 border-emerald-500/70 dark:border-emerald-400/50'
                        : 'bg-white dark:bg-[#161B24] border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                    data-testid={`guide-chapter-${ch.id}`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`font-mono text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-md shrink-0 mt-0.5 ${
                          isActive
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {ch.index}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={`text-xs font-semibold truncate ${
                            isActive
                              ? 'text-emerald-900 dark:text-emerald-200'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {ch.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {ch.titleNe}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {formatTime(ch.startSec)}
                      </span>
                      <ChevronRight
                        size={14}
                        className={isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default GuideVideoModal;
