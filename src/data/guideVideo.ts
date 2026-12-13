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
  id: 'customer-hub-walkthrough-v1',
  variant: 'customer',
  title: `How to Shop on ${SHOP.appName}`,
  titleNe: 'ट्रेन्ड वेयर नेपालमा सपिङ गर्ने तरिका',
  subtitle: 'Complete step-by-step walkthrough of the live store in natural Nepali',
  videoUrl: '/guide/customer-guide.mp4',
  posterUrl: '/guide/customer-guide-poster.jpg',
  downloadFilename: 'trend-ware-nepal-customer-guide.mp4',
  durationSeconds: 261,
  updatedLabel: 'Live Store Guide',
  narrationLanguage: 'नेपाली अडियो',
  captions: [
    {
      code: 'ne',
      label: 'नेपाली',
      shortLabel: 'नेपाली',
      srclang: 'ne',
      src: '/guide/captions-ne.vtt',
      default: true
    },
    {
      code: 'en',
      label: 'English',
      shortLabel: 'EN',
      srclang: 'en',
      src: '/guide/captions-en.vtt'
    }
  ],
  chapters: [
    {
      "id": "welcome-signin",
      "index": "01",
      "title": "Welcome & Sign In",
      "titleNe": "स्वागत र साइन इन",
      "startSec": 0,
      "summary": "Open Customer Shop, sign in with phone & PIN, or register once with your Nepal address."
    },
    {
      "id": "browse-search",
      "index": "02",
      "title": "Homepage, Search & Categories",
      "titleNe": "होमपेज, खोज र क्याटेगोरी",
      "startSec": 37.5,
      "summary": "Explore the header, Voice & Photo Search, 7 categories, subcategories, and Filters."
    },
    {
      "id": "product-details",
      "index": "03",
      "title": "Products, Photos & Sizes",
      "titleNe": "प्रोडक्ट विवरण र साइज",
      "startSec": 79.6,
      "summary": "Swipe product galleries, zoom images, check combos, Size Guide, and save Favourites."
    },
    {
      "id": "place-order",
      "index": "04",
      "title": "Placing an Order",
      "titleNe": "अर्डर गर्ने तरिका",
      "startSec": 113.8,
      "summary": "Tap Order, pick size & quantity, add optional promo or GPS pin, and confirm COD order."
    },
    {
      "id": "manager-flow",
      "index": "05",
      "title": "Manager Processing & Status",
      "titleNe": "म्यानेजर प्रोसेसिङ र स्ट्याटस",
      "startSec": 154,
      "summary": "See how the Manager accepts Pending orders and updates Packing, Dispatch & Completed."
    },
    {
      "id": "my-orders",
      "index": "06",
      "title": "My Orders, Tracking & Reviews",
      "titleNe": "मेरा अर्डर र ट्र्याकिङ",
      "startSec": 174.6,
      "summary": "Track live delivery progress, cancel pending orders, share location, and rate items."
    },
    {
      "id": "hub-tools",
      "index": "07",
      "title": "AI Assistant & Customer Menu",
      "titleNe": "एआई सहायक र ग्राहक मेनु",
      "startSec": 210.1,
      "summary": "Use the AI Shopping Assistant, Profile & Address, Policies, Dark Mode, and Install App."
    }
  ]
};

export const OWNER_GUIDE_VIDEO: GuideVideoMeta = {
  id: 'owner-hub-walkthrough-v1',
  variant: 'owner',
  title: `${SHOP.appName} Owner Hub Guide`,
  titleNe: 'ओनर हब पूर्ण गाइड भिडियो',
  subtitle: 'Live split-screen Owner Hub walkthrough: Computer controls on left, live Mobile storefront on right',
  videoUrl: '/guide/owner-guide.mp4',
  posterUrl: '/guide/owner-guide-poster.jpg',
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
