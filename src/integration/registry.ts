/**
 * Central Website Feature Registry.
 * Exhaustive database of every feature in the application, including UI references,
 * API operations, input/output contracts, business rules, and Android integration guidance.
 */

import { FeatureDefinition } from './types';

export const SYSTEM_FEATURE_REGISTRY: FeatureDefinition[] = [
  // ─────────────────────────────────────────────────────────────────────────────
  // CUSTOMER STORE FEATURES
  // ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'feat_voice_search',
    name: 'Voice-Activated Product Search',
    description: 'Enables users to search clothing and accessories via spoken commands using the Web Speech API (transcribes speech in real time, strips conversational prefixes such as "search for" or "find me", and filters the catalog).',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['ProductCatalog', 'useSpeechRecognition', 'SearchBar'],
    requiredPermissions: ['public:read', 'catalog:search'],
    inputDefinitions: [
      { name: 'voiceAudioStream', type: 'string', required: true, description: 'Microphone audio input captured via SpeechRecognition' }
    ],
    outputDefinitions: [
      { name: 'searchQuery', type: 'string', required: true, description: 'Cleaned query string populated in search bar' },
      { name: 'filteredProducts', type: 'array', required: true, description: 'Array of product items matching transcribed keywords' }
    ],
    apiMappings: [],
    businessRules: [
      'Strips command prefixes: "search for", "find me", "show me", "where are", "i want to find"',
      'Trims punctuation and whitespace',
      'Provides active visual pulse indicator and interim transcript banner during listening',
      'Auto-saves final transcription to recent search history',
      'Falls back gracefully when device has no speech engine or mic permission is denied'
    ],
    assetReferences: ['Mic', 'MicOff'],
    dependencies: ['useSpeechRecognition'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'android.speech.SpeechRecognizer or AndroidX SpeechRecognitionLauncher',
      lifecycleConsiderations: 'Request RECORD_AUDIO permission at runtime; handle onResults and onPartialResults',
      offlineSupport: true
    }
  },
  {
    id: 'feat_search_history',
    name: 'Recent Search History with Touch Hold-to-Delete',
    description: 'Stores recent search queries locally, displays an overlay dropdown with clock icons, and allows users to delete search entries by holding them down (touch hold / long press).',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['ProductCatalog'],
    requiredPermissions: ['public:read'],
    inputDefinitions: [
      { name: 'searchTerm', type: 'string', required: true, description: 'Keyword query entered by user' }
    ],
    outputDefinitions: [
      { name: 'searchHistory', type: 'array', required: true, description: 'List of up to 10 unique recent search terms' }
    ],
    apiMappings: [],
    businessRules: [
      'Persisted in localStorage key np_search_history_v1',
      'Max 10 items stored; newest searches placed at index 0',
      'Long-press (hold) reveals trash icon to confirm single item deletion',
      'Clicking outside closes dropdown automatically'
    ],
    assetReferences: ['Clock', 'Trash2'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Room database or DataStore Preferences with ItemTouchHelper / OnLongClickListener',
      lifecycleConsiderations: 'Store in Room DB with timestamp column for LRU eviction',
      offlineSupport: true
    }
  },
  {
    id: 'feat_column_layout_selector',
    name: 'Dynamic 1-4 Column Grid Layout Selector',
    description: 'Header toolbar allowing shoppers to switch the product catalog grid dynamically between 1 column (full width), 2 columns, 3 columns, and 4 columns.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['StoreHeader', 'LayoutBoxes', 'ProductCatalog'],
    requiredPermissions: ['public:read'],
    inputDefinitions: [
      { name: 'columns', type: 'number', required: true, description: 'Desired column count: 1, 2, 3, or 4', validationRules: ['1 <= columns <= 4'] }
    ],
    outputDefinitions: [
      { name: 'productGridColumns', type: 'number', required: true, description: 'Current active column count' }
    ],
    apiMappings: [],
    businessRules: [
      'Remembers customer preference locally (keys np_cols_view_v1, np_cols_mobile_v1, np_cols_desktop_v1)',
      '1 column shows full width detailed product card',
      '4 columns shows compact browsing grid',
      'Defaults to 2 on small screens, 4 on desktop'
    ],
    assetReferences: ['LayoutBoxes'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'GridLayoutManager with setSpanCount(n) or Jetpack Compose LazyVerticalGrid(GridCells.Fixed(n))',
      lifecycleConsiderations: 'Smooth animated layout transition when changing span count',
      offlineSupport: true
    }
  },
  {
    id: 'feat_swipe_subcategories',
    name: 'Horizontal Gesture Swipe Subcategory Navigation',
    description: 'Enables shoppers to navigate between clothing subcategories (e.g. T-Shirts, Shirts, Hoodies, Jackets) using left/right swipe gestures with pagination dot indicators and animated swipe tip.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['useSwipeNav', 'SwipeHint', 'ProductCatalog'],
    requiredPermissions: ['public:read'],
    inputDefinitions: [
      { name: 'swipeDirection', type: 'string', required: true, description: '"left" for next subcategory, "right" for previous' }
    ],
    outputDefinitions: [
      { name: 'selectedSubcategory', type: 'string', required: true, description: 'Updated active subcategory ID' }
    ],
    apiMappings: [],
    businessRules: [
      'Swiping horizontally advances to next/prev subcategory within current main category',
      'Shows position indicator dots matching current subcategory index',
      'Displays a one-time "Swipe left or right" tutorial prompt that hides once user swipes'
    ],
    assetReferences: ['SwipeHint'],
    dependencies: ['useSwipeNav'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'ViewPager2 with TabLayout or Compose HorizontalPager',
      lifecycleConsiderations: 'Map page changes to subcategory filtering',
      offlineSupport: true
    }
  },
  {
    id: 'feat_ai_chatbot',
    name: 'AI Shopping Assistant & Order Preparer',
    description: 'Floating interactive chatbot widget offering conversational product discovery in English, Nepali, and Roman Nepali, with real-time speech-to-text input, product card previews, and structured order drafts.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['ChatbotWidget', 'useSpeechRecognition'],
    requiredPermissions: ['public:read', 'chat:interact'],
    inputDefinitions: [
      { name: 'message', type: 'string', required: true, description: 'Text or speech query from customer' },
      { name: 'conversationHistory', type: 'array', required: false, description: 'Previous conversation turns' }
    ],
    outputDefinitions: [
      { name: 'reply', type: 'string', required: true, description: 'Conversational response from Gemini model' },
      { name: 'cards', type: 'array', required: false, description: 'Matching product cards with direct Order and Zoom triggers' },
      { name: 'draft', type: 'object', required: false, description: 'Structured order draft ready for customer confirmation' }
    ],
    apiMappings: [
      {
        method: 'POST',
        path: '/api/chat',
        summary: 'Submit message to AI shopping assistant',
        description: 'Sends user query along with shop inventory summary to Gemini backend proxy for answers and product recommendations.',
        authRequired: false,
        requestBodyFields: [
          { name: 'message', type: 'string', required: true, description: 'User input string (max 600 chars)' },
          { name: 'history', type: 'array', required: false, description: 'Recent user/assistant chat history' }
        ],
        responses: [
          { statusCode: 200, description: 'Successful chat response with answer and optional cards or order drafts' },
          { statusCode: 429, description: 'Rate limit exceeded (wait 10 seconds)' },
          { statusCode: 503, description: 'AI service temporarily unavailable' }
        ]
      }
    ],
    businessRules: [
      'Strict rate limit: minimum 2 seconds between messages',
      'Supports speech input via embedded microphone button',
      'Generates product cards with WhatsApp order link fallback if customer is not registered',
      'Validates product availability and real-time pricing before preparing order draft',
      'Floating Ask AI button positioned at bottom-right with z-50 elevation'
    ],
    assetReferences: ['Bot', 'Mic', 'MicOff', 'Send', 'ShoppingBag'],
    dependencies: ['useStore', 'useSpeechRecognition'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'BottomSheetDialogFragment or Jetpack Compose ModalBottomSheet with voice recording integration',
      lifecycleConsiderations: 'Maintain chat history across app rotations in ViewModel',
      offlineSupport: false
    }
  },
  {
    id: 'feat_customer_order_placement',
    name: 'Customer Order Confirmation with Single-Use Passkey',
    description: 'Dialog where authenticated customers pick size, review order summary with store discounts, and confirm order. The system assigns a unique single-use passkey/token (e.g. 122345F) and notifies the store in real time.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['OrderConfirmModal', 'SizePicker', 'StoreContext'],
    requiredPermissions: ['customer:order'],
    inputDefinitions: [
      { name: 'productId', type: 'string', required: true, description: 'Unique product ID' },
      { name: 'selectedSize', type: 'string', required: true, description: 'Chosen apparel size (e.g. M, L, XL, 32)' },
      { name: 'quantity', type: 'number', required: true, description: 'Item quantity (default 1)' }
    ],
    outputDefinitions: [
      { name: 'orderId', type: 'string', required: true, description: 'Created order identifier (ord-...)' },
      { name: 'token', type: 'string', required: true, description: 'Unique single-use product confirmation passkey' }
    ],
    apiMappings: [
      {
        method: 'POST',
        path: '/api/orders',
        summary: 'Place or update customer orders',
        description: 'Submits new customer order with product details, calculated price, delivery address, and token to the store.',
        authRequired: false,
        requestBodyFields: [
          { name: 'orders', type: 'array', required: true, description: 'List of order records' }
        ],
        responses: [
          { statusCode: 200, description: 'Orders saved and synced successfully' },
          { statusCode: 400, description: 'Invalid order structure or price discrepancy' }
        ],
        databaseImpact: 'Appends to shared.orders, flushes to customers_orders.json, triggers cloud sync, and issues Web Push notification'
      }
    ],
    businessRules: [
      'Customers must be registered with verified phone number before confirming order',
      'Owner accounts cannot place customer orders (enforced with owner_cannot_order error)',
      'Generates unique single-use product passkey/token for verification during physical delivery',
      'Applies storewide and category discounts automatically'
    ],
    assetReferences: ['ShoppingBag', 'CheckCircle'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Custom DialogFragment or Compose AlertDialog with SizePicker chip selector',
      lifecycleConsiderations: 'Verify customer phone before allowing submit',
      offlineSupport: false
    }
  },
  {
    id: 'feat_customer_orders_view',
    name: 'Customer Placed Orders & 24-Hour Cancellation',
    description: 'Shows the customer their active and historical orders, current fulfillment status (Pending, Confirmed, Shipped, Cancelled), unique passkey tokens, and allows self-cancellation within 24 hours.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['CustomerOrdersModal', 'OrderManagementModal'],
    requiredPermissions: ['customer:read'],
    inputDefinitions: [
      { name: 'customerPhone', type: 'string', required: true, description: 'Customer phone number' }
    ],
    outputDefinitions: [
      { name: 'orders', type: 'array', required: true, description: 'List of orders associated with customer' }
    ],
    apiMappings: [
      {
        method: 'POST',
        path: '/api/orders',
        summary: 'Update order status or cancel order',
        description: 'Updates order status to "cancelled" if within 24 hours of creation.',
        authRequired: false,
        responses: [{ statusCode: 200, description: 'Order cancellation recorded' }]
      }
    ],
    businessRules: [
      'Orders older than 24 hours that are completed or cancelled are cleaned up automatically',
      'Customers can cancel pending orders at any time within 24 hours of placement',
      'Displays order number, token, items, total price, and timestamps'
    ],
    assetReferences: ['Package', 'Clock', 'XCircle'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'RecyclerView with CardView or Compose LazyColumn with Status Badge',
      lifecycleConsiderations: 'Auto-refresh on foreground resumption',
      offlineSupport: true
    }
  },
  {
    id: 'feat_whatsapp_sharing',
    name: 'WhatsApp Direct Product Deep Link Share',
    description: 'Generates branded WhatsApp share links (/p/:id or /?product=:id) that allow shoppers to share exact products with friends or order directly via WhatsApp chat with the merchant.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['ProductCatalog', 'productWhatsAppLink'],
    requiredPermissions: ['public:read'],
    inputDefinitions: [
      { name: 'productItem', type: 'object', required: true, description: 'Product data (name, code, price, id)' }
    ],
    outputDefinitions: [
      { name: 'whatsAppUrl', type: 'string', required: true, description: 'Pre-filled WhatsApp message URL' }
    ],
    apiMappings: [],
    businessRules: [
      'Pre-fills merchant WhatsApp number from store settings (default 9800000000)',
      'Includes product code, price, and exact URL deep link',
      'Opens WhatsApp app directly using Intent.ACTION_VIEW'
    ],
    assetReferences: ['MessageCircle', 'Copy'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Intent(Intent.ACTION_VIEW, Uri.parse(url)) with package "com.whatsapp"',
      lifecycleConsiderations: 'Catch ActivityNotFoundException if WhatsApp is not installed and open browser',
      offlineSupport: true
    }
  },
  {
    id: 'feat_favourites_wishlist',
    name: 'Personal Wishlist & Favourites',
    description: 'Allows shoppers to heart items into their favourites collection, accessible from the slide menu drawer, with offline persistence.',
    parentHub: 'customer_store',
    pageId: 'page_customer_catalog',
    route: '/store',
    componentRefs: ['useFavourites', 'FavouriteProductOverlay', 'SlideMenuDrawer'],
    requiredPermissions: ['public:read'],
    inputDefinitions: [
      { name: 'productId', type: 'string', required: true, description: 'Product ID to toggle' }
    ],
    outputDefinitions: [
      { name: 'favouriteIds', type: 'array', required: true, description: 'List of favourited product IDs' }
    ],
    apiMappings: [],
    businessRules: [
      'Stored in localStorage under np_favourites_v1',
      'Heart icon toggles filled red state',
      'Provides quick access view inside SlideMenuDrawer under "My Favourites"'
    ],
    assetReferences: ['Heart'],
    dependencies: ['useFavourites'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Room database or DataStore with reactive Flow/LiveData',
      lifecycleConsiderations: 'Sync with customer profile when user registers',
      offlineSupport: true
    }
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // OWNER HUB FEATURES
  // ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'feat_owner_auth',
    name: 'Owner Authentication & Credential Storage',
    description: 'Secure authentication for the boutique owner using ID and bcrypt-hashed password, generating an authenticated server session token.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['OwnerAuthModal', 'OwnerProfileModal'],
    requiredPermissions: ['owner:login'],
    inputDefinitions: [
      { name: 'id', type: 'string', required: true, description: 'Owner identifier' },
      { name: 'password', type: 'string', required: true, description: 'Owner secret password' }
    ],
    outputDefinitions: [
      { name: 'token', type: 'string', required: true, description: 'Session Bearer token' },
      { name: 'role', type: 'string', required: true, description: 'Always "owner"' }
    ],
    apiMappings: [
      {
        method: 'POST',
        path: '/api/auth/login',
        summary: 'Authenticate store owner or manager',
        description: 'Verifies credentials against bcrypt hash and issues server session token.',
        authRequired: false,
        requestBodyFields: [
          { name: 'role', type: 'string', required: true, description: '"owner" or "service"' },
          { name: 'id', type: 'string', required: true, description: 'Account ID' },
          { name: 'password', type: 'string', required: true, description: 'Password or passkey' }
        ],
        responses: [
          { statusCode: 200, description: 'Authenticated successfully; returns session token and role' },
          { statusCode: 401, description: 'Invalid credentials' },
          { statusCode: 429, description: 'Rate limit exceeded (10 failed tries per 10 min)' }
        ]
      }
    ],
    businessRules: [
      'Password verified using bcrypt comparison',
      'Failed attempt limiter locks IP after 10 failed attempts within 10 minutes',
      'Session token valid for 30 days and persisted in HTTP-only cookie + Authorization header',
      'Owner possesses automatic manager privileges'
    ],
    assetReferences: ['Shield', 'Lock', 'KeyRound'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'EncryptedSharedPreferences or Android Keystore for token storage',
      lifecycleConsiderations: 'Attach Bearer token to all OkHttp/Retrofit authorization headers',
      offlineSupport: false
    }
  },
  {
    id: 'feat_staged_publishing',
    name: 'Staged Changes Buffer & Single-Tap Live Publishing',
    description: 'Buffer system allowing the owner to stage product changes, edits, price adjustments, and category updates locally, with a prominent "Publish Now" notice that synchronizes changes to the public catalog.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['OwnerHubPortal', 'StoreHeader', 'StoreContext'],
    requiredPermissions: ['owner:publish'],
    inputDefinitions: [],
    outputDefinitions: [
      { name: 'hasStagedChanges', type: 'boolean', required: true, description: 'True if local changes differ from published catalog' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/groups',
        summary: 'Publish staged product groups to live catalog',
        description: 'Saves updated product catalog to store.json, increments groups version (gv), and broadcasts realtime sync.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Catalog published live' }]
      }
    ],
    businessRules: [
      'Deleted items are automatically captured in the Recycle Bin before being overwritten',
      'Increments shared groups version (gv)',
      'Broadcasts Server-Sent Events / SSE to refresh connected customers in real time'
    ],
    assetReferences: ['Send', 'CheckCircle'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Room database staging table with dirty flags and a "Publish" floating action bar',
      lifecycleConsiderations: 'Confirm before discarding staged changes',
      offlineSupport: true
    }
  },
  {
    id: 'feat_product_crud',
    name: 'Full Product & Group Inventory CRUD',
    description: 'Complete inventory management allowing the owner to create single products, multi-item clothing groups, upload photos, edit descriptions, adjust sizes, and delete items with recycle bin protection.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['AddProductModal', 'AddGroupProductModal', 'EditProductModal', 'DeleteConfirmModal'],
    requiredPermissions: ['owner:write'],
    inputDefinitions: [
      { name: 'name', type: 'string', required: true, description: 'Product title' },
      { name: 'price', type: 'number', required: true, description: 'Normal selling price in NPR' },
      { name: 'salePrice', type: 'number', required: false, description: 'Discounted sale price' },
      { name: 'category', type: 'string', required: true, description: 'Main apparel category' },
      { name: 'subcategory', type: 'string', required: true, description: 'Subcategory identifier' },
      { name: 'gender', type: 'string', required: true, description: '"men", "women", or "kids"' },
      { name: 'sizes', type: 'array', required: true, description: 'Available sizes list' },
      { name: 'images', type: 'array', required: true, description: 'Image URLs or uploaded photos' }
    ],
    outputDefinitions: [
      { name: 'productItem', type: 'object', required: true, description: 'Created/updated product object with assigned unique code' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/groups',
        summary: 'Save product catalog',
        description: 'Persists groups and items to store.json.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Catalog updated' }]
      }
    ],
    businessRules: [
      'Every product automatically gets or preserves a unique product code (e.g. A3F82)',
      'Images are automatically externalized to sha1-named files in data/img/',
      'Deletions automatically create a backup record in data/trash.json and the cloud copy',
      'Prices must be non-negative numbers'
    ],
    assetReferences: ['Plus', 'Edit3', 'Trash2', 'Images'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Master-Detail Flow with image picker via ActivityResultContracts.GetMultipleContents',
      lifecycleConsiderations: 'Compress images before uploading to /api/photos/upload',
      offlineSupport: true
    }
  },
  {
    id: 'feat_category_sales',
    name: 'Category Sale Scheduler & Ambience',
    description: 'Allows owner to select specific categories (e.g. Hoodies, Shoes), set a percentage discount, choose an expiry time, and activate celebratory floating sale ambience chips and banners.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['CategorySaleModal', 'SaleBanner', 'SaleAmbience'],
    requiredPermissions: ['owner:write'],
    inputDefinitions: [
      { name: 'categoryIds', type: 'array', required: true, description: 'Array of category IDs participating in sale' },
      { name: 'percent', type: 'number', required: true, description: 'Percentage off (5% to 90%)' },
      { name: 'hours', type: 'number', required: true, description: 'Duration in hours' }
    ],
    outputDefinitions: [
      { name: 'categorySale', type: 'object', required: true, description: 'Active category sale configuration' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/settings',
        summary: 'Update store settings',
        description: 'Updates categorySale in store settings and triggers realtime broadcast.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Settings saved' }]
      }
    ],
    businessRules: [
      'Sale automatically expires after configured duration',
      'Calculates effective prices across both single products and group items',
      'Renders animated floating chips in the catalog when live'
    ],
    assetReferences: ['Percent', 'Clock'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'TimePickerDialog + Slider or NumberPicker in MaterialAlertDialog',
      lifecycleConsiderations: 'Local countdown timer in UI with server timestamp sync',
      offlineSupport: true
    }
  },
  {
    id: 'feat_storewide_discount',
    name: 'Storewide Percentage Discount Switcher',
    description: 'Quick toggle in slide menu and owner hub allowing instant application of a storewide percentage discount (10%, 20%, 30%, 50%, or custom input).',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['OwnerHubPortal', 'SlideMenuDrawer'],
    requiredPermissions: ['owner:write'],
    inputDefinitions: [
      { name: 'isActive', type: 'boolean', required: true, description: 'Enable/disable store discount' },
      { name: 'discountPercent', type: 'number', required: true, description: 'Percentage discount (1-99)' }
    ],
    outputDefinitions: [
      { name: 'settings', type: 'object', required: true, description: 'Updated store settings' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/settings',
        summary: 'Update discount configuration',
        description: 'Updates isDiscountActive and discountPercent in settings.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Settings saved' }]
      }
    ],
    businessRules: [
      'When active, displays strike-through price and calculated discounted price on all cards',
      'Applies to order confirmation calculations server-side'
    ],
    assetReferences: ['Tag', 'Percent'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'SwitchPreference or Material Switch with segmented button group (10%, 20%, 30%, 50%)',
      lifecycleConsiderations: 'Immediate reactive recalculation of displayed cart totals',
      offlineSupport: true
    }
  },
  {
    id: 'feat_store_customizer',
    name: 'Store Branding & Appearance Customizer',
    description: 'Enables owner to customize shop name, boutique brand color, custom typography font, shop logo, WhatsApp phone number, location, and contact email.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['StoreCustomizerModal', 'ShopName'],
    requiredPermissions: ['owner:write'],
    inputDefinitions: [
      { name: 'shopName', type: 'string', required: true, description: 'Boutique name' },
      { name: 'shopNameColor', type: 'string', required: false, description: 'Hex color for shop title' },
      { name: 'shopNameFont', type: 'string', required: false, description: 'Selected font family preset' },
      { name: 'phone', type: 'string', required: true, description: 'Store primary phone' },
      { name: 'whatsapp', type: 'string', required: true, description: 'Store WhatsApp contact' },
      { name: 'location', type: 'string', required: true, description: 'Physical store location in Nepal' }
    ],
    outputDefinitions: [
      { name: 'settings', type: 'object', required: true, description: 'Updated store settings' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/settings',
        summary: 'Save store branding settings',
        description: 'Persists branding, colors, and contact info to store.json.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Settings saved' }]
      }
    ],
    businessRules: [
      'Sanitizes brand name and strips any injection or script tags',
      'Updates header across all connected customer clients via SSE broadcast',
      'Passwords and private keys are never sent in response'
    ],
    assetReferences: ['Edit3', 'ShopName'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'PreferenceScreen with ColorPickerDialog and ImagePicker for Logo',
      lifecycleConsiderations: 'Dynamic theme recoloring using Dynamic Colors (Material You) or app theme overlay',
      offlineSupport: true
    }
  },
  {
    id: 'feat_home_theme_background',
    name: 'Home Theme Background Selector',
    description: 'Allows owner to pick from 8 preset boutique themes (Tokyo Night, Sakura Bloom, Kathmandu Morning, Himalayan Sunset, Minimal Mono, Emerald Boutique, Velvet Gold, Ocean Breeze).',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['HomeThemeModal', 'HomeThemeBackground'],
    requiredPermissions: ['owner:write'],
    inputDefinitions: [
      { name: 'themeId', type: 'string', required: true, description: 'Preset theme ID' }
    ],
    outputDefinitions: [
      { name: 'homeTheme', type: 'object', required: true, description: 'Updated theme background data' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/settings',
        summary: 'Save selected home theme',
        description: 'Updates activeHomeThemeId in settings.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Theme saved' }]
      }
    ],
    businessRules: [
      'Theme displays on the Welcome Gateway screen for all visitors',
      'Each theme has high-resolution artwork and coordinated palette'
    ],
    assetReferences: ['Sun', 'Images'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Horizontal RecyclerView with card previews and checkmark overlay',
      lifecycleConsiderations: 'Cache theme background drawables locally',
      offlineSupport: true
    }
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // MANAGER / DELIVERY HUB FEATURES
  // ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'feat_delivery_manager_hub',
    name: 'Delivery Order Pipeline & Kanban Columns',
    description: 'Logistics management dashboard with 4 columns: Pending, Confirmed, Shipped, Cancelled. Delivery clerks can change status, view items, see delivery address, and trigger WhatsApp dispatch.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal'],
    requiredPermissions: ['service:read', 'service:write'],
    inputDefinitions: [
      { name: 'orderId', type: 'string', required: true, description: 'Order ID to update' },
      { name: 'nextStatus', type: 'string', required: true, description: '"pending" | "confirmed" | "shipped" | "cancelled"' }
    ],
    outputDefinitions: [
      { name: 'updatedOrder', type: 'object', required: true, description: 'Order with updated status and timestamp' }
    ],
    apiMappings: [
      {
        method: 'POST',
        path: '/api/orders',
        summary: 'Update order fulfillment status',
        description: 'Changes order status and dispatches push notification to customer.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Order status updated' }]
      }
    ],
    businessRules: [
      'Accessible to Owner and Delivery Manager accounts',
      'Transitioning to "shipped" records delivery timestamp',
      'Dispatches Web Push notification if customer enabled notifications',
      'Can filter by customer name, phone, order number, or passkey token'
    ],
    assetReferences: ['Truck', 'Package', 'CheckCircle'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'ViewPager2 with TabLayout for 4 status tabs or drag-and-drop Kanban Board',
      lifecycleConsiderations: 'Implement pull-to-refresh and SSE event receiver for new order sound alerts',
      offlineSupport: true
    }
  },
  {
    id: 'feat_driver_phone_management',
    name: 'Driver Phone Directory & WhatsApp Dispatch Generator',
    description: 'Allows managers to manage active delivery drivers (add/remove 10-digit Nepal numbers starting with 97/98), mark the default driver with a star, and tap one button to generate a complete driver dispatch message in WhatsApp.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal', 'SlideMenuDrawer'],
    requiredPermissions: ['service:write'],
    inputDefinitions: [
      { name: 'driverPhone', type: 'string', required: true, description: '10-digit Nepal phone number', validationRules: ['/^(97|98)\\d{8}$/'] }
    ],
    outputDefinitions: [
      { name: 'driverPhones', type: 'array', required: true, description: 'List of registered driver phones' }
    ],
    apiMappings: [
      {
        method: 'PUT',
        path: '/api/settings',
        summary: 'Save driver phone directory',
        description: 'Persists driverPhones and defaultDeliveryPhone in settings.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Settings saved' }]
      }
    ],
    businessRules: [
      'Phone numbers strictly validated for Nepal mobile numbers (10 digits starting with 97 or 98)',
      'Star icon sets the default dispatch driver for single-click WhatsApp dispatch',
      'Generates formatted dispatch text: Customer name, phone, full address, product details, size, and passkey token'
    ],
    assetReferences: ['Truck', 'Star', 'Trash2', 'Plus'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'ChipGroup or ListAdapter with Star toggle and Swipe-to-delete',
      lifecycleConsiderations: 'Quick launch Intent for WhatsApp with pre-filled message text',
      offlineSupport: true
    }
  },
  {
    id: 'feat_manager_product_lookup',
    name: 'Barcode & Product Code Quick Lookup',
    description: 'Fast barcode / product code lookup tool in the Delivery Hub allowing managers to enter any product code (e.g. A3F82) and immediately view its title, price, photos, and current stock status.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['ManagerProductLookup'],
    requiredPermissions: ['service:read'],
    inputDefinitions: [
      { name: 'code', type: 'string', required: true, description: 'Product code to search' }
    ],
    outputDefinitions: [
      { name: 'product', type: 'object', required: false, description: 'Matched product item or null' }
    ],
    apiMappings: [],
    businessRules: [
      'Case-insensitive comparison against unique product codes',
      'Displays instant preview card with photo, price, and category'
    ],
    assetReferences: ['Search', 'Tag'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'ZXing Android Embedded or Google ML Kit Barcode Scanning for camera-based scanning',
      lifecycleConsiderations: 'Allow both camera barcode scan and manual keyboard entry',
      offlineSupport: true
    }
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // OPERATIONS CENTER & SELF-HEALING FEATURES
  // ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'feat_operations_center',
    name: 'Operations Center & Health Monitors',
    description: 'Comprehensive health and monitoring dashboard displaying 11 system indicators (Server Uptime, Memory, Disk Space, Cloud Mirror, Backups, Email Queue, Boot Guard Safe Mode, Sentinel, Data Files, Bug Watcher), live pulse, and live event log.',
    parentHub: 'operations_center',
    pageId: 'page_operations_center',
    route: '/ops',
    componentRefs: ['OperationsCenterModal'],
    requiredPermissions: ['owner:ops'],
    inputDefinitions: [],
    outputDefinitions: [
      { name: 'healthStatus', type: 'object', required: true, description: '11 headline health indicator statuses' },
      { name: 'liveEvents', type: 'array', required: true, description: 'Live chronological stream of automated agent checks' }
    ],
    apiMappings: [
      {
        method: 'GET',
        path: '/api/ops/center',
        summary: 'Fetch full operations center health overview',
        description: 'Returns health checks, agents summary, email status, and backup status.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Operations center data payload' }]
      },
      {
        method: 'GET',
        path: '/api/ops/live',
        summary: 'Stream recent operational events',
        description: 'Returns live check, repair, and alert events since sequence number.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Events array' }]
      }
    ],
    businessRules: [
      'Polls every 3 seconds while modal is open',
      'Safe mode indicator alerts when server experienced abnormal restart loop',
      'Agents totals display count of automatic fixes completed so far'
    ],
    assetReferences: ['Activity', 'HardDrive', 'Database', 'Mail', 'Bot', 'Cloud'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'SwipeRefreshLayout + Dashboard Card Grid with colored Status Indicators (green/amber/red)',
      lifecycleConsiderations: 'Pause polling when app moves to background',
      offlineSupport: false
    }
  },
  {
    id: 'feat_recycle_bin',
    name: 'Recycle Bin with One-Click Recover & Type-DELETE Purge',
    description: 'Safeguard system where deleted products, groups, or whole catalogs are preserved in data/trash.json and the cloud copy before removal. Allows one-click additive recovery (zero duplicates) or permanent deletion requiring typing "DELETE".',
    parentHub: 'operations_center',
    pageId: 'page_operations_center',
    route: '/ops',
    componentRefs: ['OperationsCenterModal', 'createTrash'],
    requiredPermissions: ['owner:trash'],
    inputDefinitions: [
      { name: 'action', type: 'string', required: true, description: '"recover" or "purge"' },
      { name: 'trashId', type: 'string', required: true, description: 'Unique trash entry ID' },
      { name: 'confirmation', type: 'string', required: false, description: 'Must equal "DELETE" for purge action' }
    ],
    outputDefinitions: [
      { name: 'items', type: 'array', required: true, description: 'List of deleted items available for recovery' }
    ],
    apiMappings: [
      {
        method: 'GET',
        path: '/api/ops/trash',
        summary: 'List recycle bin items',
        description: 'Fetches deleted items awaiting recovery or purging.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Trash items list' }]
      },
      {
        method: 'POST',
        path: '/api/ops/trash/:id/recover',
        summary: 'Recover deleted item back into shop catalog',
        description: 'Restores product, group, or catalog into live inventory additively without overwriting existing data.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Item recovered' }]
      },
      {
        method: 'POST',
        path: '/api/ops/trash/:id/purge',
        summary: 'Delete item forever from recycle bin',
        description: 'Permanently erases item content locally and in the cloud copy. Requires confirm="DELETE".',
        authRequired: true,
        requiredRole: 'owner',
        requestBodyFields: [
          { name: 'confirm', type: 'string', required: true, description: 'Must be "DELETE"' }
        ],
        responses: [
          { statusCode: 200, description: 'Item purged forever' },
          { statusCode: 400, description: 'Confirmation word was not DELETE' }
        ]
      }
    ],
    businessRules: [
      'Nothing in the recycle bin is ever emptied automatically',
      'Photo files referenced by trash items are protected from disk cleanup',
      'The Recycle Bin Guard agent keeps the cloud copy in sync and rebuilds after disk wipe',
      'Purging requires typing DELETE in capital letters'
    ],
    assetReferences: ['Trash2', 'RotateCcw'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Item list with Recover Button + Confirm Dialog with required "DELETE" text validation',
      lifecycleConsiderations: 'Show clear confirmation banner after successful recovery',
      offlineSupport: false
    }
  },
  {
    id: 'feat_repair_agents',
    name: 'Autonomous Self-Healing Repair Agents',
    description: 'Suite of 8 automated background agents: Data File Repair, Cache/Temp Cleaner, Login Sentinel, Problem Solver, Safe Mode Keeper, Photo Repair, Cloud Sync Repair, Backup Repair, Email Repair, and Recycle Bin Guard.',
    parentHub: 'operations_center',
    pageId: 'page_operations_center',
    route: '/ops',
    componentRefs: ['OperationsCenterModal', 'buildRepairAgents'],
    requiredPermissions: ['owner:ops'],
    inputDefinitions: [],
    outputDefinitions: [
      { name: 'agents', type: 'array', required: true, description: 'Status and stats for all 8 agents' }
    ],
    apiMappings: [
      {
        method: 'GET',
        path: '/api/ops/repair',
        summary: 'Get repair agent statuses',
        description: 'Returns checks, fixes, and current status for each self-healing agent.',
        authRequired: true,
        requiredRole: 'owner',
        responses: [{ statusCode: 200, description: 'Agent list payload' }]
      }
    ],
    businessRules: [
      'Agents run on automated timers between 20 seconds and 10 minutes',
      'Problem Solver wakes stuck agents and diagnoses persistent errors',
      'Safe Mode Keeper terminates false safe mode within 45 seconds when no real crash occurred',
      'All agents only execute SAFE/READ operations and never delete shop records'
    ],
    assetReferences: ['Bot', 'Wrench', 'Shield', 'Bug'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'Expandable card list showing agent name, duty, status badge, and check counter',
      lifecycleConsiderations: 'Highlight agents in "needs-owner" state with notification dot',
      offlineSupport: false
    }
  }
];
