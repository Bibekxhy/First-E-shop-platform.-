/**
 * Customer Guide V5 — Exact Voice-Locked Timeline & Asset Manifest
 * Synchronized to uploaded ElevenLabs Nepali+English narration (264.20s, 38 exact acoustic boundaries).
 * Zero CC captions (user requested clean motion-graphics video without subtitle bars).
 */
import path from 'node:path';

export const TMP_ROOT = '/tmp/guide_v5_tmp';
export const ASSETS_DIR = path.join(TMP_ROOT, 'assets');
export const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
export const RENDER_DIR = path.join(TMP_ROOT, 'render');
export const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
export const SFX_DIR = path.join(TMP_ROOT, 'sfx');

export const OUT_DIR = path.resolve(process.cwd(), 'public/guide');
export const AISTUDIO_DIR = path.resolve(process.cwd(), 'public/assets/aistudio');

export const UPLOADED = {
  voiceMp3: path.join(
    AISTUDIO_DIR,
    'ElevenLabs_2026-12-18T08_07_17_Kaanchi_-_Calm_Social_Media_Explainer_pvc_s50_sim75_v4_406309ba.mp3'
  ),
  orderChimeWav: path.join(AISTUDIO_DIR, 'mixkit-positive-notification-951_651080b1.wav'),
  studioBg: path.join(AISTUDIO_DIR, '512158242_1797581934842311_b6a24b88.jpg'),
  hostAvatar: path.join(AISTUDIO_DIR, '608514190_1797578415983260_080322a7.png'),
  pointerHand: path.join(AISTUDIO_DIR, '317211229_1797578418344337_f4581a85.png'),
  swipeHand: path.join(AISTUDIO_DIR, '828573864_1797581932105436_738b5445.png'),
  codShield: path.join(AISTUDIO_DIR, '357071606_1797578423915693_34a7406d.png'),
  dhakaFrame: path.join(AISTUDIO_DIR, '859563153_1797578421201774_58544537.png'),
  parcelBox: path.join(AISTUDIO_DIR, '344195183_1797581934034741_b769b16c.png')
} as const;

