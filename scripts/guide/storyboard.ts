/**
 * Customer Hub Live-Action Walkthrough V3 — Crisp 2 to 2.5 Minute Storyboard
 * 7 live-action chapters (21 tight beats):
 *  - Ch 01–04, 06–07: Synchronized Desktop + Mobile split view
 *  - Ch 05: SOLO Manager Orders Hub view ONLY (live customer-to-manager order confirmation)
 * Energetic, upbeat natural Nepali male narration + exact Nepali/English captions.
 * Zero real credentials, zero owner/manager personal IDs, zero customer PII.
 */

export interface GuideBeatSpec {
  id: string;
  /** Energetic, natural Nepali male spoken narration for this beat */
  narrationNe: string;
  /** Concise Nepali subtitle displayed in WebVTT */
  captionNe: string;
  /** Concise English subtitle displayed in WebVTT */
  captionEn: string;
}

export interface CustomerGuideSceneSpec {
  id: string;
  chapterId: string;
  chapterIndex: string;
  chapterTitle: string;
  chapterTitleNe: string;
  chapterSummary: string;
  label: string;
  syncNote: string;
  /** 'split' = Desktop + Mobile side-by-side; 'manager' = Solo Manager Orders Hub ONLY */
  layout: 'split' | 'manager';
  beats: GuideBeatSpec[];
}

