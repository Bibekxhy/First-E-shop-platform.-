import { useState, useEffect, useRef, useCallback } from 'react';

export interface UseSpeechRecognitionOptions {
  lang?: string;
  continuous?: boolean;
  interimResults?: boolean;
  cleanCommand?: boolean;
  /** Automatically stop recognition after this many ms of silence once speech starts (only when continuous is true). Default: 2500ms. Set 0 to disable. */
  silenceTimeoutMs?: number;
  onResult?: (transcript: string, isFinal: boolean) => void;
  onEnd?: (finalTranscript: string) => void;
  onError?: (errorMessage: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript?: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
};

const getSpeechRecognitionCtor = (): SpeechRecognitionCtor | undefined => {
  if (typeof window === 'undefined') return undefined;
  const w = window as SpeechWindow;
  return w.SpeechRecognition || w.webkitSpeechRecognition;
};

/**
 * Merges an array of SpeechRecognition transcript chunks without dropping earlier words
 * and without duplicating cumulative chunks (a common Android Chrome / WebView quirk).
 */
export function mergeSpeechSegments(segments: string[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const cmpNorm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[,.;:!?]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  let acc = '';
  let prevChunkCmp = '';

  for (const raw of segments) {
    const chunk = (raw || '').replace(/\s+/g, ' ').trim();
    if (!chunk) continue;
    const chunkNorm = norm(chunk);
    const chunkCmp = cmpNorm(chunk);
    if (!chunkNorm) continue;

    if (!acc) {
      acc = chunk;
      prevChunkCmp = chunkCmp;
      continue;
    }

    const accNorm = norm(acc);
    const accCmp = cmpNorm(acc);

    // Skip exact repeat of accumulated text or immediately preceding chunk
    if (chunkNorm === accNorm || (chunkCmp && (chunkCmp === accCmp || chunkCmp === prevChunkCmp))) {
      continue;
    }

    // Android Chrome sometimes emits cumulative transcripts inside consecutive results
    if (accCmp && chunkCmp && chunkCmp.startsWith(accCmp + ' ')) {
      acc = chunk;
      prevChunkCmp = chunkCmp;
      continue;
    }

    // Skip if accumulated text already ends with this exact phrase
    if (accCmp && chunkCmp && accCmp.endsWith(' ' + chunkCmp)) {
      prevChunkCmp = chunkCmp;
      continue;
    }

    // Join cleanly without putting a space before punctuation
    const needsSpace = !/^[,.;:!?]/.test(chunk);
    acc = needsSpace ? `${acc} ${chunk}` : `${acc}${chunk}`;
    prevChunkCmp = chunkCmp;
  }

  return acc.trim();
}

/**
 * Strips conversational search command preambles so users can say:
 * "Search for white sneakers" -> "white sneakers"
 * "Show me black hoodie" -> "black hoodie"
 * "Find running shoes" -> "running shoes"
 */
export function cleanVoiceSearchQuery(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.trim();
  // Strip trailing punctuation
  cleaned = cleaned.replace(/[.?!,;]+$/, '').trim();

  // Strip leading command prefixes (case-insensitive)
  const prefixes = [
    /^(please\s+)?(search\s+for|search|find\s+me|find|show\s+me|look\s+for|look\s+up|i\s+want\s+to\s+find|i\s+want|get\s+me)\s+/i,
    /^(can\s+you\s+find|can\s+you\s+show\s+me|where\s+are|do\s+you\s+have)\s+/i,
  ];

  for (const rx of prefixes) {
    if (rx.test(cleaned)) {
      cleaned = cleaned.replace(rx, '').trim();
      break;
    }
  }

  return cleaned || raw.trim();
}

export function useSpeechRecognition(options: UseSpeechRecognitionOptions = {}) {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const isMountedRef = useRef(true);
  const silenceTimerRef = useRef<number | null>(null);
  const latestTextRef = useRef('');
  const finalizedRef = useRef(false);
  const abortedByUserRef = useRef(false);
  const errorRaisedRef = useRef(false);   // an error message was already shown for this try
  const langRetriedRef = useRef(false);   // the 'language not supported' retry with en-US was already done

  const isSupported = Boolean(getSpeechRecognitionCtor());

  // Keep latest callbacks in ref to avoid re-initializing recognition on every render
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearSilenceTimer();
      if (recognitionRef.current) {
        abortedByUserRef.current = true;
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore abort error
        }
      }
    };
  }, [clearSilenceTimer]);

  const stopListening = useCallback(() => {
    clearSilenceTimer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore error if already stopped
      }
    }
    if (isMountedRef.current) {
      setIsListening(false);
    }
  }, [clearSilenceTimer]);

  const abortListening = useCallback(() => {
    clearSilenceTimer();
    abortedByUserRef.current = true;
    latestTextRef.current = '';
    finalizedRef.current = true;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (isMountedRef.current) {
      setIsListening(false);
      setInterimTranscript('');
    }
  }, [clearSilenceTimer]);

  const startListening = useCallback((isRetry?: unknown) => {
    if (!isSupported) {
      const msg = 'Voice search does not work in this browser. Please type your search (Chrome on Android works best).';
      setError(msg);
      optionsRef.current.onError?.(msg);
      return;
    }

    clearSilenceTimer();

    // If currently listening, abort cleanly before starting fresh
    if (recognitionRef.current) {
      abortedByUserRef.current = true;
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    if (isRetry !== true) {
      langRetriedRef.current = false;
    }
    abortedByUserRef.current = false;
    errorRaisedRef.current = false;
    latestTextRef.current = '';
    finalizedRef.current = false;
    setError(null);
    setTranscript('');
    setInterimTranscript('');

    try {
      const SpeechRecognitionClass = getSpeechRecognitionCtor();
      if (!SpeechRecognitionClass) {
        throw new Error('Speech recognition is not supported in this browser.');
      }
      const recognition = new SpeechRecognitionClass();
      recognitionRef.current = recognition;

      const isContinuous = optionsRef.current.continuous ?? true;
      const silenceMs = optionsRef.current.silenceTimeoutMs ?? 2600;

      recognition.continuous = isContinuous;
      recognition.interimResults = optionsRef.current.interimResults ?? true;
      recognition.lang = (langRetriedRef.current ? 'en-US' : optionsRef.current.lang) || (typeof navigator !== 'undefined' ? navigator.language : 'en-US') || 'en-US';
      recognition.maxAlternatives = 1;

      const scheduleSilenceStop = () => {
        clearSilenceTimer();
        if (isContinuous && silenceMs > 0) {
          silenceTimerRef.current = window.setTimeout(() => {
            if (recognitionRef.current === recognition) {
              try {
                recognition.stop();
              } catch {
                // ignore
              }
            }
          }, silenceMs);
        }
      };

      recognition.onstart = () => {
        if (!isMountedRef.current || abortedByUserRef.current) return;
        setIsListening(true);
        setError(null);
      };

      recognition.onresult = (event: SpeechRecognitionResultEventLike) => {
        if (!isMountedRef.current || abortedByUserRef.current) return;

        const finalSegments: string[] = [];
        const interimSegments: string[] = [];

        // Always read from index 0 so earlier finalized chunks are never dropped when resultIndex advances
        for (let i = 0; i < event.results.length; ++i) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (!text.trim()) continue;
          if (res.isFinal) {
            finalSegments.push(text);
          } else {
            interimSegments.push(text);
          }
        }

        const fullFinal = mergeSpeechSegments(finalSegments);
        const fullInterim = mergeSpeechSegments(interimSegments);
        const combinedRaw = mergeSpeechSegments([fullFinal, fullInterim].filter(Boolean));
        if (!combinedRaw) return;

        const cleanedResult = optionsRef.current.cleanCommand !== false
          ? cleanVoiceSearchQuery(combinedRaw)
          : combinedRaw;

        latestTextRef.current = cleanedResult;
        const allResultsFinal = interimSegments.length === 0 && finalSegments.length > 0;

        if (allResultsFinal && !isContinuous) {
          finalizedRef.current = true;
          setTranscript(cleanedResult);
          setInterimTranscript('');
          optionsRef.current.onResult?.(cleanedResult, true);
        } else {
          // While continuous dictation is active, stream full accumulated text live and auto-finish after silence
          finalizedRef.current = false;
          setTranscript(fullFinal ? (optionsRef.current.cleanCommand !== false ? cleanVoiceSearchQuery(fullFinal) : fullFinal) : '');
          setInterimTranscript(cleanedResult);
          optionsRef.current.onResult?.(cleanedResult, false);
          scheduleSilenceStop();
        }
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (!isMountedRef.current) return;
        clearSilenceTimer();

        if (event.error === 'aborted' || abortedByUserRef.current) {
          return; // User or code stopped/aborted it; not an error
        }

        // This phone / browser does not know the chosen language: try plain English once, silently
        if (event.error === 'language-not-supported' && !langRetriedRef.current) {
          langRetriedRef.current = true;
          setIsListening(false);
          window.setTimeout(() => { if (isMountedRef.current) startListening(true); }, 50);
          return;
        }

        let friendlyMsg = 'Could not recognize speech. Please try again.';
        if (event.error === 'not-allowed') {
          friendlyMsg = 'Microphone is blocked. Allow the microphone for this site in your browser settings, then tap the mic again.';
        } else if (event.error === 'service-not-allowed') {
          friendlyMsg = 'Voice typing is turned off on this phone. Turn on Google voice typing (or Dictation on iPhone) and try again.';
        } else if (event.error === 'no-speech') {
          if (latestTextRef.current) return; // Already captured speech before silence
          friendlyMsg = 'I did not hear anything. Tap the mic and speak close to the phone.';
        } else if (event.error === 'audio-capture') {
          friendlyMsg = 'No microphone found, or another app is using it.';
        } else if (event.error === 'network') {
          friendlyMsg = 'Voice search needs the internet and the Google voice service. Check your connection and try again.';
        } else if (event.error === 'language-not-supported') {
          friendlyMsg = 'This browser cannot recognise that language. Please type your search.';
        }

        errorRaisedRef.current = true;
        setError(friendlyMsg);
        setIsListening(false);
        optionsRef.current.onError?.(friendlyMsg);
      };

      recognition.onend = () => {
        if (!isMountedRef.current) return;
        clearSilenceTimer();
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
        setIsListening(false);

        if (abortedByUserRef.current) {
          return;
        }

        const finalText = latestTextRef.current;
        // The microphone closed without a word and without an error (common on Android): say so, never fail silently
        if (!finalText && !errorRaisedRef.current) {
          errorRaisedRef.current = true;
          const msg = 'I did not hear anything. Tap the mic and speak close to the phone.';
          setError(msg);
          optionsRef.current.onError?.(msg);
        }
        if (finalText && !finalizedRef.current) {
          finalizedRef.current = true;
          setTranscript(finalText);
          setInterimTranscript('');
          optionsRef.current.onResult?.(finalText, true);
        }
        optionsRef.current.onEnd?.(finalText);
      };

      recognition.start();
    } catch (err: unknown) {
      clearSilenceTimer();
      if (isMountedRef.current) {
        setIsListening(false);
        const msg = err instanceof Error && err.message ? err.message : 'Failed to start microphone.';
        setError(msg);
        optionsRef.current.onError?.(msg);
      }
    }
  }, [isSupported, clearSilenceTimer]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  return {
    isSupported,
    isListening,
    transcript,
    interimTranscript,
    error,
    startListening,
    stopListening,
    abortListening,
    toggleListening,
    setError
  };
}
