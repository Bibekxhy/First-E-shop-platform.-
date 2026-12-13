export type SceneLayout =
  | 'split-desktop-mobile'
  | 'dual-mobile'
  | 'mobile-focus'
  | 'desktop-focus';

export interface GuideSceneSpec {
  id: string;
  chapterId: string;
  chapterIndex: string;
  chapterTitle: string;
  chapterTitleNe: string;
  chapterSummary: string;
  label: string;
  labelNe: string;
  layout: SceneLayout;
  /** Primary screenshot key (for desktop-focus / split desktop / mobile-focus / dual left) */
  primaryShot: string;
  /** Secondary screenshot key (for split mobile / dual right) */
  secondaryShot?: string;
  /** Optional bounding-box key recorded during live Chromium capture for cursor highlight */
  pointerKey?: string;
  /** Fallback normalized pointer inside the target frame [0..1, 0..1] */
  pointerFallback?: { target: 'primary' | 'secondary'; x: number; y: number };
  /** Short callout chip near pointer or bottom-left (kept minimal so UI stays the focus) */
  callout?: string;
  /** Natural spoken Nepali narration strictly matching what is visible on screen */
  narrationNe: string;
  /** Synchronized Nepali Devanagari captions (short readable chunks) */
  captionsNe: string[];
  /** Synchronized English captions (short readable chunks) */
  captionsEn: string[];
}

