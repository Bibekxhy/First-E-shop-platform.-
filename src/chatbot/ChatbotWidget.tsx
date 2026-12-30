import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, Copy, Link2, Loader2, MessageCircle, Mic, MicOff, Minus, PackageCheck, RotateCcw, Send, ShoppingBag, WifiOff, X } from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useStore } from '../context/StoreContext';
import type { ChatErrorResponse, ChatLimitStatus, ChatResponse, OrderDraft, ProductCard } from './types';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle } from '../components/SheetGrabHandle';
import { copyText } from '../utils/clipboard';

// How long we wait for the shop server to confirm an order before telling the customer it is still pending
const SERVER_CONFIRM_WAIT_MS = 20000;

type DraftState =
  | { kind: 'idle' }
  | { kind: 'placing' }
  | { kind: 'waiting'; orderId: string; token: string; prevUpdatedAt?: string; since: number }
  | { kind: 'confirmed'; orderId: string; token: string; serverTotal: number }
  | { kind: 'unconfirmed'; orderId: string; token: string }
  | { kind: 'cancelled' }
  | { kind: 'failed'; message: string };

interface UiMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  cards?: ProductCard[];
  draft?: OrderDraft;
  draftState?: DraftState;
  isError?: boolean;
  errorKind?: 'network' | 'timeout' | 'unavailable' | 'quota' | 'rate_limited' | 'not_configured' | 'general';
  retryPrompt?: string;
}

const SUGGESTIONS = [
  'Sasto products dekhaunu na',
  'Rs. 1000 bhitra ke ke cha?',
  'COD available cha?',
  'Sabai bhanda mahango ke cha?',
  'Delivery charge kati ho?'
];

const WELCOME: UiMessage = {
  id: 0,
  role: 'assistant',
  text: 'Hi! Ask me about clothes, prices, sizes, or delivery in English or Nepali.'
};

