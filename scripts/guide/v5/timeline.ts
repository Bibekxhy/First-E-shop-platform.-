/**
 * Customer Guide V6 (1080p60 Studio Edition) — Exact Voice-Locked Timeline & Asset Manifest
 * Synchronized to uploaded ElevenLabs Kaanchi Nepali narration (147.72s, 21 exact acoustic beats across 7 chapters).
 * Zero CC captions (clean motion-graphics studio video without subtitle bars).
 */
import path from 'node:path';

export const TMP_ROOT = '/tmp/guide_v5_tmp';
export const ASSETS_DIR = path.join(TMP_ROOT, 'assets');
export const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
export const RENDER_DIR = path.join(TMP_ROOT, 'render');
export const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
export const SFX_DIR = path.join(TMP_ROOT, 'sfx');

export const OUT_DIR = path.resolve(process.cwd(), 'public/guide');
export const STUDIO_ASSETS_DIR = path.resolve(process.cwd(), 'scripts/guide/v5/studio-assets');
export const AISTUDIO_DIR = path.resolve(process.cwd(), 'public/assets/aistudio');

export const UPLOADED = {
  voiceMp3: path.join(
    AISTUDIO_DIR,
    'ElevenLabs_2026-12-28T12_43_50_Kaanchi_-_Calm_Social_Media_Explainer_pvc_s65_sim80_v4_e427ab85.mp3'
  ),
  orderChimeAudio: path.resolve(process.cwd(), 'public/assets/audio/order-placed.mp3'),
  studioBg: path.join(STUDIO_ASSETS_DIR, 'studio_bg.jpg'),
  hostAvatar: path.join(STUDIO_ASSETS_DIR, 'host_avatar.png'),
  pointerHand: path.join(STUDIO_ASSETS_DIR, 'pointer_hand.png'),
  swipeHand: path.join(STUDIO_ASSETS_DIR, 'swipe_hand.png'),
  codShield: path.join(STUDIO_ASSETS_DIR, 'cod_shield.png'),
  parcelBox: path.join(STUDIO_ASSETS_DIR, 'parcel_box.png')
} as const;

export const VIDEO_W = 1920;
export const VIDEO_H = 1080;
export const VIDEO_FPS = 60;
export const LEAD_IN_SEC = 0.25;
export const OUTRO_HOLD_SEC = 1.4;
export const AUDIO_DUR_SEC = 147.722;
export const TOTAL_VIDEO_DUR_SEC = Number((LEAD_IN_SEC + AUDIO_DUR_SEC + OUTRO_HOLD_SEC).toFixed(3)); // 149.372s
export const XFADE_SEC = 0.4;

export interface BeatTiming {
  id: string;
  /** Global timeline start (seconds, including LEAD_IN_SEC) */
  startSec: number;
  /** Global timeline end (seconds, including LEAD_IN_SEC) */
  endSec: number;
  label: string;
}

export interface SceneSpecV5 {
  id: string;
  chapterId: string;
  chapterIndex: string;
  title: string;
  titleNe: string;
  summary: string;
  /** Journey progress stage 0..4 (Welcome, Browse, Inspect, Order, Track) */
  stageIndex: number;
  layout: 'split' | 'mobile_spotlight' | 'manager_spotlight';
  /** Global timeline start (excluding prior xfade overlap) */
  startSec: number;
  /** Global timeline end (excluding next xfade overlap) */
  endSec: number;
  /** Feature highlight bullets shown on the right panel in mobile_spotlight scenes */
  spotlightCards?: Array<{ tag: string; title: string; subtitle: string; showFromRelSec: number }>;
  beats: BeatTiming[];
}

const t = (audioSec: number) => Number((LEAD_IN_SEC + audioSec).toFixed(3));