export const GUIDE_SCENES: GuideSceneSpec[] = [
  // ===== CHAPTER 1: WELCOME & SIGN IN =====
  {
    id: '01a_welcome',
    chapterId: 'welcome-signin',
    chapterIndex: '01',
    chapterTitle: 'Welcome & Sign In',
    chapterTitleNe: 'स्वागत र साइन इन',
    chapterSummary: 'Open Customer Shop, sign in with phone & PIN, or register once with your Nepal address.',
    label: 'Welcome Screen · Trend Ware Nepal',
    labelNe: 'स्वागत स्क्रिन · ट्रेन्ड वेयर नेपाल',
    layout: 'split-desktop-mobile',
    primaryShot: 'welcome_desktop',
    secondaryShot: 'welcome_mobile',
    pointerKey: 'welcome_mobile:customer_shop_btn',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.72 },
    narrationNe:
      'नमस्ते! ट्रेन्ड वेयर नेपालमा तपाईंलाई स्वागत छ। यो छोटो गाइड भिडियोमा हामी मोबाइल र कम्प्युटर दुवैबाट सजिलै सामान खोज्ने, अर्डर गर्ने र डेलिभरी ट्र्याक गर्ने तरिका सिक्नेछौं। सुरु गर्न स्क्रिनमा देखिएको इन्टर बटनमा थिच्नुहोस्।',
    captionsNe: [
      'नमस्ते! ट्रेन्ड वेयर नेपालमा तपाईंलाई स्वागत छ।',
      'यो गाइडमा हामी मोबाइल र कम्प्युटर दुवैबाट सपिङ गर्ने तरिका सिक्नेछौं।',
      'सुरु गर्न स्क्रिनमा देखिएको ENTER बटनमा थिच्नुहोस्।'
    ],
    captionsEn: [
      'Namaste! Welcome to Trend Ware Nepal.',
      'In this guide, we will walk through shopping on both mobile and desktop.',
      'To begin, tap the ENTER button on the welcome screen.'
    ]
  },
  {
    id: '01b_auth',
    chapterId: 'welcome-signin',
    chapterIndex: '01',
    chapterTitle: 'Welcome & Sign In',
    chapterTitleNe: 'स्वागत र साइन इन',
    chapterSummary: 'Open Customer Shop, sign in with phone & PIN, or register once with your Nepal address.',
    label: 'Sign In or Create Account',
    labelNe: 'साइन इन वा नयाँ अकाउन्ट',
    layout: 'dual-mobile',
    primaryShot: 'auth_login_mobile',
    secondaryShot: 'auth_register_mobile',
    pointerFallback: { target: 'primary', x: 0.5, y: 0.54 },
    narrationNe:
      'पहिले नै अकाउन्ट छ भने आफ्नो १० अंकको मोबाइल नम्बर र ४ अंकको पिन हालेर सिधै लग इन गर्नुहोस्। नयाँ ग्राहक हुनुहुन्छ भने क्रिएट अकाउन्टमा गएर नाम, फोन, इमेल र नेपालको डेलिभरी ठेगाना एकपटक सेभ गर्नुहोस्। पछि अर्डर गर्दा फेरि ठेगाना भरिरहनु पर्दैन।',
    captionsNe: [
      'अकाउन्ट छ भने १० अंकको मोबाइल नम्बर र पिन हालेर लग इन गर्नुहोस्।',
      'नयाँ ग्राहकले Create Account मा नाम, फोन, इमेल र ठेगाना सेभ गर्नुहोस्।',
      'ठेगाना एकपटक सेभ गरेपछि पछि अर्डर गर्न धेरै सजिलो हुन्छ।'
    ],
    captionsEn: [
      'If you already have an account, log in with your 10-digit phone number and PIN.',
      'New shoppers can open Create Account and save their name, phone, email, and address.',
      'Once saved, you never have to re-type your delivery address when ordering.'
    ]
  },

  // ===== CHAPTER 2: HOMEPAGE, SEARCH & CATEGORIES =====
  {
    id: '02a_home',
    chapterId: 'browse-search',
    chapterIndex: '02',
    chapterTitle: 'Homepage, Search & Categories',
    chapterTitleNe: 'होमपेज, खोज र क्याटेगोरी',
    chapterSummary: 'Explore the header, Voice & Photo Search, 7 categories, subcategories, and Filters.',
    label: 'Customer Hub Homepage',
    labelNe: 'ग्राहक होमपेज र मुख्य बार',
    layout: 'split-desktop-mobile',
    primaryShot: 'home_desktop',
    secondaryShot: 'home_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.1 },
    narrationNe:
      'लग इन भएपछि हाम्रो कस्टमर हब खुल्छ। माथि बायाँपट्टि मेनु बटन छ, बीचमा पसलको बोर्ड देखिन्छ र दायाँपट्टि अर्डर्स ब्याग, प्रोफाइल, नोटिफिकेसन घण्टी र ग्रिड लेआउट बदल्ने बटनहरू छन्। तल हाम्रा सबै ताजा कलेक्सनहरू सजिलै देखिन्छन्।',
    captionsNe: [
      'लग इन भएपछि मुख्य कस्टमर हब खुल्छ।',
      'माथि बायाँ मेनु, दायाँपट्टि अर्डर्स ब्याग, प्रोफाइल र नोटिफिकेसन छन्।',
      'तल हाम्रा सबै कपडा र फेसन कलेक्सनहरू देखिन्छन्।'
    ],
    captionsEn: [
      'Once signed in, you land on the main Customer Hub storefront.',
      'Use the top bar for the menu, Orders Bag, profile, alerts, and grid layout.',
      'Below, browse the live fashion collection across mobile and desktop.'
    ]
  },
  {
    id: '02b_search_categories',
    chapterId: 'browse-search',
    chapterIndex: '02',
    chapterTitle: 'Homepage, Search & Categories',
    chapterTitleNe: 'होमपेज, खोज र क्याटेगोरी',
    chapterSummary: 'Explore the header, Voice & Photo Search, 7 categories, subcategories, and Filters.',
    label: 'Search, 7 Categories & Filters',
    labelNe: 'खोज, ७ क्याटेगोरी र फिल्टर',
    layout: 'split-desktop-mobile',
    primaryShot: 'filters_desktop',
    secondaryShot: 'search_cat_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.2 },
    narrationNe:
      'चाहिएको सामान छिटो भेट्न सर्च बारमा नाम लेख्न सक्नुहुन्छ, वा भ्वाइस सर्च र फोटो सर्च पनि प्रयोग गर्न सक्नुहुन्छ। तल ७ वटा मुख्य क्याटेगोरीहरू जस्तै मेन, वुमन, फुटवेयर, कम्बो र एक्सेसरिज स्वाइप गरेर छान्नुहोस्। अझ छिटो छान्न फिल्टर बटनबाट मूल्य वा साइज मिलाउन सकिन्छ।',
    captionsNe: [
      'सर्च बारमा टाइप गरेर, वा भ्वाइस र फोटो सर्चबाट सामान खोज्नुहोस्।',
      'मेन, वुमन, फुटवेयर, कम्बो र एक्सेसरिज क्याटेगोरी स्वाइप गरी छान्नुहोस्।',
      'फिल्टर प्रयोग गरेर मूल्य, साइज वा क्रम सजिलै मिलाउन सकिन्छ।'
    ],
    captionsEn: [
      'Find items fast by typing, or use Voice Search and Visual Photo Search.',
      'Swipe through the 7 categories including Men, Women, Footwear, Combo & Accessories.',
      'Open Filters to narrow down by size, gender, price, or sort order.'
    ]
  },

  // ===== CHAPTER 3: PRODUCTS, PHOTOS & SIZES =====
  {
    id: '03a_product_zoom',
    chapterId: 'product-details',
    chapterIndex: '03',
    chapterTitle: 'Products, Photos & Sizes',
    chapterTitleNe: 'प्रोडक्ट विवरण र साइज',
    chapterSummary: 'Swipe product galleries, zoom images, check combos, Size Guide, and save Favourites.',
    label: 'Photos, Fullscreen Zoom & Favourites',
    labelNe: 'फोटो जुम र मनपर्ने सूची',
    layout: 'dual-mobile',
    primaryShot: 'product_card_mobile',
    secondaryShot: 'product_zoom_mobile',
    pointerFallback: { target: 'primary', x: 0.5, y: 0.42 },
    narrationNe:
      'प्रत्येक प्रोडक्ट कार्डमा मूल्य, नाम र सफा तस्बिर देखिन्छ। धेरै फोटो भएका सामानमा बायाँ-दायाँ स्वाइप गर्न सकिन्छ, र फोटोमा थिचेर फुल स्क्रिनमा जुम गरेर कपडाको डिजाइन नजिकबाट हेर्न सकिन्छ। मन परेको सामान सेभ गर्न मुटुको आइकनमा थिच्नुहोस्।',
    captionsNe: [
      'प्रत्येक प्रोडक्ट कार्डमा सफा फोटो र स्पष्ट मूल्य देखिन्छ।',
      'धेरै फोटो स्वाइप गर्नुहोस् वा फोटो थिचेर फुल स्क्रिन जुम गर्नुहोस्।',
      'मन परेको सामान पछि हेर्न मुटु (Favourite) आइकनमा थिच्नुहोस्।'
    ],
    captionsEn: [
      'Each product card clearly shows photos, title, and live pricing.',
      'Swipe multiple photos or tap any photo to inspect details in fullscreen zoom.',
      'Tap the heart icon anytime to save items to your Favourites list.'
    ]
  },
  {
    id: '03b_combo_sizes',
    chapterId: 'product-details',
    chapterIndex: '03',
    chapterTitle: 'Products, Photos & Sizes',
    chapterTitleNe: 'प्रोडक्ट विवरण र साइज',
    chapterSummary: 'Swipe product galleries, zoom images, check combos, Size Guide, and save Favourites.',
    label: 'Combo Sets & Size Guide',
    labelNe: 'कम्बो सेट र साइज गाइड',
    layout: 'split-desktop-mobile',
    primaryShot: 'combo_desktop',
    secondaryShot: 'size_guide_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.5 },
    narrationNe:
      'कम्बो र बन्डल सेक्सनमा पूरा सेट सँगै हेर्न सकिन्छ। सही साइज छान्न अर्डर स्क्रिनमा रहेको साइज गाइड खोलेर छाती र लम्बाइको नाप जाँच गर्न सक्नुहुन्छ। यसले तपाईंलाई मिल्ने परफेक्ट फिट छान्न मद्दत गर्छ।',
    captionsNe: [
      'कम्बो र बन्डल सेक्सनमा पूरा आउटफिट सेट हेर्न सकिन्छ।',
      'सही फिट छान्न साइज गाइड खोलेर नाप हेर्नुहोस्।',
      'अर्डर गर्नुअघि सही साइज यकिन गर्दा पछि साट्नुपर्ने झन्झट हुँदैन।'
    ],
    captionsEn: [
      'Explore Combo and Bundle sets to see complete matching outfits together.',
      'Open the built-in Size & Fit Guide to check measurements before ordering.',
      'Picking the right size upfront gives you a confident fit every time.'
    ]
  },

  // ===== CHAPTER 4: PLACING AN ORDER =====
  {
    id: '04a_order_modal',
    chapterId: 'place-order',
    chapterIndex: '04',
    chapterTitle: 'Placing an Order',
    chapterTitleNe: 'अर्डर गर्ने तरिका',
    chapterSummary: 'Tap Order, pick size & quantity, add optional promo or GPS pin, and confirm COD order.',
    label: 'Direct Order · Size, Qty & COD Breakdown',
    labelNe: 'अर्डर फारम · साइज, संख्या र कुल मूल्य',
    layout: 'mobile-focus',
    primaryShot: 'order_modal_mobile',
    pointerFallback: { target: 'primary', x: 0.5, y: 0.78 },
    narrationNe:
      'अर्डर गर्न कुनै लामो झन्झट छैन। मन परेको सामानको अर्डर बटनमा थिच्नासाथ कन्फर्म अर्डर बक्स खुल्छ। यहाँ आफ्नो साइज र संख्या छान्नुहोस्। प्रोमो कोड छ भने हाल्न सक्नुहुन्छ, र डेलिभरी सजिलो बनाउन चाहनुहुन्छ भने जिपिएस लोकेसन पिन पनि सेयर गर्न सकिन्छ। तल सामान र डेलिभरी शुल्क सहित कुल रकम स्पष्ट देखिन्छ।',
    captionsNe: [
      'सामानको Order बटनमा थिच्नासाथ Confirm Order बक्स खुल्छ।',
      'आफ्नो साइज, संख्या र यदि छ भने प्रोमो कोड हाल्नुहोस्।',
      'चाहेमा GPS पिन सेयर गर्नुहोस् र Cash on Delivery कुल रकम हेर्नुहोस्।'
    ],
    captionsEn: [
      'Tap Order on any product card to open the Confirm Order sheet directly.',
      'Pick your size and quantity, and optionally apply a promo code.',
      'Optionally share your GPS pin and review the Cash on Delivery total.'
    ]
  },
  {
    id: '04b_order_placed',
    chapterId: 'place-order',
    chapterIndex: '04',
    chapterTitle: 'Placing an Order',
    chapterTitleNe: 'अर्डर गर्ने तरिका',
    chapterSummary: 'Tap Order, pick size & quantity, add optional promo or GPS pin, and confirm COD order.',
    label: 'Order Placed Confirmation',
    labelNe: 'अर्डर सफल भएको सूचना',
    layout: 'split-desktop-mobile',
    primaryShot: 'order_placed_desktop',
    secondaryShot: 'order_placed_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.44 },
    narrationNe:
      'सबै विवरण ठीक छ भने कन्फर्म अर्डर बटनमा थिच्नुहोस्। तुरुन्तै अर्डर प्लेस्ड म्यासेज र तपाईंको अर्डर टोकन नम्बर स्क्रिनमा देखिन्छ। साथसाथै माथि दायाँपट्टिको अर्डर्स ब्यागमा तपाईंको अर्डर संख्या अपडेट हुन्छ।',
    captionsNe: [
      'Confirm Order थिच्नासाथ तपाईंको अर्डर तुरुन्तै दर्ता हुन्छ।',
      'स्क्रिनमा Order Placed र तपाईंको अर्डर टोकन नम्बर देखिन्छ।',
      'माथि दायाँपट्टिको Orders Bag मा अर्डर संख्या पनि अपडेट हुन्छ।'
    ],
    captionsEn: [
      'Tap Confirm Order to submit your order right away.',
      'You immediately see the Order Placed confirmation with your order token.',
      'Your top-right Orders Bag count updates automatically.'
    ]
  },

  // ===== CHAPTER 5: MANAGER PROCESSING & LIVE STATUS =====
  {
    id: '05a_manager_flow',
    chapterId: 'manager-flow',
    chapterIndex: '05',
    chapterTitle: 'Manager Processing & Status',
    chapterTitleNe: 'म्यानेजर प्रोसेसिङ र स्ट्याटस',
    chapterSummary: 'See how the Manager accepts Pending orders and updates Packing, Dispatch & Completed.',
    label: 'How Manager Updates Your Order Status',
    labelNe: 'म्यानेजरले अर्डर स्ट्याटस अपडेट गर्ने प्रक्रिया',
    layout: 'desktop-focus',
    primaryShot: 'manager_pending_desktop',
    secondaryShot: 'manager_accepted_desktop',
    pointerFallback: { target: 'primary', x: 0.72, y: 0.48 },
    narrationNe:
      'तपाईंले अर्डर गरेपछि पसलको म्यानेजरले तुरुन्तै पेन्डिङ अर्डर देख्नुहुन्छ। म्यानेजरले अर्डर एक्सेप्ट गरेर प्याकिङ सुरु गर्नुहुन्छ, त्यसपछि डेलिभरीका लागि निस्कँदा आउट फर डेलिभरी र हातमा पुगेपछि कम्प्लिटेड अपडेट गर्नुहुन्छ। हरेक चरण तपाईंको स्क्रिनमा लाइभ देखिन्छ।',
    captionsNe: [
      'तपाईंको अर्डर पसलको म्यानेजर हबमा Pending रूपमा पुग्छ।',
      'म्यानेजरले Accept गरेपछि प्याकिङ र Out for Delivery अपडेट हुन्छ।',
      'सामान हातमा पुगेपछि Completed स्ट्याटस लाइभ अपडेट हुन्छ।'
    ],
    captionsEn: [
      'Your submitted order arrives in the store Manager Hub as Pending.',
      'The manager accepts it for packing and marks it Out for Delivery when dispatched.',
      'Every status change updates live on your screen through to Completed.'
    ]
  },

  // ===== CHAPTER 6: MY ORDERS, TRACKING & REVIEWS =====
  {
    id: '06a_my_orders',
    chapterId: 'my-orders',
    chapterIndex: '06',
    chapterTitle: 'My Orders, Tracking & Reviews',
    chapterTitleNe: 'मेरा अर्डर र ट्र्याकिङ',
    chapterSummary: 'Track live delivery progress, cancel pending orders, share location, and rate items.',
    label: 'My Orders & Live Delivery Progress',
    labelNe: 'मेरा अर्डर र लाइभ प्रोग्रेस बार',
    layout: 'split-desktop-mobile',
    primaryShot: 'my_orders_desktop',
    secondaryShot: 'my_orders_progress_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.46 },
    narrationNe:
      'आफ्नो अर्डरको अवस्था हेर्न माथि दायाँपट्टिको ब्याग आइकन वा मेनुबाट माइ अर्डर्स खोल्नुहोस्। यहाँ अल, पेन्डिङ, कम्प्लिटेड र क्यान्सिल्ड ट्याबहरू छन्। हरेक अर्डरमा लाइभ डेलिभरी प्रोग्रेस बार देखिन्छ, र अर्डर पेन्डिङ हुँदासम्म चाहनुभएमा सजिलै क्यान्सिल पनि गर्न सकिन्छ।',
    captionsNe: [
      'माथि दायाँ ब्याग आइकन वा मेनुबाट My Orders खोल्नुहोस्।',
      'All, Pending, Completed र Cancelled ट्याबबाट अर्डर हेर्नुहोस्।',
      'लाइभ प्रोग्रेस बार हेर्नुहोस्, वा Pending हुँदै आवश्यक परे Cancel गर्नुहोस्।'
    ],
    captionsEn: [
      'Open My Orders anytime from the top-right Orders Bag or the menu.',
      'Switch between All, Pending, Completed, and Cancelled tabs easily.',
      'Watch the live progress bar, or cancel while an order is still Pending.'
    ]
  },
  {
    id: '06b_tracking_review',
    chapterId: 'my-orders',
    chapterIndex: '06',
    chapterTitle: 'My Orders, Tracking & Reviews',
    chapterTitleNe: 'मेरा अर्डर र ट्र्याकिङ',
    chapterSummary: 'Track live delivery progress, cancel pending orders, share location, and rate items.',
    label: 'Delivery Tracking & Product Reviews',
    labelNe: 'डेलिभरी ट्र्याकिङ र रिभ्यु',
    layout: 'dual-mobile',
    primaryShot: 'my_orders_tracking_mobile',
    secondaryShot: 'my_orders_completed_mobile',
    pointerFallback: { target: 'secondary', x: 0.5, y: 0.64 },
    narrationNe:
      'सामान आउट फर डेलिभरी भएपछि तपाईंले डेलिभरी ट्र्याक गर्न र राइडरलाई लोकेसन सेयर गर्न सक्नुहुन्छ। अर्डर कम्प्लिट भएपछि प्रोडक्टलाई स्टार रेटिङ र आफ्नो अनुभव रिभ्यु दिन नबिर्सनुहोला।',
    captionsNe: [
      'Out for Delivery भएपछि डेलिभरी ट्र्याक र लोकेसन सेयर गर्न सकिन्छ।',
      'सामान पाएपछि Completed अर्डरमा स्टार रेटिङ र रिभ्यु दिनुहोस्।',
      'तपाईंको रिभ्युले अरू ग्राहकलाई पनि सही सामान छान्न मद्दत गर्छ।'
    ],
    captionsEn: [
      'When Out for Delivery, track your order or share your location with the rider.',
      'After delivery, open Completed orders to leave a star rating and review.',
      'Your honest feedback helps other shoppers choose with confidence.'
    ]
  },

  // ===== CHAPTER 7: AI ASSISTANT, CUSTOMER MENU & CLOSING =====
  {
    id: '07a_ai_assistant',
    chapterId: 'hub-tools',
    chapterIndex: '07',
    chapterTitle: 'AI Assistant & Customer Menu',
    chapterTitleNe: 'एआई सहायक र ग्राहक मेनु',
    chapterSummary: 'Use the AI Shopping Assistant, Profile & Address, Policies, Dark Mode, and Install App.',
    label: 'Built-in AI Shopping Assistant',
    labelNe: 'एआई सपिङ सहायक',
    layout: 'mobile-focus',
    primaryShot: 'ai_chat_mobile',
    pointerFallback: { target: 'primary', x: 0.5, y: 0.58 },
    narrationNe:
      'कुनै सामान, साइज वा डेलिभरी बारे सोध्न मन लाग्यो भने तल कुनामा रहेको च्याट बटनमा थिच्नुहोस्। हाम्रो एआई सपिङ असिस्टेन्टले नेपाली र अंग्रेजी दुवै भाषामा तुरुन्तै छोटो र उपयोगी जवाफ दिन्छ।',
    captionsNe: [
      'कुनै जिज्ञासा भए तल कुनाको च्याट आइकनमा थिच्नुहोस्।',
      'एआई सपिङ असिस्टेन्टले नेपाली र अंग्रेजी दुवैमा छिटो जवाफ दिन्छ।',
      'सामान, मूल्य, साइज र डेलिभरी बारे तुरुन्तै जानकारी पाउनुहोस्।'
    ],
    captionsEn: [
      'Have a question? Tap the chat assistant button in the bottom corner.',
      'The AI Shopping Assistant replies quickly in both Nepali and English.',
      'Ask about products, sizes, pricing, or delivery details anytime.'
    ]
  },
  {
    id: '07b_menu_tools',
    chapterId: 'hub-tools',
    chapterIndex: '07',
    chapterTitle: 'AI Assistant & Customer Menu',
    chapterTitleNe: 'एआई सहायक र ग्राहक मेनु',
    chapterSummary: 'Use the AI Shopping Assistant, Profile & Address, Policies, Dark Mode, and Install App.',
    label: 'Top-Left Menu & Useful Customer Tools',
    labelNe: 'मेनु र उपयोगी सुविधाहरू',
    layout: 'split-desktop-mobile',
    primaryShot: 'menu_drawer_desktop',
    secondaryShot: 'menu_drawer_mobile',
    pointerKey: 'menu_drawer_mobile:guide_video_btn',
    pointerFallback: { target: 'secondary', x: 0.42, y: 0.52 },
    narrationNe:
      'माथि बायाँपट्टिको मेनुमा अरू धेरै उपयोगी सुविधा छन्। यहाँबाट माइ अर्डर्स, फेभरेट्स, प्रोफाइल र ठेगाना अपडेट, पसलका नियमहरू, समस्या रिपोर्ट गर्ने अप्सन र डार्क वा लाइट मोड छान्न सकिन्छ। साथै यही गाइड भिडियो चाहिएको बेला फेरि हेर्न सकिन्छ।',
    captionsNe: [
      'माथि बायाँ मेनुमा My Orders, Favourites र Profile & Address छन्।',
      'यहीँबाट Shop Policies, Report a Problem र Dark/Light मोड बदल्न सकिन्छ।',
      'आवश्यक पर्दा यही Guide Video जुनसुकै बेला फेरि हेर्न सक्नुहुन्छ।'
    ],
    captionsEn: [
      'Open the top-left menu for My Orders, Favourites, and Profile & Address.',
      'Access Shop Policies, Report a Problem, and Dark/Light theme switching.',
      'You can also rewatch this Guide Video anytime right from the menu.'
    ]
  },
  {
    id: '07c_closing',
    chapterId: 'hub-tools',
    chapterIndex: '07',
    chapterTitle: 'AI Assistant & Customer Menu',
    chapterTitleNe: 'एआई सहायक र ग्राहक मेनु',
    chapterSummary: 'Use the AI Shopping Assistant, Profile & Address, Policies, Dark Mode, and Install App.',
    label: 'Happy Shopping · Trend Ware Nepal',
    labelNe: 'शुभ सपिङ · ट्रेन्ड वेयर नेपाल',
    layout: 'split-desktop-mobile',
    primaryShot: 'home_desktop',
    secondaryShot: 'home_mobile',
    narrationNe:
      'यो गाइड हेर्नुभएकोमा धन्यवाद! अब तपाईं ट्रेन्ड वेयर नेपालमा ढुक्क भएर सपिङ गर्न तयार हुनुहुन्छ। यो भिडियो बन्द गरेर आफ्नो मनपर्ने फेसन छान्नुहोस् र सजिलै अर्डर गर्नुहोस्। शुभ सपिङ!',
    captionsNe: [
      'यो गाइड भिडियो हेर्नुभएकोमा धन्यवाद!',
      'अब ढुक्क भएर आफ्नो मनपर्ने फेसन छान्नुहोस् र सजिलै अर्डर गर्नुहोस्।',
      'ट्रेन्ड वेयर नेपालमा शुभ सपिङ!'
    ],
    captionsEn: [
      'Thank you for watching the Trend Ware Nepal shopping guide!',
      'Close this video to explore the collection and place your order with ease.',
      'Happy shopping at Trend Ware Nepal!'
    ]
  }
];