// Show plain text only: drop markdown symbols and conversational filler
const tidy = (t: string): string =>
  t
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[*-]\s+/gm, '• ')
    .replace(/[`#]/g, '')
    .replace(/^(?:sure|certainly|of course|absolutely)[!,. ]+\s*/i, '')
    .trim();

export const ChatbotWidget: React.FC = () => {
  const {
    currentScreen, activePortal, isCustomerAuthenticated, isOwnerLoggedIn, isServiceLoggedIn, settings,
    currentCustomer, placeOrder, orders, groups, getEffectivePrice,
    setOrderTargetItem, setZoomedImage, setIsCustomerAuthOpen, setIsCustomerOrdersOpen
  } = useStore();
  const hasServerSession = isCustomerAuthenticated || isOwnerLoggedIn || isServiceLoggedIn;

  const [open, setOpen] = useState(false);
  const [stickyBagVisible, setStickyBagVisible] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.body?.dataset?.npStickyBagVisible === 'true'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onBag = (e: Event) => setStickyBagVisible(Boolean((e as CustomEvent).detail));
    window.addEventListener('np-sticky-bag-visible', onBag);
    return () => window.removeEventListener('np-sticky-bag-visible', onBag);
  }, []);
  const [kbOpen, setKbOpen] = useState(false); // the phone keyboard is up: give the answers as much room as possible
  const [isFloatingBarHidden, setIsFloatingBarHidden] = useState(false);
  const [barDragX, setBarDragX] = useState(0);
  const [isBarDragging, setIsBarDragging] = useState(false);
  const floatingBarRef = useRef<HTMLButtonElement | null>(null);
  const dockedLineRef = useRef<HTMLDivElement | null>(null);
  const suppressLauncherClickRef = useRef(false);

  useEffect(() => { // other pop-ups (the message toast) wait while the chat is open, so they never cover it
    try { window.dispatchEvent(new CustomEvent('np-chat-open', { detail: open })); } catch { /* ignore */ }
    if (!open) setKbOpen(false);
  }, [open]);
  const [messages, setMessages] = useState<UiMessage[]>([WELCOME]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [limitReachedUntil, setLimitReachedUntil] = useState(0);
  const [limitPopupVisible, setLimitPopupVisible] = useState(false);
  const [limitPopupKey, setLimitPopupKey] = useState(0);
  const limitPopupTimerRef = useRef<number | null>(null);
  const checkingLimitRef = useRef(false);
  // Hooks must all stay ABOVE the `if (!visible) return null` below, or React crashes when the widget appears (blank screen).
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const authHeaders = (json = false): Record<string, string> => {
    const h: Record<string, string> = json ? { 'Content-Type': 'application/json' } : {};
    try { const t = sessionStorage.getItem('np_session_token'); if (t) h['Authorization'] = `Bearer ${t}`; } catch { /* ignore */ }
    return h;
  };

  const showLimitPopup = () => {
    setLimitPopupKey((k) => k + 1);
    setLimitPopupVisible(true);
    if (limitPopupTimerRef.current !== null) {
      window.clearTimeout(limitPopupTimerRef.current);
    }
    limitPopupTimerRef.current = window.setTimeout(() => {
      setLimitPopupVisible(false);
      limitPopupTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => () => {
    if (limitPopupTimerRef.current !== null) {
      window.clearTimeout(limitPopupTimerRef.current);
    }
  }, []);

  const fetchLimitStatus = async (timeoutMs = 2000): Promise<ChatLimitStatus | null> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch('/api/chat/limit', {
        method: 'GET',
        credentials: 'include',
        signal: controller.signal,
        headers: authHeaders(false)
      });
      if (!res.ok) return null;
      const data = (await res.json()) as ChatLimitStatus | null;
      if (data && data.ok) {
        if (data.limited && data.reason !== 'busy') {
          const until = data.resetAt || (Date.now() + Math.max(10, data.retryAfterSeconds || 60) * 1000);
          setLimitReachedUntil(until);
        } else if (data.remainingToday <= 0) {
          setLimitReachedUntil(data.resetAt || (Date.now() + 86_400_000));
        } else {
          setLimitReachedUntil(0);
        }
        return data;
      }
      return null;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };

  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voiceBaseInputRef = useRef('');

  const {
    isSupported: isVoiceSupported,
    isListening: isVoiceListening,
    interimTranscript: voiceInterimTranscript,
    startListening: startVoiceInput,
    stopListening: stopVoiceInput,
    abortListening: abortVoiceInput,
  } = useSpeechRecognition({
    cleanCommand: false,
    continuous: true,
    silenceTimeoutMs: 3000,
    interimResults: true,
    onResult: (transcriptText, isFinal) => {
      const merged = [voiceBaseInputRef.current, transcriptText].filter(Boolean).join(' ');
      setInput(merged);
      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.scrollLeft = inputRef.current.scrollWidth;
          if (isFinal) inputRef.current.focus();
        }
      });
    },
    onError: (err) => {
      setVoiceError(err);
      setTimeout(() => setVoiceError(null), 3500);
    }
  });

  const handleToggleVoice = () => {
    if (isVoiceListening) {
      stopVoiceInput();
    } else {
      voiceBaseInputRef.current = input.trim();
      startVoiceInput();
    }
  };

  const products = useMemo(() => {
    const m = new Map<string, any>();
    for (const g of groups || []) for (const it of g?.items || []) if (it?.id) m.set(it.id, it);
    return m;
  }, [groups]);

  // Swipe down to close the chatbot window; full-screen expansion is disabled.
  const sheet = useSheetSwipeGesture({ onClose: () => setOpen(false), isOpen: open, enableExpand: false });
  useDialogA11y({ isOpen: open, containerRef: sheet.sheetRef, onClose: () => setOpen(false) });

  // Visible inside the customer store hub only, unless hidden by the owner. Never in owner/service manager hubs or on welcome screen.
  const visible = currentScreen === 'store' && activePortal === 'customer' && !settings?.hideChatbot;

  // Horizontal swipe gesture on the chatbot floating bar & docked light-blue edge line:
  // - Swiping the floating bar to the RIGHT hides it off-screen, leaving only the light-blue line and glowing particles.
  // - Swiping that light-blue line back to the LEFT restores the floating bar.
  useEffect(() => {
    if (!visible || open) return;
    const targetEl: HTMLElement | null = isFloatingBarHidden ? dockedLineRef.current : floatingBarRef.current;
    if (!targetEl) return;

    let mode: 'pointer' | 'touch' | null = null;
    let activePointerId = -1;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let locked: 'x' | 'y' | null = null;
    let samples: Array<{ x: number; t: number }> = [];

    const resetBarDrag = () => {
      mode = null;
      activePointerId = -1;
      locked = null;
      lastDx = 0;
      setIsBarDragging(false);
      setBarDragX(0);
    };

    const startDrag = (clientX: number, clientY: number) => {
      startX = clientX;
      startY = clientY;
      lastDx = 0;
      locked = null;
      samples = [{ x: clientX, t: performance.now() }];
    };

    const moveDrag = (clientX: number, clientY: number) => {
      const mx = clientX - startX;
      const my = clientY - startY;

      if (!locked) {
        if (Math.abs(mx) < 6 && Math.abs(my) < 6) return;
        if (Math.abs(mx) >= Math.abs(my)) {
          locked = 'x';
          setIsBarDragging(true);
        } else {
          locked = 'y';
          mode = null;
          activePointerId = -1;
          return;
        }
      }

      if (locked !== 'x') return;

      const now = performance.now();
      samples.push({ x: clientX, t: now });
      while (samples.length > 2 && now - samples[0].t > 120) samples.shift();

      lastDx = mx;
      if (!isFloatingBarHidden) {
        // Floating bar is visible: allow dragging right off-screen (with slight left rubber-band)
        setBarDragX(mx >= 0 ? mx : mx * 0.2);
      } else {
        // Docked light-blue line is visible: allow dragging left to pull it back on-screen
        setBarDragX(mx <= 0 ? mx : 0);
      }
    };

    const finishDrag = (cancelled: boolean) => {
      const wasLockedX = locked === 'x';
      const dx = lastDx;

      if (!wasLockedX) {
        resetBarDrag();
        return;
      }

      if (Math.abs(dx) > 8) {
        suppressLauncherClickRef.current = true;
        window.setTimeout(() => {
          suppressLauncherClickRef.current = false;
        }, 120);
      }

      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(1, (last?.t ?? 0) - (first?.t ?? 0));
      const velocityX = ((last?.x ?? 0) - (first?.x ?? 0)) / dt; // px/ms

      resetBarDrag();

      if (cancelled) return;

      if (!isFloatingBarHidden) {
        // Swipe right to hide off-screen
        if (dx >= 24 || (velocityX >= 0.22 && dx >= 12)) {
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          setIsFloatingBarHidden(true);
        }
      } else {
        // Swipe left on the light blue line to restore the floating bar
        if (dx <= -18 || (velocityX <= -0.2 && dx <= -8)) {
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          setIsFloatingBarHidden(false);
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (mode !== null) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      mode = 'pointer';
      activePointerId = e.pointerId;
      startDrag(e.clientX, e.clientY);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      moveDrag(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      finishDrag(false);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      finishDrag(true);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (mode !== null || e.touches.length !== 1) return;
      mode = 'touch';
      startDrag(e.touches[0].clientX, e.touches[0].clientY);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (mode === 'touch' && e.touches.length === 1) {
        moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
      if (locked === 'x' && e.cancelable) {
        e.preventDefault();
      }
    };

    const onTouchEnd = () => {
      if (mode !== 'touch') return;
      finishDrag(false);
    };

    const onTouchCancel = () => {
      if (mode !== 'touch') return;
      finishDrag(true);
    };

    targetEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    targetEl.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchCancel);

    return () => {
      targetEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      targetEl.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [visible, open, isFloatingBarHidden]);

  useEffect(() => {
    if (settings?.hideChatbot && open) setOpen(false);
  }, [settings?.hideChatbot, open]);

  // Sync per-customer chatbot daily limit whenever the widget is active or signed-in user changes
  useEffect(() => {
    if (!visible) return;
    setLimitReachedUntil(0);
    setLimitPopupVisible(false);
    if (!hasServerSession) return;
    void fetchLimitStatus(2500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, hasServerSession, currentCustomer?.customerNumber]);

  // Scroll to the newest message
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading, open]);

  // Stop active voice dictation whenever the chat window minimizes or closes
  useEffect(() => {
    if (!open && isVoiceListening) {
      abortVoiceInput();
    }
  }, [open, isVoiceListening, abortVoiceInput]);

  // Countdown while the server asks the customer to slow down
  useEffect(() => {
    if (blockedUntil <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [blockedUntil]);

  const updateDraft = (id: number, state: DraftState) =>
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, draftState: state } : m)));

  // An order only counts as confirmed once the shop server's copy of it comes back (the server sets updatedAt)
  useEffect(() => {
    for (const m of messages) {
      const s = m.draftState;
      if (!s || s.kind !== 'waiting') continue;
      const order = (orders || []).find((o) => o.id === s.orderId);
      const item = order?.items.find((it) => it.token === s.token);
      if (order && item && order.updatedAt && order.updatedAt !== s.prevUpdatedAt) {
        updateDraft(m.id, { kind: 'confirmed', orderId: s.orderId, token: s.token, serverTotal: item.price * item.quantity });
      }
    }
  }, [orders, messages]);

  useEffect(() => {
    const waiting = messages.filter((m) => m.draftState?.kind === 'waiting');
    if (!waiting.length) return;
    const t = setInterval(() => {
      for (const m of waiting) {
        const s = m.draftState;
        if (s && s.kind === 'waiting' && Date.now() - s.since > SERVER_CONFIRM_WAIT_MS) {
          updateDraft(m.id, { kind: 'unconfirmed', orderId: s.orderId, token: s.token });
        }
      }
    }, 2000);
    return () => clearInterval(t);
  }, [messages]);

  if (!visible) return null;

  const secondsLeft = Math.max(0, Math.ceil((blockedUntil - now) / 1000));
  const blocked = secondsLeft > 0;

  const push = (m: Omit<UiMessage, 'id'>) => {
    const msg = { ...m, id: nextId.current++ };
    setMessages((prev) => [...prev, msg]);
    return msg.id;
  };

  const send = async (raw: string, opts?: { focusInputAfter?: boolean }) => {
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!text || loading || blocked) return;
    setInput('');

    // Pre-check for offline internet status
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      push({
        role: 'assistant',
        isError: true,
        errorKind: 'network',
        text: 'You seem to be offline. Please check your internet connection and try again.',
        retryPrompt: text
      });
      return;
    }

    // Conversation sent to the server: real turns only (the welcome text and error notes are not part of it)
    const history = [...messages, { id: -1, role: 'user' as const, text }]
      .filter((m) => m.id !== 0 && !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));
    push({ role: 'user', text });
    setLoading(true);

    const controller = new AbortController();
    const fetchTimeout = window.setTimeout(() => controller.abort(), 16000);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: authHeaders(true),
        body: JSON.stringify({ messages: history })
      });
      let data: ChatResponse | ChatErrorResponse | null = null;
      try { data = await res.json(); } catch { /* not JSON */ }

      if (data && data.ok) {
        if (data.usage && data.usage.remainingToday <= 0) {
          setLimitReachedUntil(data.usage.resetAt || (Date.now() + 86_400_000));
        }
        push({
          role: 'assistant',
          text: tidy(data.reply),
          cards: data.cards,
          draft: data.orderDraft || undefined,
          draftState: data.orderDraft ? { kind: 'idle' } : undefined
        });
      } else {
        const err = data && data.ok === false ? data : null;
        if (err?.retryAfterSeconds && (err.code === 'rate_limited' || err.code === 'quota' || err.code === 'busy')) {
          setBlockedUntil(Date.now() + Math.min(err.retryAfterSeconds, 120) * 1000);
          setNow(Date.now());
        }

        if (res.status === 401) {
          setIsCustomerAuthOpen(true);
          push({
            role: 'assistant',
            isError: true,
            errorKind: 'general',
            text: 'Please sign in to chat with the shopping assistant.',
            retryPrompt: text
          });
          return;
        }

        if (err?.limitReached || err?.code === 'rate_limited' || (res.status === 429 && err?.code !== 'quota')) {
          const until = err?.resetAt || (Date.now() + Math.max(10, err?.retryAfterSeconds || 60) * 1000);
          setLimitReachedUntil(until);
          setOpen(false);
          showLimitPopup();
          return;
        }

        let errorKind: 'network' | 'timeout' | 'unavailable' | 'quota' | 'rate_limited' | 'not_configured' | 'general' = 'unavailable';
        let errorMsg = '';

        if (err?.code === 'not_configured') {
          errorKind = 'not_configured';
          errorMsg = err.error || 'The AI assistant is not configured on this store yet. Please contact the store.';
        } else if (err?.code === 'quota') {
          errorKind = 'quota';
          errorMsg = err.error || 'The assistant has reached its free message quota for now. Please try again later or reach out on WhatsApp.';
        } else if (err?.code === 'timeout' || res.status === 504) {
          errorKind = 'timeout';
          errorMsg = err?.error || 'The assistant took too long to answer. Please try asking again.';
        } else if (err?.code === 'busy') {
          errorKind = 'unavailable';
          errorMsg = err.error || 'The AI assistant is temporarily busy with high request volume. Please try again in a few moments.';
        } else if (err?.code === 'bad_request' || res.status === 400) {
          errorKind = 'general';
          errorMsg = err?.error || 'Could not understand that request. Please type a question about clothes, prices, or sizes.';
        } else if (res.status === 502 || res.status === 503) {
          errorKind = 'unavailable';
          errorMsg = 'AI is temporarily unavailable right now. Please try again in a moment.';
        } else if (err?.error) {
          errorKind = 'unavailable';
          errorMsg = err.error;
        } else {
          errorKind = 'unavailable';
          errorMsg = 'AI is temporarily unavailable. Please try again in a moment.';
        }

        push({
          role: 'assistant',
          isError: true,
          errorKind,
          text: errorMsg,
          retryPrompt: text
        });
      }
    } catch (networkErr: any) {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const isTimeout = networkErr?.name === 'AbortError' || /timeout|timed out/i.test(networkErr?.message || '');

      let errorKind: 'network' | 'timeout' | 'unavailable' = 'network';
      let errorMsg = 'Could not reach the shop. Please check your internet connection and try again.';

      if (isOffline) {
        errorKind = 'network';
        errorMsg = 'You seem to be offline. Please check your internet connection and try again.';
      } else if (isTimeout) {
        errorKind = 'timeout';
        errorMsg = 'The connection timed out while contacting the shop. Please try again.';
      }

      push({
        role: 'assistant',
        isError: true,
        errorKind,
        text: errorMsg,
        retryPrompt: text
      });
    } finally {
      window.clearTimeout(fetchTimeout);
      setLoading(false);
      const isMobileOrTouch =
        typeof window !== 'undefined' &&
        (window.innerWidth < 640 || window.matchMedia?.('(pointer: coarse)').matches);
      if (opts?.focusInputAfter && !isMobileOrTouch) {
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    }
  };

  const confirmOrder = (msg: UiMessage) => {
    const draft = msg.draft;
    if (!draft || msg.draftState?.kind !== 'idle') return;

    if (!currentCustomer) {
      setIsCustomerAuthOpen(true);
      updateDraft(msg.id, { kind: 'failed', message: 'Please sign in or create an account, then ask me again to prepare your order.' });
      return;
    }
    const product = products.get(draft.productId);
    if (!product) {
      updateDraft(msg.id, { kind: 'failed', message: 'This product is no longer in the shop.' });
      return;
    }

    // The shop may have changed since the summary was shown: never place an order from an outdated summary
    const sizesNow: string[] = Array.isArray(product.availableSizes) && product.availableSizes.length ? product.availableSizes : [];
    if (sizesNow.length && !sizesNow.some((sz) => String(sz).toLowerCase() === draft.size.toLowerCase())) {
      updateDraft(msg.id, { kind: 'failed', message: `Size ${draft.size} is no longer offered for this product. Please ask me again to see the current sizes.` });
      return;
    }
    if (getEffectivePrice(Number(product.price), product) !== draft.unitPrice) {
      updateDraft(msg.id, { kind: 'failed', message: `The price changed to ${rs(getEffectivePrice(Number(product.price), product))} each. Please ask me to prepare the order again so you see the current price.` });
      return;
    }

    updateDraft(msg.id, { kind: 'placing' });
    const prev = (orders || []).find((o) => o.customerNumber === currentCustomer?.customerNumber && o.status === 'pending');
    // Same call the normal Order button uses; the shop server re-prices the order itself
    const res = placeOrder({
      productId: draft.productId,
      name: draft.name,
      imageUrl: product.imageUrl || draft.imageUrl || '',
      price: draft.basePrice,
      quantity: draft.quantity,
      selectedSize: draft.size,
      category: draft.category
    });
    if (res.success && res.orderId && res.token) {
      updateDraft(msg.id, { kind: 'waiting', orderId: res.orderId, token: res.token, prevUpdatedAt: prev?.updatedAt, since: Date.now() });
    } else {
      const why =
        res.reason === 'owner_cannot_order' ? 'Owner accounts cannot place customer orders.'
        : res.reason === 'not_logged_in' ? 'Please sign in first, then ask me again to prepare your order.'
        : 'The order could not be placed. Please try again or use the Order button on the product.';
      updateDraft(msg.id, { kind: 'failed', message: why });
    }
  };

  const openProduct = (card: ProductCard) => {
    const product = products.get(card.id);
    if (product) {
      setOrderTargetItem(product);
      setOpen(false); // the order form must not open under the chat window; the conversation is kept and comes back with the Ask AI button
    }
  };

  const zoom = (card: ProductCard) => {
    if (!card.imageUrl) return;
    setOpen(false); // the photo viewer opens on top of the page, not under the chat
    const product = products.get(card.id);
    setZoomedImage({
      url: card.imageUrl,
      title: card.name,
      images: product?.images?.length ? product.images : [card.imageUrl],
      currentIndex: 0,
      product
    });
  };

  // A link that opens this product in the shop (works for every product, also ones added later)
  const productLink = (id: string) => `${window.location.origin}/?product=${encodeURIComponent(id)}`;
  const copyLink = async (id: string) => {
    await copyText(productLink(id));
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
  };
  const copyOrderToken = async (token: string) => {
    await copyText(token);
    setCopiedToken(token);
    window.setTimeout(() => setCopiedToken((cur) => (cur === token ? null : cur)), 1800);
  };

  const rs = (n: number) => `Rs. ${n.toLocaleString('en-IN')}`;

  // ── pieces ────────────────────────────────────────────────────────────────
  // plain functions (not components) so the card strip keeps its scroll position and photos do not reload on every render
  // Cards in an old message are a snapshot. Before showing one, compare with the catalog this phone keeps in sync
  // with the shop, so a price change or a deleted product is never shown as current.
  const liveState = (c: ProductCard): { gone: boolean; price: number; changed: boolean; sizes: string[] } => {
    const p = products.get(c.id);
    if (!p) return { gone: groups.length > 0, price: c.price, changed: false, sizes: c.sizes };
    const price = getEffectivePrice(Number(p.price), p);
    const sizes = Array.isArray(p.availableSizes) && p.availableSizes.length ? p.availableSizes : c.sizes;
    return { gone: false, price, changed: price !== c.price, sizes };
  };

  const renderCards = (cards: ProductCard[]) => (
    <div className="flex gap-2 overflow-x-auto snap-x pb-1 -mx-1 px-1" style={{ scrollbarWidth: 'none' }}>
      {cards.map((c, idx) => {
        const live = liveState(c);
        return (
        <div
          key={`card-${c.id}-${idx}`}
          className="snap-start shrink-0 w-40 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shadow-xs"
        >
          <button
            type="button"
            onClick={() => zoom(c)}
            disabled={!c.imageUrl}
            className="block w-full h-32 bg-slate-100 dark:bg-slate-900 cursor-zoom-in disabled:cursor-default"
            aria-label={`View photo of ${c.name}`}
          >
            {c.imageUrl ? (
              <img
                src={c.imageUrl}
                alt={c.name}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
                onError={(e) => { (e.target as HTMLImageElement).style.opacity = '0.2'; }}
              />
            ) : null}
          </button>
          <div className="p-2 space-y-1">
            <a
              href={productLink(c.id)}
              onClick={(e) => { if (products.has(c.id)) { e.preventDefault(); openProduct(c); } }}
              className="block text-xs font-bold text-slate-900 dark:text-white leading-tight line-clamp-2 underline decoration-dotted underline-offset-2 decoration-[#1d6fe0]/60"
              title="Open this product"
            >
              {c.name}
            </a>
            <p className="text-sm font-extrabold text-[#1d6fe0]">
              {rs(live.price)}
              {live.changed && <span className="ml-1.5 text-[11px] font-bold text-amber-600">updated</span>}
              {!live.changed && c.originalPrice !== undefined && (
                <span className="ml-1.5 text-[11px] font-semibold text-slate-400 line-through">{rs(c.originalPrice)}</span>
              )}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">Sizes: {live.sizes.join(', ')}</p>
            {live.gone && <p className="text-[11px] font-bold text-rose-600">No longer available</p>}
            {products.has(c.id) && (
              <div className="flex gap-1 mt-1">
              <button
                type="button"
                onClick={() => copyLink(c.id)}
                className="shrink-0 px-2 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-100 text-[11px] font-bold rounded-lg flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform"
                aria-label={`Copy link to ${c.name}`}
                title="Copy product link"
              >
                {copiedId === c.id ? <Check size={12} /> : <Link2 size={12} />}
              </button>
              <button
                type="button"
                onClick={() => openProduct(c)}
                className="flex-1 py-1.5 bg-[#1d6fe0] hover:bg-[#1558c0] text-white text-[11px] font-bold rounded-lg flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-transform"
              >
                <ShoppingBag size={12} /> Order
              </button>
              </div>
            )}
          </div>
        </div>
        );
      })}
    </div>
  );

  const renderDraft = (msg: UiMessage) => {
    const d = msg.draft!;
    const s = msg.draftState || { kind: 'idle' as const };
    return (
      <div className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-2">
        <div className="flex gap-2.5">
          {d.imageUrl && <img loading="lazy" decoding="async" src={d.imageUrl} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0 bg-slate-200" />}
          <div className="min-w-0 text-xs text-slate-800 dark:text-slate-100 space-y-0.5">
            <p className="font-bold text-sm leading-tight">{d.name}</p>
            <p>Size: <b>{d.size}</b> · Qty: <b>{d.quantity}</b></p>
            <p>{rs(d.unitPrice)} each · Total: <b>{rs(d.total)}</b></p>
          </div>
        </div>

        {s.kind === 'idle' && (
          <>
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Not placed yet. Press Confirm to place this order.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => confirmOrder(msg)}
                className="flex-1 py-2 bg-[#e56800] hover:bg-[#c95b00] text-white text-xs font-bold uppercase tracking-wide rounded-lg cursor-pointer active:scale-95 transition-transform"
              >
                Confirm order
              </button>
              <button
                type="button"
                onClick={() => updateDraft(msg.id, { kind: 'cancelled' })}
                className="px-3 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 text-xs font-bold rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </>
        )}
        {s.kind === 'placing' && <p className="text-xs font-semibold flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Placing order…</p>}
        {s.kind === 'waiting' && (
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <Loader2 size={13} className="animate-spin" /> Sent. Waiting for the shop server to confirm…
          </p>
        )}
        {s.kind === 'confirmed' && (
          <div className="text-xs space-y-1.5">
            <p className="font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1"><Check size={14} /> Order confirmed by the shop server</p>
            <div className="flex items-center justify-between gap-2 bg-white/80 dark:bg-slate-900/70 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/60">
              <span className="truncate">Code: <b className="font-mono text-slate-900 dark:text-white">{s.token}</b></span>
              <button
                type="button"
                onClick={() => void copyOrderToken(s.token)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0 transition-colors"
                aria-label={`Copy order code ${s.token}`}
              >
                {copiedToken === s.token ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={11} />}
                <span>{copiedToken === s.token ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <p>Price for this item: <b>{rs(s.serverTotal)}</b>{s.serverTotal !== d.total && ' (updated by the shop)'}</p>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setIsCustomerOrdersOpen(true);
              }}
              className="w-full mt-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
            >
              <PackageCheck size={13} />
              <span>View My Orders</span>
            </button>
          </div>
        )}
        {s.kind === 'unconfirmed' && (
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">
            Saved on this phone, but the shop server has not confirmed it yet. It will keep trying. Check My Orders in a moment.
          </p>
        )}
        {s.kind === 'cancelled' && <p className="text-xs text-slate-500 dark:text-slate-400">Order not placed.</p>}
        {s.kind === 'failed' && <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">{s.message}</p>}
      </div>
    );
  };

  return (
    <>
      <style>{`
        .npai-launch{background:linear-gradient(135deg,#38bdf8 0%,#1d6fe0 45%,#1e40af 100%);box-shadow:0 10px 28px -6px rgba(29,111,224,.55),0 2px 6px rgba(0,0,0,.18),inset 0 1px 0 rgba(255,255,255,.35)}
        .npai-launch::before{content:"";position:absolute;inset:-4px;border-radius:9999px;border:2px solid rgba(56,189,248,.55);animation:npaiRing 2.8s ease-out infinite;pointer-events:none}
        .npai-head{background:radial-gradient(120% 140% at 0% 0%,#5cc8ff 0%,#1d6fe0 38%,#1e3a8a 100%)}
        .npai-body{background-color:#e9f5ff;background-image:radial-gradient(rgba(14,165,233,.18) 1.2px,transparent 1.2px),linear-gradient(180deg,#dff1ff 0%,#eef8ff 55%,#e3f3ff 100%);background-size:14px 14px,100% 100%}
        .dark .npai-body{background-color:#08131f;background-image:radial-gradient(rgba(56,189,248,.12) 1px,transparent 1px),linear-gradient(180deg,#0a1a2c,#08131f)}
        .npai-user{background:linear-gradient(135deg,#2f8bf0,#1d4ed8);box-shadow:0 4px 12px -4px rgba(29,111,224,.45)}
        .npai-in{animation:npaiIn .22s ease-out both}
        .npai-edge-line{background:linear-gradient(180deg,#bae6fd 0%,#38bdf8 48%,#7dd3fc 100%);box-shadow:0 0 12px 2px rgba(56,189,248,.95),0 0 26px 6px rgba(14,165,233,.65);animation:npaiEdgePulse 2.2s ease-in-out infinite}
        .npai-edge-particle{position:absolute;border-radius:9999px;background:#bae6fd;box-shadow:0 0 8px 2px rgba(56,189,248,.95),0 0 14px 4px rgba(125,211,252,.7);pointer-events:none;animation:npaiParticleFloat 2.4s ease-in-out infinite}
        @keyframes npaiRing{0%{transform:scale(.92);opacity:.9}70%,100%{transform:scale(1.22);opacity:0}}
        @keyframes npaiIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}
        @keyframes npaiEdgePulse{0%,100%{opacity:.88;filter:brightness(1)}50%{opacity:1;filter:brightness(1.22)}}
        @keyframes npaiParticleFloat{0%,100%{transform:translate3d(0,0,0) scale(.85);opacity:.45}50%{transform:translate3d(-5px,-4px,0) scale(1.25);opacity:1}}
      `}</style>
      {/* Streamlined alert when customer hits daily AI assistant limit */}
      {limitPopupVisible &&
        typeof document !== 'undefined' &&
        (() => {
          const waDigits = String(settings?.whatsapp || '').replace(/\D/g, '');
          const waHref = waDigits.length >= 7 ? `https://wa.me/${waDigits}` : '';
          return createPortal(
            <div
              key={limitPopupKey}
              role="alert"
              aria-live="assertive"
              data-testid="chatbot-limit-popup"
              className={`npai-in fixed ${
                stickyBagVisible
                  ? 'bottom-[132px] sm:bottom-[142px]'
                  : 'bottom-[70px] sm:bottom-[76px]'
              } inset-x-3 sm:inset-x-auto sm:right-5 sm:w-full sm:max-w-sm z-[92] flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700/80 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md`}
            >
              <div
                aria-hidden="true"
                className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0"
              >
                <AlertCircle size={17} strokeWidth={2.2} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white leading-tight truncate">
                  Daily chat limit reached
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5 truncate">
                  {waHref ? 'Resets tomorrow · Message us on WhatsApp' : 'Resets tomorrow — browse the shop anytime'}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {waHref && (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-9 px-3 py-1.5 rounded-xl bg-[#128C43] hover:bg-[#0F7537] active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <MessageCircle size={14} strokeWidth={2.2} />
                    <span>WhatsApp</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLimitPopupVisible(false)}
                  aria-label="Dismiss limit message"
                  className="min-w-8 min-h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
            </div>,
            document.body
          );
        })()}

      {/* Floating button (swipe right to hide off-screen into light blue line + glowing particles) */}
      {!open && !isFloatingBarHidden && (
        <button
          ref={floatingBarRef}
          type="button"
          data-testid="chatbot-floating-bar"
          data-prevent-subcat-swipe="true"
          onClick={async () => {
            if (suppressLauncherClickRef.current) return;
            if (limitReachedUntil > Date.now()) {
              showLimitPopup();
              return;
            }
            if (!hasServerSession) {
              setOpen(true);
              return;
            }
            if (checkingLimitRef.current) return;
            checkingLimitRef.current = true;
            try {
              const st = await fetchLimitStatus(1500);
              if (st && ((st.limited && st.reason !== 'busy') || st.remainingToday <= 0)) {
                showLimitPopup();
                return;
              }
              setOpen(true);
            } finally {
              checkingLimitRef.current = false;
            }
          }}
          style={{
            transform: barDragX !== 0 ? `translate3d(${barDragX}px, 0, 0)` : undefined,
            transition: isBarDragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
          className={`npai-launch fixed ${
            stickyBagVisible
              ? 'bottom-[78px] right-3 sm:bottom-[86px] sm:right-5'
              : 'bottom-4 right-4 sm:bottom-5 sm:right-5'
          } z-40 flex items-center gap-1.5 pl-1.5 pr-3 h-[42px] rounded-full text-white cursor-pointer hover:brightness-110 active:scale-95 transition-all select-none touch-pan-y focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300`}
          aria-label="Open AI shopping assistant (or swipe right to hide)"
          title="Ask AI · Swipe right to hide"
        >
          <span className="relative w-8 h-8 rounded-full bg-white ring-2 ring-sky-200/80 flex items-center justify-center shrink-0 shadow-sm" aria-hidden="true">
            <img loading="lazy" decoding="async" src="/assets/chatbot-mascot.png" alt="" width={26} height={24} className="w-[24px] h-auto object-contain" draggable={false} />
          </span>
          <span className="flex flex-col items-start leading-none">
            <span className="text-xs font-extrabold tracking-wide">Ask AI</span>
            <span className="text-[11px] font-medium text-white/85 mt-0.5">Shopping help</span>
          </span>
        </button>
      )}

      {/* Docked off-screen indicator: light blue line + glowing particles (swipe left to restore floating bar) */}
      {!open && isFloatingBarHidden && (
        <div
          ref={dockedLineRef}
          role="button"
          tabIndex={0}
          data-testid="chatbot-docked-edge-line"
          data-prevent-subcat-swipe="true"
          aria-label="Swipe left to restore AI shopping assistant"
          title="Swipe left to restore Ask AI"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowLeft') {
              e.preventDefault();
              setIsFloatingBarHidden(false);
            }
          }}
          style={{
            transform: barDragX < 0 ? `translate3d(${Math.max(-28, barDragX * 0.45)}px, 0, 0)` : undefined,
            transition: isBarDragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)'
          }}
          className={`fixed ${
            stickyBagVisible ? 'bottom-[74px] sm:bottom-[84px]' : 'bottom-3 sm:bottom-4'
          } right-0 z-40 w-7 h-16 flex items-center justify-end select-none touch-none cursor-grab active:cursor-grabbing`}
        >
          {/* Glowing particles drifting beside the light blue line */}
          <span className="npai-edge-particle w-1.5 h-1.5 right-[5px] top-[10px]" style={{ animationDelay: '0s', animationDuration: '2.1s' }} aria-hidden="true" />
          <span className="npai-edge-particle w-2 h-2 right-[9px] top-[20px]" style={{ animationDelay: '0.45s', animationDuration: '2.6s' }} aria-hidden="true" />
          <span className="npai-edge-particle w-1.5 h-1.5 right-[6px] top-[31px]" style={{ animationDelay: '0.9s', animationDuration: '2.2s' }} aria-hidden="true" />
          <span className="npai-edge-particle w-2 h-2 right-[11px] top-[41px]" style={{ animationDelay: '1.35s', animationDuration: '2.5s' }} aria-hidden="true" />
          <span className="npai-edge-particle w-1.5 h-1.5 right-[5px] top-[50px]" style={{ animationDelay: '1.75s', animationDuration: '2.3s' }} aria-hidden="true" />
          <span className="npai-edge-particle w-1 h-1 right-[13px] top-[26px]" style={{ animationDelay: '0.25s', animationDuration: '1.9s' }} aria-hidden="true" />

          {/* Light blue glowing edge line */}
          <span
            className="npai-edge-line w-[4px] h-[52px] rounded-l-full shrink-0"
            aria-hidden="true"
          />
        </div>
      )}

      {/* Chat window (normal floating size only; full-screen mode removed) */}
      {open && (
        <div
          ref={sheet.sheetRef}
          style={sheet.sheetStyle}
          role="dialog"
          aria-modal="true"
          aria-label="AI shopping assistant"
          className={`fixed z-[60] inset-x-2 bottom-2 ${kbOpen ? 'top-2' : 'top-16'} sm:top-auto sm:inset-auto sm:bottom-4 sm:right-4 sm:w-[390px] sm:h-[600px] sm:max-h-[calc(100vh-2rem)] flex flex-col rounded-3xl overflow-hidden bg-white dark:bg-slate-900 border border-blue-900/10 dark:border-sky-400/20 shadow-[0_24px_60px_-12px_rgba(20,70,170,.45)] focus:outline-none`}
        >
          <div data-sheet-drag-zone="true" className="npai-head text-white shrink-0">
            <SheetGrabHandle
              isFullScreen={false}
              gestureHint={sheet.gestureHint}
              tone="dark"
              className="!bg-transparent !pt-1.5 !pb-0.5"
            />
            <div className={`flex items-center gap-2.5 px-3 ${kbOpen ? 'py-1.5' : 'pt-1 pb-2.5'}`}>
              <div className="relative w-10 h-10 rounded-full bg-white ring-2 ring-sky-200/80 flex items-center justify-center shadow-md"><img loading="lazy" decoding="async" src="/assets/chatbot-mascot.png" alt="" width={34} height={31} className="w-[30px] h-auto object-contain" draggable={false} /><span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-300 ring-2 ring-[#1d4ed8]" aria-hidden="true" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold leading-tight">AI Shopping Assistant</p>
                {!kbOpen && <p className="text-[11px] opacity-90 leading-tight">English · नेपाली · Roman Nepali</p>}
              </div>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer" aria-label="Minimize chat" title="Minimize">
                <Minus size={18} />
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setMessages([WELCOME]); setInput(''); }}
                className="p-1.5 rounded-lg hover:bg-white/20 cursor-pointer"
                aria-label="Close and clear chat"
                title="Close and clear chat"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div ref={scrollRef} className="npai-body flex-1 overflow-y-auto px-3 py-3 space-y-3">
            {messages.map((m, idx) => (
              <div key={`chat-msg-${m.id}-${idx}`} className={`npai-in flex flex-col gap-2 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                    m.role === 'user'
                      ? 'npai-user text-white rounded-br-md'
                      : m.isError
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-900 rounded-bl-md'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-blue-900/10 dark:border-slate-700 rounded-bl-md shadow-[0_2px_8px_-3px_rgba(20,60,150,.18)]'
                  }`}
                >
                  {m.isError ? (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-start gap-2">
                        {m.errorKind === 'network' ? (
                          <WifiOff size={15} className="text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <AlertCircle size={15} className="text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <span className="flex-1">{m.text}</span>
                      </div>
                      {m.retryPrompt && !loading && !blocked && (
                        <div className="flex justify-end pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              inputRef.current?.blur();
                              send(m.retryPrompt!, { focusInputAfter: false });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/40 dark:hover:bg-rose-900/60 rounded-lg cursor-pointer transition-colors"
                          >
                            <RotateCcw size={11} /> Try again
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    m.text
                  )}
                </div>
                {m.cards && m.cards.length > 0 && <div className="w-full">{renderCards(m.cards)}</div>}
                {m.draft && <div className="w-full">{renderDraft(m)}</div>}
              </div>
            ))}

            {messages.length === 1 && !loading && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {SUGGESTIONS.map((s, idx) => (
                  <button
                    key={`sug-${idx}`}
                    type="button"
                    onClick={() => {
                      inputRef.current?.blur();
                      send(s, { focusInputAfter: false });
                    }}
                    className="px-3 py-2 min-h-[36px] text-xs font-semibold rounded-full border border-[#1d6fe0]/40 text-[#0b4fb3] dark:text-sky-200 bg-white/90 dark:bg-slate-800 hover:bg-[#1d6fe0]/10 hover:border-[#1d6fe0] active:scale-95 transition-all cursor-pointer shadow-xs"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {loading && (
              <div className="flex items-start" aria-live="polite" aria-label="Assistant is typing">
                <div className="px-3.5 py-3 rounded-2xl rounded-bl-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex gap-1">
                  {[0, 150, 300].map((d) => (
                    <span key={d} className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: `${d}ms` }} />
                  ))}
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const textToSend = input;
              if (isVoiceListening) abortVoiceInput();
              const isMobileOrTouch = window.innerWidth < 640 || window.matchMedia?.('(pointer: coarse)').matches;
              if (isMobileOrTouch) inputRef.current?.blur(); // on a phone, close the keyboard so the answer and the products can be seen
              send(textToSend, { focusInputAfter: !isMobileOrTouch });
            }}
            className="shrink-0 p-2.5 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {blocked && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 mb-1.5 px-1">Please wait {secondsLeft}s before sending another message.</p>
            )}
            {voiceError && (
              <p className="text-[11px] text-red-500 dark:text-red-400 mb-1.5 px-1">{voiceError}</p>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                onFocus={() => setKbOpen(true)}
                onBlur={() => setKbOpen(false)}
                value={input}
                onChange={(e) => {
                  if (isVoiceListening) abortVoiceInput();
                  setInput(e.target.value);
                }}
                maxLength={600}
                placeholder={isVoiceListening ? "Listening... speak now" : "Ask about clothes, prices…"}
                className={`flex-1 min-w-0 h-11 px-4 text-base sm:text-sm rounded-full bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#1d6fe0]/50 transition-all ${
                  isVoiceListening ? 'ring-2 ring-red-400/50 border border-red-400' : ''
                }`}
                aria-label="Message"
              />
              <button
                type="button"
                onClick={handleToggleVoice}
                className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center cursor-pointer active:scale-95 transition-all relative ${
                  isVoiceListening
                    ? 'bg-red-500 text-white shadow-md shadow-red-500/30 animate-pulse'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}
                title={
                  !isVoiceSupported
                    ? 'Voice input is not supported in this browser'
                    : isVoiceListening
                    ? 'Listening... Click to stop'
                    : 'Speak to chatbot'
                }
                aria-label={isVoiceListening ? 'Stop microphone' : 'Use microphone'}
              >
                {isVoiceListening ? <MicOff size={17} /> : <Mic size={17} />}
                {isVoiceListening && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500"></span>
                  </span>
                )}
              </button>
              <button
                type="submit"
                disabled={!input.trim() || loading || blocked}
                className="w-11 h-11 shrink-0 rounded-full bg-gradient-to-br from-[#38bdf8] to-[#1d4ed8] hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                aria-label="Send message"
              >
                <Send size={17} />
              </button>
            </div>
            {isVoiceListening && (
              <p className="text-[11px] text-red-600 dark:text-red-400 mt-1.5 px-1 font-medium leading-snug break-words">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 inline-block mr-1.5 align-middle"></span>
                <span>{voiceInterimTranscript ? `Heard: "${voiceInterimTranscript}"` : 'Listening... Speak your full question or order'}</span>
              </p>
            )}
            {!kbOpen && <p className="text-[11px] text-slate-400 mt-1.5 px-1">AI can make mistakes. Check the price and size before confirming an order.</p>}
          </form>
        </div>
      )}
    </>
  );
};