export const GUIDE_SCENES: CustomerGuideSceneSpec[] = [
  {
    id: '01_homepage_login_register',
    chapterId: 'homepage-login-register',
    chapterIndex: '01',
    chapterTitle: 'Homepage, Sign In & Register',
    chapterTitleNe: 'होमपेज, लगइन र नयाँ खाता',
    chapterSummary:
      'Live homepage tour, quick Sign In with Mobile or Email & PIN, and step-by-step New Account registration with Nepal address and Back button.',
    label: 'Homepage, Sign In & Register',
    syncNote: 'Live Homepage, Sign In & Account Creation',
    layout: 'split',
    beats: [
      {
        id: '01_b1_homepage',
        narrationNe:
          'नमस्ते! ट्रेन्ड वेयर नेपालमा स्वागत छ। होमपेजमै ताजा सामान हेर्नुहोस् र माथि रहेको साइन इन बटन थिच्नुहोस्।',
        captionNe: 'होमपेजमै ताजा सामान हेर्नुहोस् र साइन इन बटन थिच्नुहोस्।',
        captionEn: 'Welcome! Browse fresh arrivals on the homepage and tap Sign In.'
      },
      {
        id: '01_b2_signin',
        narrationNe:
          'पहिले नै खाता छ भने मोबाइल नम्बर वा इमेल र चार अंकको पिन हालेर तुरुन्तै भित्र पस्नुहोस्।',
        captionNe: 'मोबाइल नम्बर वा इमेल र ४ अंकको पिन हालेर तुरुन्तै साइन इन गर्नुहोस्।',
        captionEn: 'Returning shoppers sign in instantly with Mobile or Email and a 4-digit PIN.'
      },
      {
        id: '01_b3_register',
        narrationNe:
          'नयाँ खाता बनाउन नाम, फोन, जिमेल, जिल्ला, पालिका, वडा र पिन भर्नुहोस्—र चाहिएमा ब्याक बटनबाट फर्कनुहोस्।',
        captionNe: 'नाम, फोन, जिमेल, नेपालको ठेगाना र पिन भरेर नयाँ खाता बनाउनुहोस्।',
        captionEn: 'Create an account with name, phone, Gmail, Nepal address & PIN—or tap Back anytime.'
      }
    ]
  },
  {
    id: '02_storefront_search_grid',
    chapterId: 'storefront-search-grid',
    chapterIndex: '02',
    chapterTitle: 'Storefront, Search, Filters & Grid',
    chapterTitleNe: 'स्टोरफ्रन्ट, खोज, फिल्टर र ग्रिड',
    chapterSummary:
      'Tour the top header icons, switch 1–4 column grids live, search by text, voice, or photo, and narrow products with Filters.',
    label: 'Storefront, Search & 1–4 Grid',
    syncNote: 'Header Bar, 1–4 Grid, Voice & Photo Search',
    layout: 'split',
    beats: [
      {
        id: '02_b1_header_grid',
        narrationNe:
          'भित्र पसेपछि माथि मेनु, म्यासेज बक्स, ब्याग र एकाउन्ट आइकन देखिन्छन्—एक ट्यापमै १ देखि ४ कोलम ग्रिड बदल्नुहोस्।',
        captionNe: 'मेनु, म्यासेज बक्स, ब्याग, एकाउन्ट र १–४ कोलम ग्रिड एक ट्यापमै चलाउनुहोस्।',
        captionEn: 'Access Menu, Message Box, Bag, Account, and switch 1–4 column grids in one tap.'
      },
      {
        id: '02_b2_search_voice',
        narrationNe:
          'खोज्नुपरे सर्च बक्समा नाम टाइप गर्नुहोस्, वा माइकबाट बोलेर र क्यामेराबाट फोटो खिचेर सामान भेट्नुहोस्।',
        captionNe: 'सर्च बक्समा टाइप गर्नुहोस्, वा भ्वाइस र फोटो सर्च प्रयोग गर्नुहोस्।',
        captionEn: 'Type in Search, or find items quickly with Voice Search and Photo Search.'
      },
      {
        id: '02_b3_categories_filters',
        narrationNe:
          'क्याटेगोरी स्वाइप गर्नुहोस् र फिल्टर बटन खोलेर मूल्य, साइज वा सेलबारे सजिलै छान्नुहोस्।',
        captionNe: 'क्याटेगोरी स्वाइप र फिल्टरबाट मूल्य, साइज वा सेल सामान छान्नुहोस्।',
        captionEn: 'Browse categories and open Filters to sort by price, size, gender, or live sales.'
      }
    ]
  },
  {
    id: '03_product_zoom_wishlist_back',
    chapterId: 'product-zoom-wishlist-back',
    chapterIndex: '03',
    chapterTitle: 'Full View, Zoom, Wishlist & Back',
    chapterTitleNe: 'फुल भ्यु, जुम, मनपर्ने र ब्याक बटन',
    chapterSummary:
      'Open Full-Screen Product Detail View, zoom fabric angles, check Size & Fit Guide and reviews, save to Wishlist, and return with the Back button.',
    label: 'Full View, Zoom, Wishlist & Back',
    syncNote: 'Full-Screen Gallery, Zoom, Heart & Back',
    layout: 'split',
    beats: [
      {
        id: '03_b1_fullview',
        narrationNe:
          'कुनै पनि लुगाको फुल-भ्यु आइकन थिचेर ठूलो स्क्रिनमा हरेक एंगल र मूल्य स्पष्ट हेर्नुहोस्।',
        captionNe: 'फुल-भ्यु आइकन थिचेर हरेक एंगल र मूल्य स्पष्ट हेर्नुहोस्।',
        captionEn: 'Tap Full-View on any product to inspect every photo angle and price up close.'
      },
      {
        id: '03_b2_zoom_size',
        narrationNe:
          'जुम इन गरेर कपडाको क्वालिटी जाँच्नुहोस्, तल साइज गाइड र ग्राहक रिभ्यु पढ्नुहोस्।',
        captionNe: 'जुम इन गरेर कपडा हेर्नुहोस् र साइज गाइड तथा रिभ्यु पढ्नुहोस्।',
        captionEn: 'Zoom in on fabric detail, then scroll for the Size & Fit Guide and customer reviews.'
      },
      {
        id: '03_b3_wishlist_back',
        narrationNe:
          'मन परे हार्ट आइकनमा ट्याप गरेर सेभ गर्नुहोस् र माथिको ब्याक बटन थिचेर सिधै स्टोरमा फर्कनुहोस्।',
        captionNe: 'हार्ट आइकनमा सेभ गर्नुहोस् र ब्याक बटनबाट सिधै स्टोरमा फर्कनुहोस्।',
        captionEn: 'Tap the Heart icon to save to Favourites, then use the Back button to return.'
      }
    ]
  },
  {
    id: '04_customer_places_order',
    chapterId: 'customer-places-order',
    chapterIndex: '04',
    chapterTitle: 'Customer Places Live Order',
    chapterTitleNe: 'ग्राहकले लाइभ अर्डर गर्ने तरिका',
    chapterSummary:
      'Pick size & stock-verified quantity, apply promo code WELCOME10, review saved Nepal address & COD total, and confirm Order #209 live.',
    label: 'Live Order: Promo Code & COD',
    syncNote: 'Size, Quantity, Promo WELCOME10 & COD Confirm',
    layout: 'split',
    beats: [
      {
        id: '04_b1_open_order',
        narrationNe:
          'अब लाइभ अर्डर गरौँ—अर्डर बटन थिच्नुहोस्, आफ्नो साइज छान्नुहोस् र स्टक अनुसार संख्या मिलाउनुहोस्।',
        captionNe: 'अर्डर थिच्नुहोस्, साइज छान्नुहोस् र स्टक अनुसार संख्या मिलाउनुहोस्।',
        captionEn: 'Let’s place a live order—tap Order, pick your size, and set stock-verified quantity.'
      },
      {
        id: '04_b2_promo_address',
        narrationNe:
          'प्रोमो कोडमा वेलकम टेन हालेर छुट पाउनुहोस् र सेभ गरिएको डेलिभरी ठेगाना अनि कुल रकम जाँच्नुहोस्।',
        captionNe: 'प्रोमो कोड WELCOME10 लगाउनुहोस् र ठेगाना तथा कुल रकम जाँच्नुहोस्।',
        captionEn: 'Apply promo code WELCOME10 for instant savings and verify your saved delivery address.'
      },
      {
        id: '04_b3_confirm_order',
        narrationNe:
          'कन्फर्म अर्डर थिच्नेबित्तिकै अर्डर नम्बर २०९ तयार हुन्छ र सिधै तपाईंको ब्यागमा जोडिन्छ।',
        captionNe: 'कन्फर्म अर्डर थिच्नासाथ अर्डर #209 तयार भई ब्यागमा जोडिन्छ।',
        captionEn: 'Tap Confirm Order for instant Cash on Delivery—Order #209 lands right in your Bag.'
      }
    ]
  },
  {
    id: '05_manager_confirms_order',
    chapterId: 'manager-confirms-order',
    chapterIndex: '05',
    chapterTitle: 'Manager Views & Confirms Order',
    chapterTitleNe: 'म्यानेजरले अर्डर हेर्ने र कन्फर्म गर्ने',
    chapterSummary:
      'Solo Manager Orders Hub view: incoming Order #209 arrives live, manager verifies item and address details, and clicks Accept to confirm.',
    label: 'Manager Orders Hub · Live Confirmation',
    syncNote: 'Solo Manager Screen — Order #209 Verified & Accepted',
    layout: 'manager',
    beats: [
      {
        id: '05_b1_manager_inbox',
        narrationNe:
          'अब म्यानेजरको स्क्रिनमा हेर्नुहोस्—ग्राहकले भर्खर गरेको अर्डर नम्बर २०९ तुरुन्तै अर्डर्स हबमा आइपुगेको छ।',
        captionNe: 'म्यानेजरको स्क्रिनमा भर्खरको अर्डर #209 तुरुन्तै देखिन्छ।',
        captionEn: 'Now on the Manager’s screen—the customer’s new Order #209 arrives instantly.'
      },
      {
        id: '05_b2_manager_inspect',
        narrationNe:
          'म्यानेजरले अर्डर खोलेर सामान, साइज र डेलिभरी ठेगाना ध्यानपूर्वक जाँच्नुहुन्छ।',
        captionNe: 'म्यानेजरले अर्डर खोलेर सामान, साइज र ठेगाना जाँच्नुहुन्छ।',
        captionEn: 'The manager opens the order card to verify the item, size, quantity, and address.'
      },
      {
        id: '05_b3_manager_accept',
        narrationNe:
          'एक्सेप्ट थिचेर कन्फर्म गर्नेबित्तिकै अर्डर स्वीकृत हुन्छ र ग्राहकलाई लाइभ सूचना जान्छ।',
        captionNe: 'एक्सेप्ट कन्फर्म गर्नासाथ अर्डर स्वीकृत भई ग्राहकलाई लाइभ अपडेट जान्छ।',
        captionEn: 'Clicking Accept confirms the order immediately and pushes a live update to the shopper.'
      }
    ]
  },
  {
    id: '06_bag_tracking_chat_ai',
    chapterId: 'bag-tracking-chat-ai',
    chapterIndex: '06',
    chapterTitle: 'Live Tracking, Message Box & AI',
    chapterTitleNe: 'लाइभ ट्र्याकिङ, म्यासेज बक्स र एआई',
    chapterSummary:
      'See Order #209 update live to Accepted in Customer Bag, rate delivered orders, chat directly in Message Box, and use or swipe-hide Ask AI.',
    label: 'Bag Tracking, Message Box & Ask AI',
    syncNote: 'Live Accepted Status, Direct Chat & Swipeable AI',
    layout: 'split',
    beats: [
      {
        id: '06_b1_bag_live_status',
        narrationNe:
          'ग्राहकको ब्याग खोल्दा अर्डर २०९ एक्सेप्टेड भइसकेको लाइभ देखिन्छ—अनि डेलिभर भएका सामानलाई स्टार रिभ्यु दिन सकिन्छ।',
        captionNe: 'ब्यागमा अर्डर #209 एक्सेप्टेड भएको लाइभ हेर्नुहोस् र रिभ्यु दिनुहोस्।',
        captionEn: 'Back in Customer Bag, Order #209 is live as Accepted—plus rate completed orders.'
      },
      {
        id: '06_b2_message_box',
        narrationNe:
          'माथिको निलो म्यासेज बक्स थिचेर म्यानेजर वा ओनरसँग सिधै लाइभ च्याट गर्नुहोस् र तुरुन्त जवाफ पाउनुहोस्।',
        captionNe: 'निलो म्यासेज बक्सबाट म्यानेजर वा ओनरसँग सिधै लाइभ च्याट गर्नुहोस्।',
        captionEn: 'Tap the blue Message Box to chat live with the Manager or Owner and get instant replies.'
      },
      {
        id: '06_b3_chatbot_swipe',
        narrationNe:
          'तलको आस्क एआईमा नेपाली वा अंग्रेजीमा सोधेर सामान खोज्नुहोस्, र नचाहिएमा दायाँ स्वाइप गरेर किनारामा लुकाउनुहोस्।',
        captionNe: 'आस्क एआईमा सामान सोध्नुहोस्—र दायाँ स्वाइप गरेर किनारामा लुकाउनुहोस्।',
        captionEn: 'Ask the bilingual AI Assistant for product picks, or swipe the bar right to tuck it away.'
      }
    ]
  },
  {
    id: '07_account_menu_theme',
    chapterId: 'account-menu-theme',
    chapterIndex: '07',
    chapterTitle: 'Account, Slide Menu & Theme',
    chapterTitleNe: 'एकाउन्ट, स्लाइड मेनु र थिम',
    chapterSummary:
      'Manage Account Overview, Edit address, and Security; explore Slide Menu Favourites, Policies, Report Problem, Back to menu, Dark Mode & Exit.',
    label: 'Account, Slide Menu & Theme',
    syncNote: 'Profile Tabs, Slide Menu, Policies & Dark Mode',
    layout: 'split',
    beats: [
      {
        id: '07_b1_account_section',
        narrationNe:
          'माथिको एकाउन्ट आइकनबाट आफ्नो प्रोफाइल हेर्नुहोस्, एडिटमा ठेगाना बदल्नुहोस् र सेक्युरिटीमा पिन सुरक्षित राख्नुहोस्।',
        captionNe: 'एकाउन्ट सेक्सनबाट प्रोफाइल, ठेगाना एडिट र सेक्युरिटी व्यवस्थापन गर्नुहोस्।',
        captionEn: 'Open Account to view Overview, edit your Nepal address, and manage PIN Security.'
      },
      {
        id: '07_b2_slide_menu',
        narrationNe:
          'तीन धर्के मेनुमा मनपर्ने सामान, पसलको ठेगाना, पोलिसी र रिपोर्ट अ प्रब्लम खुल्छ—ब्याक बटनबाट सजिलै फर्कनुहोस्।',
        captionNe: 'स्लाइड मेनुमा मनपर्ने सूची, पोलिसी र रिपोर्ट अ प्रब्लम हेर्नुहोस्।',
        captionEn: 'Open the Slide Menu for Favourites, Policies & Report a Problem, with quick Back navigation.'
      },
      {
        id: '07_b3_theme_exit',
        narrationNe:
          'अन्त्यमा डार्क वा लाइट मोड छान्नुहोस्, एप इन्स्टल वा एक्जिट गर्नुहोस्। ट्रेन्ड वेयर नेपालमा खुसी सपिङ!',
        captionNe: 'डार्क/लाइट मोड छान्नुहोस् र सुरक्षित सपिङको आनन्द लिनुहोस्!',
        captionEn: 'Switch Dark or Light mode, install the app, or Exit safely. Happy shopping!'
      }
    ]
  }
];
