import { SHOP } from '../shopConfig';

export type GuideCaptionCode = 'ne' | 'en';

export interface GuideCaptionTrack {
  code: GuideCaptionCode;
  label: string;
  shortLabel: string;
  srclang: string;
  src: string;
  default?: boolean;
}

export interface GuideVideoChapter {
  id: string;
  index: string;
  title: string;
  titleNe: string;
  startSec: number;
  summary: string;
}

export type GuideVideoVariant = 'customer' | 'owner';

export interface GuideVideoMeta {
  id: string;
  variant: GuideVideoVariant;
  title: string;
  titleNe: string;
  subtitle: string;
  videoUrl: string;
  posterUrl: string;
  downloadFilename: string;
  durationSeconds: number;
  updatedLabel: string;
  narrationLanguage: string;
  captions: GuideCaptionTrack[];
  chapters: GuideVideoChapter[];
}

/**
 * Decoupled Guide Video configuration.
 * Replace assets under /public/guide/ and update this manifest whenever
 * the storefront workflow changes—no Customer Hub or Owner Hub logic changes required.
 */
export const CUSTOMER_GUIDE_VIDEO: GuideVideoMeta = {
  id: 'customer-hub-walkthrough-v5',
  variant: 'customer',
  title: `How to Shop on ${SHOP.appName}`,
  titleNe: 'सपिङ गर्ने पूर्ण तरिका (गाइड भिडियो)',
  subtitle: 'Complete live Computer + Mobile customer guide in natural Nepali covering homepage, sign-in, search, full view zoom, checkout, tracking & AI assistant',
  videoUrl: '/guide/customer-guide.mp4?v=8',
  posterUrl: '/guide/customer-guide-poster.jpg?v=8',
  downloadFilename: 'trend-ware-nepal-customer-guide.mp4',
  durationSeconds: 266,
  updatedLabel: 'Live Store Guide',
  narrationLanguage: 'नेपाली अडियो',
  captions: [],
  chapters: [
    {
      id: 'welcome-homepage',
      index: '01',
      title: 'Welcome & Live Homepage',
      titleNe: 'स्वागत र लाइभ होमपेज',
      startSec: 0,
      summary: 'Explore the live homepage with festive store effects, swipe featured items horizontally, and browse the full catalog.'
    },
    {
      id: 'info-signin-register',
      index: '02',
      title: 'Store Info, Sign In & Register',
      titleNe: 'पसलको जानकारी, साइन इन र नयाँ खाता',
      startSec: 30.3,
      summary: 'View Kathmandu store details, 77-district Cash on Delivery & exchange policy, sign in with your PIN, or create a new account.'
    },
    {
      id: 'storefront-search-filters',
      index: '03',
      title: 'Toolbar, Search, Categories & Filters',
      titleNe: 'टुलबार, सर्च, क्याटेगोरी र फिल्टर',
      startSec: 69.7,
      summary: 'Use header shortcuts, switch 1–4 column grids, Pull-to-Refresh, search by text or voice, and filter by category, sale, price or size.'
    },
    {
      id: 'fullview-zoom-related',
      index: '04',
      title: 'Full View, Zoom, Size Guide & Related',
      titleNe: 'फुल भ्यु, जुम, साइज गाइड र रिलेटेड',
      startSec: 109,
      summary: 'Press-and-hold any product for Full View, zoom fabric up close, check Size & Fit Guide and reviews, save to Favourites, and tap Related products.'
    },
    {
      id: 'checkout-confirm-order',
      index: '05',
      title: 'Checkout, Promo Code & Confirm Order',
      titleNe: 'अर्डर, प्रोमो कोड र कन्फर्म अर्डर',
      startSec: 159,
      summary: 'Pick your size and stock-verified quantity, apply promo code WELCOME10, verify address & optional GPS pin, and confirm Cash on Delivery.'
    },
    {
      id: 'tracking-chat-ai',
      index: '06',
      title: 'Orders Bag, Message Box & Ask AI',
      titleNe: 'अर्डर्स ब्याग, म्यासेज बक्स र आस्क एआई',
      startSec: 202.9,
      summary: 'Track live parcel progress in Orders Bag, cancel pending orders or leave star reviews, message Manager/Owner, and use or swipe-hide Ask AI.'
    },
    {
      id: 'profile-menu-outro',
      index: '07',
      title: 'Profile, Slide Menu & Dark Mode',
      titleNe: 'प्रोफाइल, स्लाइड मेनु र डार्क मोड',
      startSec: 242.9,
      summary: 'Update your profile photo, saved address & PIN security, and access Favourites, Store Policies, Report a Problem & Dark/Light mode.'
    }
  ]
};