export const SCENES_V5: SceneSpecV5[] = [
  {
    id: '01_homepage_login_register',
    chapterId: 'homepage-login-register',
    chapterIndex: '01',
    title: 'Homepage, Sign In & Register',
    titleNe: 'होमपेज, लगइन र नयाँ खाता',
    summary: 'Browse fresh arrivals on the live homepage, sign in instantly with Mobile/Email & 4-digit PIN, or create a new Nepal account.',
    stageIndex: 0,
    layout: 'split',
    startSec: 0,
    endSec: t(22.73), // 22.98s
    beats: [
      { id: '01_b1_homepage', startSec: 0, endSec: t(7.69), label: 'Welcome, Fresh Arrivals & Sign In' },
      { id: '01_b2_signin', startSec: t(7.69), endSec: t(13.94), label: 'Returning Sign In (Mobile/Email + 4-Digit PIN)' },
      { id: '01_b3_register', startSec: t(13.94), endSec: t(22.73), label: 'Create Account (Nepal Address) & Back Button' }
    ]
  },
  {
    id: '02_storefront_search_grid',
    chapterId: 'storefront-search-grid',
    chapterIndex: '02',
    title: 'Storefront, Search, Filters & Grid',
    titleNe: 'स्टोरफ्रन्ट, खोज, फिल्टर र ग्रिड',
    summary: 'Use top header shortcuts, switch 1–4 column grids in one tap, search by text, voice, or photo, swipe categories, and apply Filters.',
    stageIndex: 1,
    layout: 'split',
    startSec: t(22.73), // 22.98s
    endSec: t(44.59),   // 44.84s
    beats: [
      { id: '02_b1_header_grid', startSec: t(22.73), endSec: t(31.22), label: 'Header Icons & 1–4 Column Grid Switch' },
      { id: '02_b2_search_voice', startSec: t(31.22), endSec: t(38.31), label: 'Text, Voice & Photo Search' },
      { id: '02_b3_categories_filters', startSec: t(38.31), endSec: t(44.59), label: 'Category Swipe & Price/Size/Sale Filters' }
    ]
  },
  {
    id: '03_product_zoom_wishlist_back',
    chapterId: 'product-zoom-wishlist-back',
    chapterIndex: '03',
    title: 'Full View, Zoom, Wishlist & Back',
    titleNe: 'फुल भ्यु, जुम, मनपर्ने र ब्याक बटन',
    summary: 'Open Full View for multi-angle photos, zoom fabric up close, read Size & Fit Guide and reviews, save with Heart, and tap Back.',
    stageIndex: 2,
    layout: 'split',
    startSec: t(44.59), // 44.84s
    endSec: t(62.92),   // 63.17s
    beats: [
      { id: '03_b1_fullview', startSec: t(44.59), endSec: t(50.10), label: 'Full View Multi-Angle Gallery' },
      { id: '03_b2_zoom_size', startSec: t(50.10), endSec: t(56.10), label: 'Fabric Zoom, Size Guide & Reviews' },
      { id: '03_b3_wishlist_back', startSec: t(56.10), endSec: t(62.92), label: 'Favourites Heart & Back to Store' }
    ]
  },
  {
    id: '04_customer_places_order',
    chapterId: 'customer-places-order',
    chapterIndex: '04',
    title: 'Live Order, Promo & COD Confirm',
    titleNe: 'लाइभ अर्डर, प्रोमो कोड र कन्फर्म',
    summary: 'Pick your size and stock-verified quantity, apply promo code WELCOME10, verify your Nepal address & total, and confirm Order #209.',
    stageIndex: 3,
    layout: 'mobile_spotlight',
    startSec: t(62.92), // 63.17s
    endSec: t(82.76),   // 83.01s
    spotlightCards: [
      {
        tag: 'STEP 1 · SIZE & STOCK',
        title: 'Pick Size & Stock-Verified Qty',
        subtitle: 'Select your exact size with live inventory verification',
        showFromRelSec: 1.0
      },
      {
        tag: 'STEP 2 · INSTANT SAVINGS',
        title: 'Apply Promo Code WELCOME10',
        subtitle: 'Unlock instant coupon discount & verify saved Nepal address',
        showFromRelSec: 6.5
      },
      {
        tag: 'STEP 3 · ZERO ADVANCE PAY',
        title: 'Confirm COD · Order #209 Ready',
        subtitle: 'Instant Cash on Delivery order lands straight in your Bag',
        showFromRelSec: 13.4
      }
    ],
    beats: [
      { id: '04_b1_open_order', startSec: t(62.92), endSec: t(69.50), label: 'Tap Order, Pick Size & Quantity' },
      { id: '04_b2_promo_address', startSec: t(69.50), endSec: t(76.40), label: 'Apply WELCOME10 & Check Address/Total' },
      { id: '04_b3_confirm_order', startSec: t(76.40), endSec: t(82.76), label: 'Confirm Order #209 (Cash on Delivery)' }
    ]
  },
  {
    id: '05_manager_confirms_order',
    chapterId: 'manager-confirms-order',
    chapterIndex: '05',
    title: 'Manager Views & Confirms Order #209',
    titleNe: 'म्यानेजरले अर्डर हेर्ने र कन्फर्म गर्ने',
    summary: 'Live Manager Orders Hub view: Order #209 arrives instantly, manager verifies item, size & delivery address, and taps Accept.',
    stageIndex: 3,
    layout: 'manager_spotlight',
    startSec: t(82.76),  // 83.01s
    endSec: t(101.16),   // 101.41s
    beats: [
      { id: '05_b1_manager_inbox', startSec: t(82.76), endSec: t(89.77), label: 'Order #209 Arrives Live in Orders Hub' },
      { id: '05_b2_manager_inspect', startSec: t(89.77), endSec: t(95.30), label: 'Manager Verifies Item, Size & Address' },
      { id: '05_b3_manager_accept', startSec: t(95.30), endSec: t(101.16), label: 'Accept Order & Send Live Customer Update' }
    ]
  },
  {
    id: '06_bag_tracking_chat_ai',
    chapterId: 'bag-tracking-chat-ai',
    chapterIndex: '06',
    title: 'Live Tracking, Message Box & Ask AI',
    titleNe: 'लाइभ ट्र्याकिङ, म्यासेज बक्स र एआई',
    summary: 'See Order #209 live as Accepted in Orders Bag, rate delivered orders, chat directly in Message Box, and use or swipe-hide Ask AI.',
    stageIndex: 4,
    layout: 'split',
    startSec: t(101.16), // 101.41s
    endSec: t(124.33),   // 124.58s
    beats: [
      { id: '06_b1_bag_live_status', startSec: t(101.16), endSec: t(109.29), label: 'Bag Shows #209 Accepted + Star Reviews' },
      { id: '06_b2_message_box', startSec: t(109.29), endSec: t(116.34), label: 'Blue Message Box Direct Live Chat' },
      { id: '06_b3_chatbot_swipe', startSec: t(116.34), endSec: t(124.33), label: 'Bilingual Ask AI & Swipe Right to Hide' }
    ]
  },
  {
    id: '07_account_menu_theme',
    chapterId: 'account-menu-theme',
    chapterIndex: '07',
    title: 'Account, Slide Menu & Dark Mode',
    titleNe: 'एकाउन्ट, स्लाइड मेनु र डार्क मोड',
    summary: 'Manage profile, edit address & PIN security, explore Slide Menu Favourites, Policies & Report a Problem, and toggle Dark/Light mode.',
    stageIndex: 4,
    layout: 'split',
    startSec: t(124.33), // 124.58s
    endSec: TOTAL_VIDEO_DUR_SEC, // 149.372s
    beats: [
      { id: '07_b1_account_section', startSec: t(124.33), endSec: t(132.12), label: 'Account Profile, Edit Address & PIN Security' },
      { id: '07_b2_slide_menu', startSec: t(132.12), endSec: t(140.20), label: 'Slide Menu: Favourites, Policies & Report' },
      { id: '07_b3_theme_exit', startSec: t(140.20), endSec: TOTAL_VIDEO_DUR_SEC, label: 'Dark/Light Mode, App Install & Outro' }
    ]
  }
];