export const VIDEO_W = 1920;
export const VIDEO_H = 1080;
export const VIDEO_FPS = 60;
export const LEAD_IN_SEC = 0.25;
export const OUTRO_HOLD_SEC = 1.4;
export const AUDIO_DUR_SEC = 264.202;
export const TOTAL_VIDEO_DUR_SEC = Number((LEAD_IN_SEC + AUDIO_DUR_SEC + OUTRO_HOLD_SEC).toFixed(3)); // 265.852s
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
  layout: 'split' | 'mobile_spotlight';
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
    id: '01_welcome_homepage',
    chapterId: 'welcome-homepage',
    chapterIndex: '01',
    title: 'Welcome & Live Homepage',
    titleNe: 'स्वागत र लाइभ होमपेज',
    summary: 'Host welcome, festive hanging banners, live seasonal atmosphere, horizontal featured swipe, and full catalog preview.',
    stageIndex: 0,
    layout: 'split',
    startSec: 0,
    endSec: t(30.06), // 30.31s
    beats: [
      { id: 's1_b1_host_intro', startSec: 0, endSec: t(4.56), label: 'Host Welcome' },
      { id: 's1_b2_overview', startSec: t(4.56), endSec: t(15.72), label: 'Live Homepage & Effects' },
      { id: 's1_b3_swipe_scroll', startSec: t(15.72), endSec: t(30.06), label: 'Featured Swipe & Catalog' }
    ]
  },
  {
    id: '02_info_signin_register',
    chapterId: 'info-signin-register',
    chapterIndex: '02',
    title: 'Store Info, Sign In & Register',
    titleNe: 'पसलको जानकारी, साइन इन र नयाँ खाता',
    summary: 'Explore Kathmandu store info, 77-district COD delivery, size exchange policy, Sign In with PIN, and Create Account.',
    stageIndex: 0,
    layout: 'mobile_spotlight',
    startSec: t(30.06), // 30.31s
    endSec: t(69.44),   // 69.69s
    spotlightCards: [
      {
        tag: 'STEP 1 · STORE INFO',
        title: 'Kathmandu Shop & 77-District COD',
        subtitle: 'Tap Info anytime for location, delivery, exchange policy & this guide',
        showFromRelSec: 1.0
      },
      {
        tag: 'STEP 2 · QUICK SIGN IN',
        title: 'Mobile / Email + 4-Digit PIN',
        subtitle: 'Returning customers sign in instantly without OTP delays',
        showFromRelSec: 15.8
      },
      {
        tag: 'STEP 3 · NEW ACCOUNT',
        title: 'Save Nepal Address Once',
        subtitle: 'District, Municipality, Ward & Tole saved for 1-tap future orders',
        showFromRelSec: 26.4
      }
    ],
    beats: [
      { id: 's2_b1_open_info', startSec: t(30.06), endSec: t(35.97), label: 'Info Button' },
      { id: 's2_b2_info_tour', startSec: t(35.97), endSec: t(45.64), label: 'Address & 77-District COD' },
      { id: 's2_b3_open_signin', startSec: t(45.64), endSec: t(49.57), label: 'Tap Sign In' },
      { id: 's2_b4_pin_login', startSec: t(49.57), endSec: t(56.24), label: 'Mobile & 4-Digit PIN' },
      { id: 's2_b5_create_acct', startSec: t(56.24), endSec: t(69.44), label: 'Create Account & Address' }
    ]
  },
  {
    id: '03_storefront_search_filters',
    chapterId: 'storefront-search-filters',
    chapterIndex: '03',
    title: 'Toolbar, Search, Categories & Filters',
    titleNe: 'टुलबार, सर्च, क्याटेगोरी र फिल्टर',
    summary: 'Header shortcuts, 1–4 column grid switcher, mobile Pull-to-Refresh, text/voice/photo search, categories, live sales & filters.',
    stageIndex: 1,
    layout: 'split',
    startSec: t(69.44), // 69.69s
    endSec: t(108.70),  // 108.95s
    beats: [
      { id: 's3_b1_toolbar_grid_ptr', startSec: t(69.44), endSec: t(84.96), label: 'Toolbar, 1–4 Grid & Pull-to-Refresh' },
      { id: 's3_b2_search_voice_photo', startSec: t(84.96), endSec: t(96.55), label: 'Text, Voice & Photo Search' },
      { id: 's3_b3_cats_sale_filters', startSec: t(96.55), endSec: t(108.70), label: 'Categories, Sale & Filters' }
    ]
  },
  {
    id: '04_fullview_zoom_related',
    chapterId: 'fullview-zoom-related',
    chapterIndex: '04',
    title: 'Full View, Zoom, Size Guide & Related',
    titleNe: 'फुल भ्यु, जुम, साइज गाइड र रिलेटेड',
    summary: 'Single, group & combo cards, press-and-hold Full View, fabric zoom, Size & Fit Guide, Favourites heart, and Related auto-scroll.',
    stageIndex: 2,
    layout: 'split',
    startSec: t(108.70), // 108.95s
    endSec: t(158.78),   // 159.03s
    beats: [
      { id: 's4_b1_catalog_types', startSec: t(108.70), endSec: t(115.20), label: 'Single, Group & Combo Cards' },
      { id: 's4_b2_hold_open', startSec: t(115.20), endSec: t(122.17), label: 'Tap or Hold for Full View' },
      { id: 's4_b3_angles', startSec: t(122.17), endSec: t(125.31), label: 'Multi-Angle Photos' },
      { id: 's4_b4_zoom', startSec: t(125.31), endSec: t(129.87), label: 'Zoom In Fabric & Stitching' },
      { id: 's4_b5_stock_code', startSec: t(129.87), endSec: t(132.47), label: 'Live Stock & Product Code' },
      { id: 's4_b6_size_reviews', startSec: t(132.47), endSec: t(139.81), label: 'Size & Fit Guide + Reviews' },
      { id: 's4_b7_fav_share', startSec: t(139.81), endSec: t(146.19), label: 'Favourites Heart & Share' },
      { id: 's4_b8_scroll_related', startSec: t(146.19), endSec: t(150.25), label: 'Related Products Row' },
      { id: 's4_b9_click_related', startSec: t(150.25), endSec: t(155.22), label: 'Tap Related → Auto-Scroll Top' },
      { id: 's4_b10_back', startSec: t(155.22), endSec: t(158.78), label: 'Back to Storefront' }
    ]
  },
  {
    id: '05_checkout_confirm_order',
    chapterId: 'checkout-confirm-order',
    chapterIndex: '05',
    title: 'Checkout, Promo Code & Confirm Order',
    titleNe: 'अर्डर, प्रोमो कोड र कन्फर्म अर्डर',
    summary: 'Select size & stock-verified quantity, apply WELCOME10 promo, verify saved address & GPS pin, and confirm Cash on Delivery.',
    stageIndex: 3,
    layout: 'mobile_spotlight',
    startSec: t(158.78), // 159.03s
    endSec: t(202.62),   // 202.87s
    spotlightCards: [
      {
        tag: 'STEP 1 · SIZE & STOCK',
        title: 'Live Stock-Verified Quantity',
        subtitle: 'Pick your exact size and quantity synced with live inventory',
        showFromRelSec: 2.0
      },
      {
        tag: 'STEP 2 · INSTANT SAVINGS',
        title: 'Promo Code WELCOME10 + Sales',
        subtitle: 'Coupons and active store/category discounts apply automatically',
        showFromRelSec: 10.2
      },
      {
        tag: 'STEP 3 · ZERO ADVANCE PAY',
        title: 'Cash on Delivery + Order Token',
        subtitle: 'Verify address & optional GPS pin — pay cash only on arrival',
        showFromRelSec: 23.0
      }
    ],
    beats: [
      { id: 's5_b1_open_order', startSec: t(158.78), endSec: t(164.20), label: 'Tap Order Button' },
      { id: 's5_b2_size_qty', startSec: t(164.20), endSec: t(168.51), label: 'Select Size & Quantity' },
      { id: 's5_b3_promo_apply', startSec: t(168.51), endSec: t(180.42), label: 'Apply Promo WELCOME10' },
      { id: 's5_b4_addr_pin', startSec: t(180.42), endSec: t(190.28), label: 'Saved Address & Location Pin' },
      { id: 's5_b5_confirm_cod', startSec: t(190.28), endSec: t(202.62), label: 'COD Total & Confirm Order' }
    ]
  },
  {
    id: '06_tracking_chat_ai',
    chapterId: 'tracking-chat-ai',
    chapterIndex: '06',
    title: 'Orders Bag, Message Box & Ask AI',
    titleNe: 'अर्डर्स ब्याग, म्यासेज बक्स र आस्क एआई',
    summary: 'Track live parcel stages in Orders Bag, cancel or rate orders, chat directly with Manager/Owner, and use or swipe-hide Ask AI.',
    stageIndex: 4,
    layout: 'split',
    startSec: t(202.62), // 202.87s
    endSec: t(242.64),   // 242.89s
    beats: [
      { id: 's6_b1_orders_bag', startSec: t(202.62), endSec: t(213.49), label: 'Live Parcel Status Steps' },
      { id: 's6_b2_cancel_rate', startSec: t(213.49), endSec: t(222.80), label: 'Cancel, Rider Pin & Star Review' },
      { id: 's6_b3_message_box', startSec: t(222.80), endSec: t(230.15), label: 'Direct Manager & Owner Chat' },
      { id: 's6_b4_ask_ai', startSec: t(230.15), endSec: t(236.85), label: 'Bilingual Ask AI Assistant' },
      { id: 's6_b5_swipe_hide_ai', startSec: t(236.85), endSec: t(242.64), label: 'Swipe Ask AI Sideways to Hide' }
    ]
  },
  {
    id: '07_profile_menu_outro',
    chapterId: 'profile-menu-outro',
    chapterIndex: '07',
    title: 'Profile, Slide Menu & Happy Shopping',
    titleNe: 'प्रोफाइल, स्लाइड मेनु र डार्क मोड',
    summary: 'Crop profile photo, edit address & PIN security, explore Slide Menu Favourites, Policies, Report a Problem, Dark/Light Mode & App Install.',
    stageIndex: 4,
    layout: 'split',
    startSec: t(242.64),        // 242.89s
    endSec: TOTAL_VIDEO_DUR_SEC, // 265.852s
    beats: [
      { id: 's7_b1_profile', startSec: t(242.64), endSec: t(251.27), label: 'Profile Photo, Address & PIN' },
      { id: 's7_b2_slide_menu', startSec: t(251.27), endSec: t(261.93), label: 'Slide Menu, Dark Mode & Install' },
      { id: 's7_b3_outro', startSec: t(261.93), endSec: TOTAL_VIDEO_DUR_SEC, label: 'Happy Shopping Outro' }
    ]
  }
];