export const OWNER_GUIDE_VIDEO: GuideVideoMeta = {
  id: 'owner-hub-walkthrough-v1',
  variant: 'owner',
  title: `${SHOP.appName} Owner Hub Guide`,
  titleNe: 'ओनर हब पूर्ण गाइड भिडियो',
  subtitle: 'Live split-screen Owner Hub walkthrough: Computer controls on left, live Mobile storefront on right',
  videoUrl: '/guide/owner-guide.mp4?v=2',
  posterUrl: '/guide/owner-guide-poster.jpg?v=2',
  downloadFilename: 'trend-ware-nepal-owner-guide.mp4',
  durationSeconds: 215,
  updatedLabel: 'Live Computer + Mobile',
  narrationLanguage: 'नेपाली अडियो',
  captions: [
    {
      code: 'ne',
      label: 'नेपाली',
      shortLabel: 'नेपाली',
      srclang: 'ne',
      src: '/guide/owner-captions-ne.vtt',
      default: true
    },
    {
      code: 'en',
      label: 'English',
      shortLabel: 'EN',
      srclang: 'en',
      src: '/guide/owner-captions-en.vtt'
    }
  ],
  chapters: [
    {
      "id": "owner-login",
      "index": "01",
      "title": "Owner Sign-In & Security",
      "titleNe": "ओनर साइन इन र सुरक्षा",
      "startSec": 0,
      "summary": "Sign in with your Owner ID & password to enter Owner Hub, protected by device approval and backup codes."
    },
    {
      "id": "dashboard-metrics",
      "index": "02",
      "title": "Dashboard, Live Metrics & Trends",
      "titleNe": "ड्यासबोर्ड, लाइभ तथ्याङ्क र ट्रेन्ड",
      "startSec": 27.3,
      "summary": "Monitor Total Sales, Insights, Products, Categories, Live 24h Customers, Operations Center, and Nepal Trends."
    },
    {
      "id": "upload-products",
      "index": "03",
      "title": "Uploading Products (Single, Group & Combo)",
      "titleNe": "प्रोडक्ट अपलोड (सिंगल, ग्रुप र कम्बो)",
      "startSec": 57.3,
      "summary": "Upload single items, multi-photo groups, or curated outfit combos with Smart Size Charts and instant live publishing."
    },
    {
      "id": "catalog-edits",
      "index": "04",
      "title": "Catalog Management & Live Edits",
      "titleNe": "क्याटलग व्यवस्थापन र लाइभ एडिट",
      "startSec": 83.4,
      "summary": "Filter catalog items, edit prices, toggle Out of Stock, inspect Product Codes & QR codes with instant customer sync."
    },
    {
      "id": "categories-sale-decor",
      "index": "05",
      "title": "Categories & Festival Sale Decor",
      "titleNe": "क्याटेगोरी र फेस्टिभल सेल डेकोर",
      "startSec": 108,
      "summary": "Manage categories and subcategories, and launch timed Category Sales with festive header banners and live discounts."
    },
    {
      "id": "promos-theme-backup",
      "index": "06",
      "title": "Promo Codes, Background & Colour/Backup",
      "titleNe": "प्रोमो कोड, ब्याकग्राउन्ड र कस्टमाइजर",
      "startSec": 136.8,
      "summary": "Create percentage, fixed Rs., or free-delivery coupons, style the storefront theme, and manage store backups."
    },
    {
      "id": "orders-blacklist-profile",
      "index": "07",
      "title": "Orders, Blacklist & Owner Profile",
      "titleNe": "अर्डर, ब्ल्याकलिस्ट र ओनर प्रोफाइल",
      "startSec": 162.6,
      "summary": "Track all customer orders, search or block abusive accounts in Blacklist & Users, and manage Owner Profile & Backup Codes."
    },
    {
      "id": "seo-android-display",
      "index": "08",
      "title": "Google SEO, Android & Display Controls",
      "titleNe": "गुगल एसइओ, एन्ड्रोइड र डिस्प्ले कन्ट्रोल",
      "startSec": 188.5,
      "summary": "Run Google SEO audits, check Android Integration, customize animations, toggle the AI Chatbot live, and download this guide anytime."
    }
  ]
};

const PLACEHOLDER_URL_RE = /(?:example\.com|placeholder|dummy|sample|TODO|REPLACE_ME|^#$|^about:blank$)/i;

function isValidStoreGuideAsset(url: string | undefined, expectedExt: RegExp): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || PLACEHOLDER_URL_RE.test(trimmed)) return false;
  const pathOnly = trimmed.split(/[?#]/)[0];
  return trimmed.startsWith('/guide/') && expectedExt.test(pathOnly);
}

/**
 * Guarantees GuideVideoModal always uses the latest working store guide video
 * and poster asset, automatically replacing any missing or outdated placeholder links.
 */
export function resolveGuideVideoSource(guide: GuideVideoMeta): {
  videoUrl: string;
  posterUrl: string;
} {
  const canonical = guide.variant === 'owner' ? OWNER_GUIDE_VIDEO : CUSTOMER_GUIDE_VIDEO;
  return {
    videoUrl: isValidStoreGuideAsset(guide.videoUrl, /\.mp4$/i)
      ? guide.videoUrl.trim()
      : canonical.videoUrl,
    posterUrl: isValidStoreGuideAsset(guide.posterUrl, /\.(?:jpe?g|png|webp)$/i)
      ? guide.posterUrl.trim()
      : canonical.posterUrl
  };
}

