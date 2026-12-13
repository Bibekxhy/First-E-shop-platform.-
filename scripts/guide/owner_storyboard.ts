export interface OwnerGuideBeat {
  id: string;
  narrationNe: string;
  captionNe: string;
  captionEn: string;
}

export interface OwnerGuideSceneSpec {
  id: string;
  chapterId: string;
  chapterIndex: string;
  chapterTitle: string;
  chapterTitleNe: string;
  chapterSummary: string;
  label: string;
  labelNe: string;
  syncNote: string;
  beats: OwnerGuideBeat[];
}

export const OWNER_GUIDE_SCENES: OwnerGuideSceneSpec[] = [
  {
    id: '01_owner_login',
    chapterId: 'owner-login',
    chapterIndex: '01',
    chapterTitle: 'Owner Sign-In & Security',
    chapterTitleNe: 'ओनर साइन इन र सुरक्षा',
    chapterSummary: 'Sign in with your Owner ID & password to enter Owner Hub, protected by device approval and backup codes.',
    label: 'Owner Sign-In & Security',
    labelNe: 'ओनर साइन इन र सुरक्षा',
    syncNote: 'Role-gated Owner Login',
    beats: [
      {
        id: '01_b1_welcome',
        narrationNe: 'नमस्ते! ट्रेन्ड वेयर नेपालको ओनर हब गाइडमा स्वागत छ।',
        captionNe: 'नमस्ते! ट्रेन्ड वेयर नेपालको ओनर हब गाइडमा स्वागत छ।',
        captionEn: 'Welcome to the Trend Ware Nepal Owner Hub live guide.'
      },
      {
        id: '01_b2_open_signin',
        narrationNe: 'ओनर हब खोल्न होमपेजको माथि दायाँपट्टि रहेको साइन इन बटन थिच्नुहोस्।',
        captionNe: 'होमपेजको माथि दायाँपट्टि रहेको साइन इन बटन थिच्नुहोस्।',
        captionEn: 'Tap the Sign In button at the top right of the homepage.'
      },
      {
        id: '01_b3_type_demo_creds',
        narrationNe: 'त्यहाँ आफ्नो ओनर आइडी र पासवर्ड राखेर साइन इन गर्नुहोस्। सुरक्षाको लागि यहाँ डेमो विवरण मात्र देखाइएको छ।',
        captionNe: 'आफ्नो ओनर आइडी र पासवर्ड राख्नुहोस् (सुरक्षाका लागि डेमो विवरण मात्र देखाइएको छ)।',
        captionEn: 'Enter your Owner ID and password — masked demo credentials are shown here for privacy.'
      },
      {
        id: '01_b4_submit_enter_hub',
        narrationNe: 'नयाँ डिभाइसबाट लगइन गर्दा इमेल स्वीकृति वा ब्याकअप कोडले तपाईंको पसल सुरक्षित राख्छ, र लगइन हुनासाथ सिधै ओनर हब खुल्छ।',
        captionNe: 'नयाँ डिभाइस स्वीकृति र ब्याकअप कोडले पसल सुरक्षित राख्छ, र सिधै ओनर हब खुल्छ।',
        captionEn: 'New-device email approval and backup codes protect your shop as Owner Hub opens directly.'
      }
    ]
  },
  {
    id: '02_dashboard_metrics',
    chapterId: 'dashboard-metrics',
    chapterIndex: '02',
    chapterTitle: 'Dashboard, Live Metrics & Trends',
    chapterTitleNe: 'ड्यासबोर्ड, लाइभ तथ्याङ्क र ट्रेन्ड',
    chapterSummary: 'Monitor Total Sales, Insights, Products, Categories, Live 24h Customers, Operations Center, and Nepal Trends.',
    label: 'Dashboard, Sales & Trends',
    labelNe: 'ड्यासबोर्ड, बिक्री र ट्रेन्ड',
    syncNote: 'Real-time store telemetry',
    beats: [
      {
        id: '02_b1_split_overview',
        narrationNe: 'बायाँपट्टि कम्प्युटरमा तपाईंको ओनर ड्यासबोर्ड छ, र दायाँपट्टि ग्राहकको मोबाइल स्क्रिन लाइभ देखिन्छ।',
        captionNe: 'बायाँपट्टि ओनर कम्प्युटर ड्यासबोर्ड र दायाँपट्टि ग्राहकको मोबाइल स्क्रिन लाइभ देखिन्छ।',
        captionEn: 'Your Owner Dashboard runs on the computer (left) while Customer Mobile updates live (right).'
      },
      {
        id: '02_b2_total_sales',
        narrationNe: 'माथि टोटल सेल्स कार्डमा आज, यो महिना र कुल बिक्री हेर्न सकिन्छ।',
        captionNe: 'माथि टोटल सेल्स कार्डमा आज, यो महिना र कुल बिक्री तुरुन्त हेर्न सकिन्छ।',
        captionEn: 'Tap the Total Sales card to switch between Today, This Month, and All-Time revenue.'
      },
      {
        id: '02_b3_sales_insights',
        narrationNe: 'सेल्स इनसाइट्समा क्लिक गरेर विस्तृत रिपोर्ट र आवश्यक परे रिसेट विकल्प पनि पाइन्छ।',
        captionNe: 'सेल्स इनसाइट्समा विस्तृत बिक्री रिपोर्ट, बेस्ट सेलर र रिसेट विकल्प उपलब्ध छ।',
        captionEn: 'Open Sales Insights for detailed breakdowns, Best Sellers, and the reset option.'
      },
      {
        id: '02_b4_live_metrics_trends',
        narrationNe: 'साथै कुल प्रोडक्ट, क्याटेगोरी, २४ घण्टाभित्र सक्रिय ग्राहक, अपरेसन्स सेन्टर र नेपाल ट्रेन्ड्स एकै ठाउँबाट अनुगमन गर्न सकिन्छ।',
        captionNe: 'प्रोडक्ट, क्याटेगोरी, सक्रिय ग्राहक, अपरेसन्स सेन्टर र नेपाल ट्रेन्ड्स एकै ठाउँबाट हेर्नुहोस्।',
        captionEn: 'Monitor Products, Categories, Active 24h Customers, Operations Center, and Nepal Trends.'
      }
    ]
  },
  {
    id: '03_upload_products',
    chapterId: 'upload-products',
    chapterIndex: '03',
    chapterTitle: 'Uploading Products (Single, Group & Combo)',
    chapterTitleNe: 'प्रोडक्ट अपलोड (सिंगल, ग्रुप र कम्बो)',
    chapterSummary: 'Upload single items, multi-photo groups, or curated outfit combos with Smart Size Charts and instant live publishing.',
    label: 'Upload Single, Group & Combo',
    labelNe: 'सिंगल, ग्रुप र कम्बो अपलोड',
    syncNote: 'New item published live →',
    beats: [
      {
        id: '03_b1_click_upload',
        narrationNe: 'नयाँ सामान थप्न तलको फ्लोटिङ बारमा रहेको अपलोड बटन थिच्नुहोस्।',
        captionNe: 'नयाँ सामान थप्न तलको फ्लोटिङ बारमा रहेको अपलोड बटन थिच्नुहोस्।',
        captionEn: 'Click the green Upload button in the floating bottom bar to add products.'
      },
      {
        id: '03_b2_upload_modes',
        narrationNe: 'यहाँ सिंगल अपलोड, ग्रुप अपलोड र कम्बो अपलोड तीनवटा सुविधा छन्।',
        captionNe: 'यहाँ सिंगल अपलोड, ग्रुप अपलोड र कम्बो अपलोड तीनवटा विकल्प उपलब्ध छन्।',
        captionEn: 'Choose from Single Upload, Group Upload, or curated Combo Upload.'
      },
      {
        id: '03_b3_fill_and_save',
        narrationNe: 'फोटो छानेर नाम, मूल्य, क्याटेगोरी र स्मार्ट साइज चार्ट भरेर सेभ गर्नुहोस्।',
        captionNe: 'फोटो, नाम, मूल्य, क्याटेगोरी र स्मार्ट साइज चार्ट भरेर सेभ गर्नुहोस्।',
        captionEn: 'Enter product name, price, category, and Smart Size Chart, then save.'
      },
      {
        id: '03_b4_live_mobile_appear',
        narrationNe: 'हेर्नुहोस्, बायाँपट्टि कम्प्युटरबाट प्रोडक्ट सेभ हुनासाथ दायाँपट्टि ग्राहकको मोबाइल पसलमा त्यही नयाँ सामान तुरुन्त लाइभ देखा पर्छ।',
        captionNe: 'सेभ हुनासाथ दायाँपट्टि ग्राहकको मोबाइल पसलमा त्यही नयाँ सामान तुरुन्त लाइभ देखा पर्छ!',
        captionEn: 'Watch the mobile shop on the right: the new item goes live immediately upon saving!'
      }
    ]
  },
  {
    id: '04_catalog_edits',
    chapterId: 'catalog-edits',
    chapterIndex: '04',
    chapterTitle: 'Catalog Management & Live Edits',
    chapterTitleNe: 'क्याटलग व्यवस्थापन र लाइभ एडिट',
    chapterSummary: 'Filter catalog items, edit prices, toggle Out of Stock, inspect Product Codes & QR codes with instant customer sync.',
    label: 'Catalog & Live Price / Stock Edits',
    labelNe: 'क्याटलग र लाइभ मूल्य / स्टक',
    syncNote: 'Price & stock synced live →',
    beats: [
      {
        id: '04_b1_filter_catalog',
        narrationNe: 'क्याटलग सेक्सनमा सर्च र क्याटेगोरी फिल्टर प्रयोग गरेर कुनै पनि प्रोडक्ट छिटो भेटिन्छ।',
        captionNe: 'क्याटलगमा सर्च र क्याटेगोरी फिल्टरबाट जुनसुकै प्रोडक्ट छिटो खोज्नुहोस्।',
        captionEn: 'Use search and category filters in Catalog to find any item quickly.'
      },
      {
        id: '04_b2_edit_and_menu',
        narrationNe: 'हरेक प्रोडक्ट कार्डको तीन थोप्ला मेनुबाट मूल्य परिवर्तन गर्ने, आउट अफ स्टक चिन्ह लगाउने वा प्रोडक्ट कोड र क्युआर विवरण हेर्ने काम सजिलै हुन्छ।',
        captionNe: 'प्रोडक्ट कार्डबाट मूल्य एडिट, तीन थोप्ला मेनु, आउट अफ स्टक र क्युआर विवरण सजिलै खोल्नुहोस्।',
        captionEn: 'Edit price directly or open the three-dot menu for Out of Stock, Product Code, and QR details.'
      },
      {
        id: '04_b3_live_sync_mobile',
        narrationNe: 'कम्प्युटरमा मूल्य वा स्टक अपडेट हुनासाथ दायाँपट्टि ग्राहकको मोबाइल स्क्रिनमा तुरुन्त परिवर्तन देखिन्छ।',
        captionNe: 'मूल्य वा आउट अफ स्टक अपडेट हुनासाथ दायाँपट्टि मोबाइलमा तुरुन्त परिवर्तन देखिन्छ!',
        captionEn: 'As soon as price or stock is updated on desktop, the mobile storefront updates live!'
      }
    ]
  },
  {
    id: '05_categories_sale_decor',
    chapterId: 'categories-sale-decor',
    chapterIndex: '05',
    chapterTitle: 'Categories & Festival Sale Decor',
    chapterTitleNe: 'क्याटेगोरी र फेस्टिभल सेल डेकोर',
    chapterSummary: 'Manage categories and subcategories, and launch timed Category Sales with festive header banners and live discounts.',
    label: 'Categories & Festival Sale Decor',
    labelNe: 'क्याटेगोरी र फेस्टिभल सेल',
    syncNote: 'Festival theme & sale live →',
    beats: [
      {
        id: '05_b1_categories_modal',
        narrationNe: 'अब बायाँ माथिको मेनु खोलेर ओनर स्लाइडर हेरौं। यहाँबाट क्याटेगोरीज खोलेर नाम बदल्न, लुकाउन वा सब-क्याटेगोरी थप्न सकिन्छ।',
        captionNe: 'ओनर स्लाइडर खोलेर क्याटेगोरीजबाट नाम, सब-क्याटेगोरी र भिजिबिलिटी मिलाउनुहोस्।',
        captionEn: 'Open the Owner Slider and click Categories to rename, hide, or add subcategories.'
      },
      {
        id: '05_b2_sale_and_decor_setup',
        narrationNe: 'त्यसैगरी क्याटेगोरी सेल र फेस्टिभल डेकोरबाट छुट प्रतिशत, चाडपर्वको थिम र ह्याङ्गिङ ब्यानर अन गर्नुहोस्।',
        captionNe: 'क्याटेगोरी सेल र डेकोरेट पेजबाट छुट प्रतिशत, दशैँ थिम र ह्याङ्गिङ ब्यानर अन गर्नुहोस्।',
        captionEn: 'Open Category Sale & Decorate Page to set a 25% discount and enable the Dashain festival theme.'
      },
      {
        id: '05_b3_live_festival_mobile',
        narrationNe: 'सेभ हुनासाथ दायाँपट्टि ग्राहकको मोबाइल पसलमा चाडपर्वको सजावट र छुट मूल्य लाइभ बदलिएको देखिन्छ।',
        captionNe: 'सेभ हुनासाथ मोबाइलमा दशैँ सजावट र २५% छुट मूल्य लाइभ बदलिएको देखिन्छ!',
        captionEn: 'Watch the mobile storefront transform live with the Dashain banner and 25% OFF sale prices!'
      }
    ]
  },
  {
    id: '06_promos_theme_backup',
    chapterId: 'promos-theme-backup',
    chapterIndex: '06',
    chapterTitle: 'Promo Codes, Background & Colour/Backup',
    chapterTitleNe: 'प्रोमो कोड, ब्याकग्राउन्ड र कस्टमाइजर',
    chapterSummary: 'Create percentage, fixed Rs., or free-delivery coupons, style the storefront theme, and manage store backups.',
    label: 'Promo Codes, Theme & Backups',
    labelNe: 'प्रोमो कोड, थिम र ब्याकअप',
    syncNote: 'Coupons & theme live →',
    beats: [
      {
        id: '06_b1_promo_codes',
        narrationNe: 'ओनर स्लाइडरमै प्रोमो कोड्स एन्ड कुपन्सबाट प्रतिशत छुट, निश्चित रुपैयाँ छुट वा फ्री डेलिभरी कुपन बनाउन सकिन्छ।',
        captionNe: 'प्रोमो कोड्स एन्ड कुपन्सबाट % छुट, रुपैयाँ छुट र फ्री डेलिभरी कुपन बनाउनुहोस्।',
        captionEn: 'Create percentage, fixed Rs., or free-delivery coupons in Promo Codes & Coupons.'
      },
      {
        id: '06_b2_bg_and_customizer',
        narrationNe: 'त्यस्तै होम ब्याकग्राउन्ड र कलर एन्ड ब्याकअप सेक्सनबाट पसलको नाम, रङ, डेलिभरी नियम र इमेल ब्याकअप व्यवस्थापन गर्न मिल्छ।',
        captionNe: 'होम ब्याकग्राउन्ड र कलर एन्ड ब्याकअपबाट रङ, डेलिभरी नियम र ब्याकअप मिलाउनुहोस्।',
        captionEn: 'Style your storefront and manage delivery rules & backups in Home Background and Colour & Backup.'
      },
      {
        id: '06_b3_live_theme_mobile',
        narrationNe: 'यहाँ गरिएको हरेक थिम र रङ परिवर्तन दायाँपट्टि ग्राहकको मोबाइलमा तुरुन्त लागू हुन्छ।',
        captionNe: 'रङ र थिम परिवर्तन हुनासाथ दायाँपट्टि ग्राहकको मोबाइलमा तुरुन्त लागू हुन्छ!',
        captionEn: 'Every card color and button style update takes effect live on the customer mobile storefront!'
      }
    ]
  },
  {
    id: '07_orders_blacklist_profile',
    chapterId: 'orders-blacklist-profile',
    chapterIndex: '07',
    chapterTitle: 'Orders, Blacklist & Owner Profile',
    chapterTitleNe: 'अर्डर, ब्ल्याकलिस्ट र ओनर प्रोफाइल',
    chapterSummary: 'Track all customer orders, search or block abusive accounts in Blacklist & Users, and manage Owner Profile & Backup Codes.',
    label: 'Orders, Users & Owner Profile',
    labelNe: 'अर्डर, युजर र ओनर सुरक्षा',
    syncNote: 'Order status synced live →',
    beats: [
      {
        id: '07_b1_orders_live',
        narrationNe: 'तलको बारबाट अर्डर्स खोलेर सबै नयाँ, स्वीकृत र डेलिभरी भइरहेका अर्डर हेर्न र अपडेट गर्न सकिन्छ।',
        captionNe: 'तलको बारबाट अर्डर्स खोलेर अर्डर अपडेट गर्दा मोबाइलमा लाइभ स्ट्याटस तुरुन्त बदलिन्छ!',
        captionEn: 'Open Orders from the dock — accepting or packing an order updates Mobile My Orders live!'
      },
      {
        id: '07_b2_blacklist_users',
        narrationNe: 'साथै ओनर स्लाइडरको ब्ल्याकलिस्ट एन्ड युजर्सबाट दर्ता भएका ग्राहक खोज्न र आवश्यक परे ब्लक गर्न मिल्छ।',
        captionNe: 'ब्ल्याकलिस्ट एन्ड युजर्सबाट दर्ता ग्राहक खोज्न र समस्याग्रस्त खाता ब्लक गर्न सकिन्छ।',
        captionEn: 'Search registered customer accounts and block abusive users inside Blacklist & Users.'
      },
      {
        id: '07_b3_owner_profile',
        narrationNe: 'माथिको ओनर प्रोफाइलबाट पसलको विवरण, पासवर्ड र इमर्जेन्सी ब्याकअप कोडहरू सुरक्षित रूपमा व्यवस्थापन गर्न सकिन्छ।',
        captionNe: 'ओनर प्रोफाइलबाट पसलको विवरण, पासवर्ड र इमर्जेन्सी ब्याकअप कोड सुरक्षित राख्नुहोस्।',
        captionEn: 'Manage shop details, password, and emergency backup codes inside Owner Profile.'
      }
    ]
  },
  {
    id: '08_seo_android_display',
    chapterId: 'seo-android-display',
    chapterIndex: '08',
    chapterTitle: 'Google SEO, Android & Display Controls',
    chapterTitleNe: 'गुगल एसइओ, एन्ड्रोइड र डिस्प्ले कन्ट्रोल',
    chapterSummary: 'Run Google SEO audits, check Android Integration, customize animations, toggle the AI Chatbot live, and download this guide anytime.',
    label: 'SEO, Android & Live Display Controls',
    labelNe: 'एसइओ, एन्ड्रोइड र डिस्प्ले',
    syncNote: 'AI Chatbot toggled live →',
    beats: [
      {
        id: '08_b1_seo_android',
        narrationNe: 'अन्त्यमा, ओनर स्लाइडरमा गुगल एसइओ एन्ड लन्चबाट साइटम्याप र सर्च अडिट हेर्न, एन्ड्रोइड इन्टिग्रेसन जाँच्न र एनिमेसन कन्ट्रोल गर्न सकिन्छ।',
        captionNe: 'ओनर स्लाइडरबाट गुगल एसइओ एन्ड लन्च, एन्ड्रोइड इन्टिग्रेसन र एनिमेसन कन्ट्रोल हेर्नुहोस्।',
        captionEn: 'Open Google SEO & Launch, Android Integration, and animation controls from the Owner Slider.'
      },
      {
        id: '08_b2_chatbot_hide',
        narrationNe: 'हेर्नुहोस्, यहाँबाट हाइड च्याटबट अन गर्दा दायाँपट्टि ग्राहकको मोबाइलबाट एआई च्याट आइकन तुरुन्त हराउँछ,',
        captionNe: 'हाइड च्याटबट अन गर्दा दायाँपट्टि मोबाइलबाट एआई च्याट आइकन तुरुन्त हराउँछ!',
        captionEn: 'Toggle Hide Chatbot ON and watch the AI Assistant button vanish live from customer mobile!'
      },
      {
        id: '08_b3_chatbot_show',
        narrationNe: 'र अफ गर्दा फेरि देखिन्छ।',
        captionNe: 'र अफ गर्दा एआई च्याट आइकन फेरि लाइभ देखिन्छ!',
        captionEn: 'Toggle it OFF and the AI Assistant button immediately reappears live!'
      },
      {
        id: '08_b4_outro_guide',
        narrationNe: 'यो गाइड भिडियो तपाईंले जुनसुकै बेला ओनर स्लाइडरबाट हेर्न र डाउनलोड गर्न सक्नुहुन्छ। धन्यवाद!',
        captionNe: 'यो गाइड भिडियो जुनसुकै बेला ओनर स्लाइडरबाट हेर्न र डाउनलोड गर्न सक्नुहुन्छ। धन्यवाद!',
        captionEn: 'You can rewatch or download this Owner Guide anytime from the Owner Slider. Thank you!'
      }
    ]
  }
];
