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
    description: 'Shows the customer their active and historical orders, current fulfillment status (Pending, Accepted/Packing, Out for Delivery, Completed, Rejected, Cancelled, Returned), unique passkey tokens, and allows self-cancellation within 24 hours.',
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
    description: 'Logistics management dashboard covering the full fulfillment lifecycle: Pending → Accepted (Packing) → Out for Delivery → Completed (plus Rejected/Stock-Hold, Cancelled, and Returned). Managers can verify items, add notes, message customers, assign drivers, upload proof photos, and track live deliveries.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal', 'OrderManagementModal'],
    requiredPermissions: ['service:read', 'service:write'],
    inputDefinitions: [
      { name: 'orderId', type: 'string', required: true, description: 'Order ID to update' },
      { name: 'action', type: 'string', required: true, description: '"accept" | "packing" | "reject" | "out_for_delivery" | "completed" | "returned"' },
      { name: 'by', type: 'string', required: false, description: 'Short manager name recorded in order activity logs' }
    ],
    outputDefinitions: [
      { name: 'updatedOrder', type: 'object', required: true, description: 'Order with updated status, packing flag, and timestamps' }
    ],
    apiMappings: [
      {
        method: 'GET',
        path: '/api/v1/integration/orders',
        summary: 'List visible orders for fulfillment',
        description: 'Returns orders formatted for Manager and Owner apps with tracking state, packing marker, and customer photo version.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Orders list' }]
      },
      {
        method: 'POST',
        path: '/api/v1/integration/orders/:id/action',
        summary: 'Transition order fulfillment status',
        description: 'Runs a validated order transition (accept, packing, out_for_delivery, completed, reject, returned) and notifies the customer.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Order status updated' }, { statusCode: 409, description: 'Invalid transition' }]
      },
      {
        method: 'GET',
        path: '/api/v1/integration/orders-activity',
        summary: 'Fetch order activity timeline',
        description: 'Lists recent actions performed by managers and drivers across orders.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Activity list' }]
      },
      {
        method: 'GET',
        path: '/api/v1/integration/day-summary',
        summary: 'Fetch Nepal-day fulfillment summary',
        description: 'Returns live counts of waiting, packing, out-for-delivery, completed, and rejected/cancelled orders.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Day summary counters' }]
      },
      {
        method: 'POST',
        path: '/api/orders',
        summary: 'Update order fulfillment status (web portal)',
        description: 'Changes order status and dispatches push notification to customer.',
        authRequired: true,
        requiredRole: ['owner', 'service'],
        responses: [{ statusCode: 200, description: 'Order status updated' }]
      }
    ],
    businessRules: [
      'Accessible to Owner and Delivery Manager sessions or int_ API keys',
      'Status flow: pending → accepted (packing marker) → out_for_delivery → completed (or rejected / cancelled / returned)',
      'Dispatches Web Push notification if customer enabled notifications',
      'Can filter by customer name, phone, order number, or passkey token'
    ],
    assetReferences: ['Truck', 'Package', 'CheckCircle'],
    dependencies: ['useStore'],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: {
      suggestedComponent: 'ViewPager2 with TabLayout for status tabs and pull-to-refresh',
      lifecycleConsiderations: 'Use /api/v1/integration/whoami before unlocking Manager Hub; subscribe to SSE stream for real-time updates',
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
  },
  // ─────────────────────────────────────────────────────────────────────────────
  // MANAGER & DRIVER INTEGRATION API FEATURES (v2.0)
  // ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'feat_manager_key_whoami',
    name: 'API Key Verification & Hub Discovery (whoami)',
    description: 'Lightweight endpoint used by Manager/Owner native apps to verify an int_ API key or session token and determine unlocked hubs without fetching the full catalog.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['AndroidIntegrationModal'],
    requiredPermissions: ['service:read'],
    inputDefinitions: [],
    outputDefinitions: [
      { name: 'role', type: 'string', required: true, description: '"owner" | "service"' },
      { name: 'via', type: 'string', required: true, description: '"key" | "sign-in"' },
      { name: 'hubs', type: 'array', required: true, description: 'List of unlocked hubs' }
    ],
    apiMappings: [
      { method: 'GET', path: '/api/v1/integration/whoami', summary: 'Verify API key or staff session', description: 'Returns role, keyName, expiry, siteName, and hubs.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Valid key/session' }, { statusCode: 401, description: 'Invalid or customer-only credential' }] }
    ],
    businessRules: ['Rejects customer sessions and revoked/expired keys with 401', 'Supports both X-Integration-Key and Authorization: Bearer headers'],
    assetReferences: ['KeyRound', 'Shield'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Splash / login key verifier via OkHttp interceptor', lifecycleConsiderations: 'Run on app start before opening hub screens', offlineSupport: false }
  },
  {
    id: 'feat_manager_live_tracking',
    name: 'Live Delivery GPS Tracking & Route ETA',
    description: 'Allows managers and assigned drivers to publish live GPS coordinates, stop sharing, and fetch computed road routes and ETA for out-for-delivery orders.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['ManagerLiveTrackPanel', 'TrackingMap'],
    requiredPermissions: ['service:read', 'service:write'],
    inputDefinitions: [{ name: 'id', type: 'string', required: true, description: 'Order ID' }],
    outputDefinitions: [{ name: 'tracking', type: 'object', required: true, description: 'Live route line, distance, and ETA' }],
    apiMappings: [
      { method: 'POST', path: '/api/v1/integration/orders/:id/track', summary: 'Publish manager live GPS point', description: 'Updates active route position for an out_for_delivery order.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'DELETE', path: '/api/v1/integration/orders/:id/track', summary: 'Stop live GPS tracking', description: 'Clears live tracking position for an order.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Stopped' }] },
      { method: 'GET', path: '/api/v1/integration/orders/:id/tracking', summary: 'Read live tracking state', description: 'Returns route line, distance, and status text.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Tracking state' }] }
    ],
    businessRules: ['Live coordinates cleared automatically once order completes, cancels, or returns'],
    assetReferences: ['MapPin', 'Navigation'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'FusedLocationProviderClient foreground service', lifecycleConsiderations: 'Stop location updates when order completes', offlineSupport: false }
  },
  {
    id: 'feat_manager_proof_notes_messages',
    name: 'Delivery Proof Photos, Order Notes & Customer Messages',
    description: 'Supports uploading/viewing delivery proof photos, managing internal staff notes per order, and messaging registered customers directly from an order.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal', 'DirectMessageModal'],
    requiredPermissions: ['service:read', 'service:write'],
    inputDefinitions: [{ name: 'text', type: 'string', required: false, description: 'Note or message text (max 300 chars)' }],
    outputDefinitions: [{ name: 'notes', type: 'array', required: false, description: 'Order notes list' }],
    apiMappings: [
      { method: 'GET', path: '/api/v1/integration/orders/:id/proof', summary: 'Get delivery proof photo', description: 'Returns proof image and metadata.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Proof photo' }] },
      { method: 'POST', path: '/api/v1/integration/orders/:id/proof', summary: 'Upload delivery proof photo', description: 'Stores proof photo with timestamp and actor name.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Saved' }] },
      { method: 'GET', path: '/api/v1/integration/orders/:id/notes', summary: 'List order notes', description: 'Returns internal staff notes newest-first.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Notes array' }] },
      { method: 'POST', path: '/api/v1/integration/orders/:id/notes', summary: 'Add order note', description: 'Appends an internal note (max 300 chars).', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Note saved' }] },
      { method: 'POST', path: '/api/v1/integration/orders/:id/message', summary: 'Message customer on order', description: 'Sends a message to the order customer account.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Sent' }] }
    ],
    businessRules: ['Order notes and customer messages capped at 300 characters', 'Actor short name is sanitized and logged in order activity'],
    assetReferences: ['Camera', 'MessageSquare', 'FileText'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'CameraX capture + Retrofit uploader', lifecycleConsiderations: 'Compress proof photos before upload', offlineSupport: false }
  },
  {
    id: 'feat_manager_driver_accounts',
    name: 'Delivery Driver Accounts & Dedicated Driver App API',
    description: 'Create, edit, reset login codes for, assign, and remove delivery driver accounts backed by short numeric PIN codes isolated strictly to /api/v1/driver/* routes.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal'],
    requiredPermissions: ['service:read', 'service:write'],
    inputDefinitions: [{ name: 'driverId', type: 'string', required: false, description: 'Target driver ID' }],
    outputDefinitions: [{ name: 'drivers', type: 'array', required: true, description: 'Active driver accounts' }],
    apiMappings: [
      { method: 'GET', path: '/api/v1/integration/drivers', summary: 'List drivers', description: 'Returns active driver accounts and PIN digit length.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Drivers list' }] },
      { method: 'POST', path: '/api/v1/integration/drivers', summary: 'Create driver', description: 'Creates driver account and returns one-time login code.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Driver created' }] },
      { method: 'PATCH', path: '/api/v1/integration/drivers/:id', summary: 'Update driver', description: 'Updates driver name, phone, or assigned districts.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'POST', path: '/api/v1/integration/drivers/:id/reset-code', summary: 'Reset driver code', description: 'Generates a new one-time login code for the driver.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Code reset' }] },
      { method: 'DELETE', path: '/api/v1/integration/drivers/:id', summary: 'Delete driver', description: 'Removes driver account and invalidates its login code.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Deleted' }] },
      { method: 'POST', path: '/api/v1/integration/orders/:id/assign-driver', summary: 'Assign driver to order', description: 'Assigns or clears a driver on packing/out_for_delivery orders.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Assigned' }] },
      { method: 'POST', path: '/api/v1/driver/login', summary: 'Driver login', description: 'Authenticates driver using short numeric code.', authRequired: false, responses: [{ statusCode: 200, description: 'Driver authenticated' }] },
      { method: 'GET', path: '/api/v1/driver/orders', summary: 'List driver orders', description: 'Lists orders assigned or available to the signed-in driver.', authRequired: true, responses: [{ statusCode: 200, description: 'Orders list' }] },
      { method: 'POST', path: '/api/v1/driver/orders/:id/action', summary: 'Driver status update', description: 'Allows driver to set out_for_delivery or completed.', authRequired: true, responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'POST', path: '/api/v1/driver/orders/:id/track', summary: 'Publish driver live GPS', description: 'Updates live tracking coordinates for assigned order.', authRequired: true, responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'DELETE', path: '/api/v1/driver/orders/:id/track', summary: 'Stop driver live GPS', description: 'Stops tracking on assigned order.', authRequired: true, responses: [{ statusCode: 200, description: 'Stopped' }] },
      { method: 'GET', path: '/api/v1/driver/orders/:id/tracking', summary: 'Get driver tracking view', description: 'Returns route line and ETA for driver.', authRequired: true, responses: [{ statusCode: 200, description: 'Tracking state' }] },
      { method: 'POST', path: '/api/v1/driver/orders/:id/ask-location', summary: 'Ask customer for location', description: 'Sends a cooldown-limited location request prompt to the customer.', authRequired: true, responses: [{ statusCode: 200, description: 'Requested' }] },
      { method: 'POST', path: '/api/v1/driver/orders/:id/proof', summary: 'Upload driver delivery proof', description: 'Uploads delivery proof photo from the driver app.', authRequired: true, responses: [{ statusCode: 200, description: 'Saved' }] }
    ],
    businessRules: ['Driver PIN codes are strictly isolated to /api/v1/driver/* and never grant Manager or Owner API access'],
    assetReferences: ['Truck', 'UserCheck', 'KeyRound'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Dedicated Driver Flavor/App sharing tracking module', lifecycleConsiderations: 'Store driver token securely in EncryptedSharedPreferences', offlineSupport: false }
  },
  {
    id: 'feat_manager_stock_and_ai',
    name: 'Stock Holds, Restocking & AI Catalog Helpers',
    description: 'Allows managers and owners to mark order items out of stock, restock products with optional quantities (1–999), release waiting orders, and call AI classification and size-chart helpers.',
    parentHub: 'manager_hub',
    pageId: 'page_manager_hub',
    route: '/service',
    componentRefs: ['CustomerServicePortal', 'SmartSizeChartField'],
    requiredPermissions: ['service:write'],
    inputDefinitions: [{ name: 'productId', type: 'string', required: false, description: 'Product ID to restock' }],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation success flag' }],
    apiMappings: [
      { method: 'POST', path: '/api/stock/out-of-stock', summary: 'Mark item out of stock', description: 'Places open order on stock hold.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Held' }] },
      { method: 'POST', path: '/api/stock/restock', summary: 'Restock product', description: 'Restores product stock with optional 1–999 quantity.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Restocked' }] },
      { method: 'POST', path: '/api/stock/restock-orders', summary: 'Release waiting orders', description: 'Restores stock-held orders to active queue.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Released' }] },
      { method: 'POST', path: '/api/ai-classify-product', summary: 'AI product classifier', description: 'Classifies product category and attributes with Gemini.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Classified' }] },
      { method: 'POST', path: '/api/ai-infer-size-chart', summary: 'AI size chart generator', description: 'Generates structured size chart rows with Gemini.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Generated' }] }
    ],
    businessRules: ['AI routes apply server-side rate limiting and active Gemini models'],
    assetReferences: ['PackageCheck', 'Sparkles'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Stock hold badge + 1-tap restock sheet', lifecycleConsiderations: 'Handle 429 rate-limit feedback cleanly', offlineSupport: false }
  },
  {
    id: 'feat_owner_integration_suite',
    name: 'Owner Mobile Integration API (Analytics, Catalog, Keys & Audit)',
    description: 'Owner-only REST endpoints powering native Owner Hub apps: dashboard overview, Nepal-time sales trends, daily report, customer insights, staff performance, product CRUD & photo uploads, shop settings, staff key management, and audit logs.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['OwnerHubPortal', 'AndroidIntegrationModal'],
    requiredPermissions: ['owner:read', 'owner:write'],
    inputDefinitions: [],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation result' }],
    apiMappings: [
      { method: 'GET', path: '/api/v1/integration/overview', summary: 'Owner dashboard overview', description: 'Sales, inventory, order, and online customer summary.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Overview' }] },
      { method: 'GET', path: '/api/v1/integration/sales-trend', summary: 'Sales trend series', description: '7, 14, or 30-day Nepal-time sales and top sellers.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Trend' }] },
      { method: 'GET', path: '/api/v1/integration/daily-report', summary: 'Daily owner report', description: 'Today vs yesterday comparison and stock-out list.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Daily report' }] },
      { method: 'GET', path: '/api/v1/integration/staff-performance', summary: 'Staff performance', description: 'Manager activity and live location summary.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Staff metrics' }] },
      { method: 'GET', path: '/api/v1/integration/customer-insights', summary: 'Customer insights', description: 'Repeat buyer and district analytics.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Insights' }] },
      { method: 'GET', path: '/api/v1/integration/customers', summary: 'List customers', description: 'Registered customer records.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Customers' }] },
      { method: 'GET', path: '/api/v1/integration/products', summary: 'List products', description: 'Catalog items for owner app.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Products' }] },
      { method: 'POST', path: '/api/v1/integration/products', summary: 'Create product', description: 'Adds product and assigns code/slug.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Created' }] },
      { method: 'PATCH', path: '/api/v1/integration/products/:id', summary: 'Update product', description: 'Updates product fields.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'DELETE', path: '/api/v1/integration/products/:id', summary: 'Delete product', description: 'Safely archives deleted product in recycle bin.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Deleted' }] },
      { method: 'POST', path: '/api/v1/integration/products/:id/photo', summary: 'Upload product photo', description: 'Attaches a validated photo to a product.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Uploaded' }] },
      { method: 'GET', path: '/api/v1/integration/groups', summary: 'List groups', description: 'Returns catalog groups and categories.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Groups' }] },
      { method: 'GET', path: '/api/v1/integration/shop', summary: 'Get shop settings', description: 'Reads shop info summary.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Shop info' }] },
      { method: 'PATCH', path: '/api/v1/integration/shop', summary: 'Patch shop settings', description: 'Updates allowed shop settings.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'GET', path: '/api/v1/integration/staff-keys', summary: 'List shop keys', description: 'Lists shop-scoped integration keys without hashes.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Keys' }] },
      { method: 'POST', path: '/api/v1/integration/staff-keys', summary: 'Create manager key', description: 'Creates a Manager (service) API key (5-minute cooldown).', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Created' }] },
      { method: 'DELETE', path: '/api/v1/integration/staff-keys/:id', summary: 'Revoke manager key', description: 'Revokes a Manager API key.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Revoked' }] },
      { method: 'GET', path: '/api/v1/integration/tokens', summary: 'List tokens (browser session only)', description: 'Lists integration tokens for real owner session.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Tokens' }] },
      { method: 'POST', path: '/api/v1/integration/tokens', summary: 'Create token (browser session only)', description: 'Issues owner or manager API key.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Created' }] },
      { method: 'DELETE', path: '/api/v1/integration/tokens/:id', summary: 'Revoke token (browser session only)', description: 'Revokes integration token.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Revoked' }] },
      { method: 'GET', path: '/api/v1/integration/audit', summary: 'Read audit log', description: 'Returns last 500 integration API audit entries.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Audit logs' }] },
      { method: 'GET', path: '/api/v1/integration/live', summary: 'Live code scan', description: 'Reads live routes, components, and data shapes.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Live scan' }] },
      { method: 'GET', path: '/api/v1/integration/manifest', summary: 'Discovery manifest', description: 'Returns v2.0.0 integration manifest.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Manifest' }] },
      { method: 'GET', path: '/api/v1/integration/features', summary: 'Feature registry', description: 'Returns documented + auto-discovered features.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Features' }] },
      { method: 'GET', path: '/api/v1/integration/pages', summary: 'Pages catalog', description: 'Returns discovered pages.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Pages' }] },
      { method: 'GET', path: '/api/v1/integration/components', summary: 'Components catalog', description: 'Returns documented + auto-discovered components.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Components' }] },
      { method: 'GET', path: '/api/v1/integration/workflows', summary: 'Business workflows', description: 'Returns step-by-step workflows.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Workflows' }] },
      { method: 'GET', path: '/api/v1/integration/permissions', summary: 'Role permissions matrix', description: 'Returns role definitions and actions map.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Permissions' }] },
      { method: 'GET', path: '/api/v1/integration/assets', summary: 'Design tokens & assets', description: 'Returns theme presets and live brand assets.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Assets' }] },
      { method: 'GET', path: '/api/v1/integration/schema', summary: 'Entity schemas & live fields', description: 'Returns entity schemas plus live data field shapes.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Schemas' }] },
      { method: 'GET', path: '/api/v1/integration/completeness', summary: 'Completeness report', description: 'Returns live discovery and documentation metrics.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Report' }] },
      { method: 'POST', path: '/api/v1/integration/diff', summary: 'Manifest checksum diff', description: 'Detects drift since client last synced.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Diff report' }] },
      { method: 'GET', path: '/api/v1/openapi.json', summary: 'OpenAPI 3.0.3 spec', description: 'Returns dynamic OpenAPI 3.0.3 spec merging static v2.0.0 docs with live auto-discovered routes.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'OpenAPI JSON document' }] }
    ],
    businessRules: ['All /tokens routes strictly require a real interactive Owner browser session (never an API key)', 'All manager (service) keys are strictly blocked from owner-only endpoints'],
    assetReferences: ['BarChart3', 'KeyRound', 'Shield'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Owner dashboard tabs consuming /overview, /sales-trend, and /daily-report', lifecycleConsiderations: 'Never embed owner API keys inside APKs shared with staff', offlineSupport: false }
  },
  {
    id: 'feat_owner_security_and_customers',
    name: 'Owner Security Codes, Customer Moderation & Feedback',
    description: 'Owner-only controls for one-time device approval backup codes, live/registered customer lists, blacklist management, review moderation, problem reports, category/product deletion safety checks, and SEO audits.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['OwnerHubPortal', 'ActiveCustomersModal', 'OwnerApprovalPanel'],
    requiredPermissions: ['owner:read', 'owner:write'],
    inputDefinitions: [],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation result' }],
    apiMappings: [
      { method: 'GET', path: '/api/auth/owner-backup-codes', summary: 'Check owner backup codes status', description: 'Returns remaining count of owner device-approval backup codes (never plaintext).', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backup code status' }] },
      { method: 'POST', path: '/api/auth/owner-backup-codes', summary: 'Generate new owner backup codes', description: 'Issues a fresh set of one-time owner recovery codes.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Generated backup codes (shown once)' }] },
      { method: 'GET', path: '/api/owner/customers', summary: 'List registered customers & metadata', description: 'Returns customer directory for owner management.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Customers list' }] },
      { method: 'GET', path: '/api/owner/customers-live', summary: 'List live online customers', description: 'Returns real-time active customer presence.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Live presence list' }] },
      { method: 'POST', path: '/api/owner/blacklist', summary: 'Blacklist customer/device', description: 'Blocks abusive account or device from shop access.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Blacklisted' }] },
      { method: 'POST', path: '/api/owner/unblacklist', summary: 'Remove blacklist entry', description: 'Restores previously blocked customer or device.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Unblacklisted' }] },
      { method: 'GET', path: '/api/owner/feedback', summary: 'List all customer product reviews', description: 'Returns visible and hidden reviews for moderation.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Feedback list' }] },
      { method: 'POST', path: '/api/owner/feedback/:id/hide', summary: 'Hide or unhide review', description: 'Toggles public visibility of a customer review.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Review updated' }] },
      { method: 'GET', path: '/api/reports', summary: 'List customer problem reports', description: 'Returns submitted problem reports for review.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Reports list' }] },
      { method: 'POST', path: '/api/categories/verify-remove', summary: 'Verify safe category removal', description: 'Checks dependent products/orders before deleting a category.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Verification result' }] },
      { method: 'POST', path: '/api/products/verify-delete', summary: 'Verify safe product deletion', description: 'Checks open orders referencing a product before removal.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Verification result' }] },
      { method: 'GET', path: '/api/owner/seo/audit', summary: 'Run Google & AI SEO audit', description: 'Inspects metadata, sitemap, merchant feed, and structured data health.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'SEO audit report' }] }
    ],
    businessRules: ['All endpoints strictly require Owner authentication'],
    assetReferences: ['Shield', 'Users', 'Search'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Owner moderation & security settings screens', lifecycleConsiderations: 'Never cache raw backup codes on disk', offlineSupport: false }
  },
  {
    id: 'feat_owner_promos_push_trends',
    name: 'Owner Promo Codes, Push Broadcasts & AI Trends',
    description: 'Manage discount promo codes, inspect push notification stats/keys, send sale broadcast pushes, and fetch Gemini-powered Nepal fashion trends.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['PromoCodesModal', 'NepalTrendsModal', 'OwnerHubPortal'],
    requiredPermissions: ['owner:read', 'owner:write'],
    inputDefinitions: [],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation result' }],
    apiMappings: [
      { method: 'GET', path: '/api/promos', summary: 'List promo codes', description: 'Returns all promo codes and usage metrics.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Promos list' }] },
      { method: 'POST', path: '/api/promos', summary: 'Create promo code', description: 'Creates a new discount promo code.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Created' }] },
      { method: 'PUT', path: '/api/promos/:id', summary: 'Update promo code', description: 'Edits an existing promo code.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Updated' }] },
      { method: 'DELETE', path: '/api/promos/:id', summary: 'Delete promo code', description: 'Deletes a promo code.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Deleted' }] },
      { method: 'GET', path: '/api/owner/push-keys', summary: 'Check Web Push key status', description: 'Reports public key / readiness status without exposing private keys.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Push key status' }] },
      { method: 'GET', path: '/api/owner/push/stats', summary: 'Get push subscriber stats', description: 'Returns subscriber device counts.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Push stats' }] },
      { method: 'POST', path: '/api/owner/push/sale-broadcast', summary: 'Broadcast sale push notification', description: 'Sends a sale announcement push to subscribed customers.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Broadcast queued' }] },
      { method: 'POST', path: '/api/owner/nepal-trends', summary: 'Fetch AI Nepal fashion trends', description: 'Uses active Gemini models to suggest seasonal Nepal apparel trends.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Trend insights' }] }
    ],
    businessRules: ['Private VAPID keys are never returned', 'AI trend calls apply per-owner rate limits'],
    assetReferences: ['Tag', 'Bell', 'Sparkles'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Promo CRUD & sale broadcast dialog', lifecycleConsiderations: 'Confirm before sending shop-wide push broadcasts', offlineSupport: false }
  },
  {
    id: 'feat_owner_sales_mail_backup_restore',
    name: 'Owner Sales Ledger, Email Connect, Backups & Reset/Restore',
    description: 'Owner-only financial ledger/reset, owner backup downloads/email/people-restore, Gmail/SMTP connect verification flow, and guarded full reset/chunked restore APIs.',
    parentHub: 'owner_hub',
    pageId: 'page_owner_hub',
    route: '/owner',
    componentRefs: ['SalesInsightsModal', 'SalesResetModal', 'OwnerHubPortal'],
    requiredPermissions: ['owner:read', 'owner:write'],
    inputDefinitions: [],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation result' }],
    apiMappings: [
      { method: 'GET', path: '/api/sales/ledger', summary: 'Read sales ledger', description: 'Returns historical completed sales ledger entries.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Ledger entries' }] },
      { method: 'POST', path: '/api/sales/reset', summary: 'Reset sales reporting baseline', description: 'Advances salesResetAt to start a fresh reporting period.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Sales period reset' }] },
      { method: 'GET', path: '/api/owner/backup', summary: 'Download owner backup snapshot', description: 'Generates downloadable backup of shop data.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backup JSON' }] },
      { method: 'POST', path: '/api/owner/backup/email', summary: 'Email backup snapshot to owner', description: 'Sends a backup copy to the configured recovery email.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backup emailed' }] },
      { method: 'POST', path: '/api/owner/backup/restore-people', summary: 'Restore customer directory from backup', description: 'Safely restores customer records additively.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'People restored' }] },
      { method: 'POST', path: '/api/owner/mail/connect', summary: 'Start owner mail connection check', description: 'Initiates verification flow for owner recovery mail.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Verification started' }] },
      { method: 'GET', path: '/api/owner/mail/connect/:id', summary: 'Check mail connection status', description: 'Polls status of a pending mail verification.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Status' }] },
      { method: 'POST', path: '/api/owner/mail/connect/:id/confirm', summary: 'Confirm mail connection code', description: 'Confirms verification code and activates owner mail.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Confirmed' }] },
      { method: 'POST', path: '/api/reset/start', summary: 'Start guarded full reset flow', description: 'Creates reset verification challenge.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Challenge created' }] },
      { method: 'POST', path: '/api/reset/cancel', summary: 'Cancel pending full reset', description: 'Aborts an unconfirmed reset request.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Cancelled' }] },
      { method: 'POST', path: '/api/reset', summary: 'Execute confirmed shop reset', description: 'Clears catalog/orders only after safety confirmation and recycle-bin archival.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Reset complete' }] },
      { method: 'POST', path: '/api/restore/begin', summary: 'Begin chunked restore upload', description: 'Opens a staged chunked restore session.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Session created' }] },
      { method: 'POST', path: '/api/restore/chunk', summary: 'Upload restore chunk', description: 'Appends one chunk to an active restore session.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Chunk accepted' }] },
      { method: 'POST', path: '/api/restore/commit', summary: 'Commit chunked restore', description: 'Validates and atomically applies the uploaded backup.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Restore committed' }] }
    ],
    businessRules: ['Destructive resets archive data into Recycle Bin first and require explicit owner confirmation'],
    assetReferences: ['Database', 'Mail', 'RotateCcw'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Owner Backup & Recovery screens with explicit confirmation dialogs', lifecycleConsiderations: 'Never expose reset actions on manager screens', offlineSupport: false }
  },
  {
    id: 'feat_ops_complete_owner_controls',
    name: 'Operations Center Full Controls (Durable Cloud, Supabase, Head Agent & Email Queue)',
    description: 'Complete set of owner-only Operations Center routes covering boot/health/summary, safe mode, head agent runs, watchdog, incidents, data healing, cloud backups/mirror/restore, keys backup, recycle bin purge-all, email queue & diagnostics, and Supabase administration.',
    parentHub: 'operations_center',
    pageId: 'page_operations_center',
    route: '/ops',
    componentRefs: ['OperationsCenterModal'],
    requiredPermissions: ['owner:ops'],
    inputDefinitions: [],
    outputDefinitions: [{ name: 'ok', type: 'boolean', required: true, description: 'Operation result' }],
    apiMappings: [
      { method: 'GET', path: '/api/ops/boot', summary: 'Boot guard diagnostics', description: 'Returns boot guard & restart history.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Boot info' }] },
      { method: 'GET', path: '/api/ops/health', summary: 'Deep system health report', description: 'Checks disk, memory, cloud mirror, email, and error tracking.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Health report' }] },
      { method: 'GET', path: '/api/ops/summary', summary: 'Ops error & performance summary', description: 'Returns aggregated errors, p95 latency, and storage stats.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Summary' }] },
      { method: 'POST', path: '/api/ops/safe-mode/clear', summary: 'Clear safe mode flag', description: 'Exits safe mode after owner review.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Cleared' }] },
      { method: 'POST', path: '/api/ops/head/run', summary: 'Run Head Agent diagnostics & repairs', description: 'Triggers a coordinated pass across repair agents.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Run started' }] },
      { method: 'GET', path: '/api/ops/head/latest', summary: 'Get latest Head Agent report', description: 'Returns the most recent Head Agent run summary.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Latest report' }] },
      { method: 'GET', path: '/api/ops/head/:id', summary: 'Get specific Head Agent report', description: 'Fetches a historical Head Agent run report by ID.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Report' }] },
      { method: 'GET', path: '/api/ops/watchdog', summary: 'Read watchdog status', description: 'Returns background watchdog metrics and alerts.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Watchdog state' }] },
      { method: 'GET', path: '/api/ops/incidents', summary: 'Read incident log', description: 'Returns recorded operational incidents.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Incidents list' }] },
      { method: 'POST', path: '/api/ops/data-check', summary: 'Run durable data integrity check', description: 'Compares local state with cloud mirror.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Check results' }] },
      { method: 'POST', path: '/api/ops/data-heal', summary: 'Run automatic data healer', description: 'Fixes recoverable structural inconsistencies safely.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Heal results' }] },
      { method: 'GET', path: '/api/ops/durable', summary: 'Get durable cloud status', description: 'Reports active durable persistence backend and sync status.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Durable status' }] },
      { method: 'POST', path: '/api/ops/backup/run', summary: 'Create durable cloud backup', description: 'Runs an immediate cloud backup snapshot.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backup created' }] },
      { method: 'POST', path: '/api/ops/backup/verify', summary: 'Verify latest backup integrity', description: 'Performs a non-destructive checksum/restore verification.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Verified' }] },
      { method: 'POST', path: '/api/ops/mirror/sync', summary: 'Trigger cloud mirror sync', description: 'Pushes pending changes to the authoritative cloud mirror.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Synced' }] },
      { method: 'POST', path: '/api/ops/mirror/release', summary: 'Release mirror write lock/hold', description: 'Clears a stale mirror pause/hold state.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Released' }] },
      { method: 'POST', path: '/api/ops/recovery/run', summary: 'Run safe recovery procedure', description: 'Recovers missing local data from cloud mirror without deleting newer state.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Recovered' }] },
      { method: 'GET', path: '/api/ops/restore/preview', summary: 'Preview cloud restore diff', description: 'Shows what a cloud restore would add or update before approving.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Preview diff' }] },
      { method: 'POST', path: '/api/ops/restore/approve', summary: 'Approve and apply cloud restore', description: 'Applies the previewed cloud restore.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Restored' }] },
      { method: 'GET', path: '/api/ops/keys-backup', summary: 'Check keys backup status', description: 'Reports encrypted keys backup metadata.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Keys backup info' }] },
      { method: 'POST', path: '/api/ops/keys-backup/run', summary: 'Run encrypted keys backup', description: 'Saves an encrypted backup of server keys.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backed up' }] },
      { method: 'POST', path: '/api/ops/trash/purge-all', summary: 'Purge all recycle bin items', description: 'Permanently empties the recycle bin after explicit confirmation.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Purged' }] },
      { method: 'GET', path: '/api/ops/email', summary: 'Inspect email queue', description: 'Returns queued, sent, and failed email summary with masked recipients.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Email queue' }] },
      { method: 'POST', path: '/api/ops/email/retry', summary: 'Retry single email job', description: 'Retries a failed queued email by ID.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Retried' }] },
      { method: 'POST', path: '/api/ops/email/retry-failed', summary: 'Retry all failed emails', description: 'Re-queues all eligible failed email jobs.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Re-queued' }] },
      { method: 'POST', path: '/api/ops/email/forget-bounce', summary: 'Clear bounced address record', description: 'Removes a bounced email flag so retries can proceed.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Cleared' }] },
      { method: 'GET', path: '/api/ops/email/diagnostic', summary: 'Email SMTP diagnostic report', description: 'Reports configured mail provider status (no secrets).', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Diagnostic' }] },
      { method: 'POST', path: '/api/ops/email/diagnostic/probe', summary: 'Send SMTP diagnostic probe', description: 'Tests live SMTP connectivity.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Probe result' }] },
      { method: 'GET', path: '/api/ops/supabase/status', summary: 'Supabase mirror status', description: 'Returns Supabase configuration and table counts.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Supabase status' }] },
      { method: 'POST', path: '/api/ops/supabase/bootstrap-buckets', summary: 'Ensure Supabase Storage buckets exist', description: 'Creates required photo/backup buckets if missing.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Buckets verified' }] },
      { method: 'POST', path: '/api/ops/supabase/backfill', summary: 'Backfill local data to Supabase', description: 'Copies missing local records and photos to Supabase.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Backfill complete' }] },
      { method: 'GET', path: '/api/ops/supabase/verify', summary: 'Verify Supabase mirror consistency', description: 'Checks counts and integrity between local and Supabase.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Verification report' }] },
      { method: 'GET', path: '/api/v1/integration/openapi.json', summary: 'OpenAPI 3.0.3 spec (integration router alias)', description: 'Alias of /api/v1/openapi.json served directly under the integration router.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'OpenAPI JSON document' }] },
      { method: 'POST', path: '/api/v1/integration/batch', summary: 'Multi-action integration batch runner', description: 'Executes up to 15 /api/v1/integration/* actions sequentially in a single authenticated request.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Batch results' }] },
      { method: 'GET', path: '/api/v1/mcp', summary: 'Remote MCP server discovery / SSE stream', description: 'Returns Remote MCP Streamable HTTP server metadata or opens an SSE stream.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'MCP metadata or event stream' }] },
      { method: 'POST', path: '/api/v1/mcp', summary: 'Remote MCP Streamable HTTP JSON-RPC 2.0 endpoint', description: 'Exposes role-scoped Owner/Manager Hub tools via MCP JSON-RPC 2.0 (initialize, tools/list, tools/call).', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'JSON-RPC 2.0 response' }] },
      { method: 'DELETE', path: '/api/v1/mcp', summary: 'Close Remote MCP session', description: 'Closes an MCP Streamable HTTP session cleanly.', authRequired: true, requiredRole: ['owner', 'service'], responses: [{ statusCode: 200, description: 'Session closed' }] },
      { method: 'GET', path: '/.well-known/oauth-protected-resource', summary: 'OAuth 2.0 Protected Resource Metadata (RFC 9728)', description: 'Advertises authorization server and MCP resource details.', authRequired: false, responses: [{ statusCode: 200, description: 'Metadata JSON' }] },
      { method: 'GET', path: '/.well-known/oauth-protected-resource/api/v1/mcp', summary: 'Path-aware OAuth 2.0 Protected Resource Metadata for MCP', description: 'Path-scoped RFC 9728 metadata for /api/v1/mcp.', authRequired: false, responses: [{ statusCode: 200, description: 'Metadata JSON' }] },
      { method: 'GET', path: '/.well-known/oauth-authorization-server', summary: 'OAuth 2.0 Authorization Server Metadata (RFC 8414)', description: 'Advertises authorize, token, registration, and revocation endpoints.', authRequired: false, responses: [{ statusCode: 200, description: 'Metadata JSON' }] },
      { method: 'POST', path: '/api/v1/oauth/register', summary: 'OAuth 2.1 Dynamic Client Registration (RFC 7591)', description: 'Registers MCP clients such as Gemini with validated redirect URIs.', authRequired: false, responses: [{ statusCode: 201, description: 'Registered client' }] },
      { method: 'GET', path: '/oauth/authorize', summary: 'OAuth 2.1 + PKCE authorization UI', description: 'Renders the browser approval screen for Owner/Manager consent.', authRequired: false, responses: [{ statusCode: 200, description: 'HTML consent form' }] },
      { method: 'POST', path: '/oauth/authorize', summary: 'Submit OAuth 2.1 authorization consent', description: 'Verifies Owner/Manager session or password and issues single-use PKCE auth code.', authRequired: false, responses: [{ statusCode: 303, description: 'Redirect with code or error' }] },
      { method: 'POST', path: '/api/v1/oauth/token', summary: 'OAuth 2.1 token exchange and refresh rotation', description: 'Exchanges PKCE-verified authorization code or rotates refresh token.', authRequired: false, responses: [{ statusCode: 200, description: 'Access and refresh tokens' }] },
      { method: 'POST', path: '/api/v1/oauth/revoke', summary: 'OAuth 2.0 token revocation (RFC 7009)', description: 'Revokes an issued OAuth access or refresh token.', authRequired: false, responses: [{ statusCode: 200, description: 'Revoked' }] },
      { method: 'GET', path: '/api/v1/integration/oauth-clients', summary: 'List connected OAuth 2.1 MCP agents', description: 'Lists active and revoked OAuth grants for Owner review.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'OAuth clients list' }] },
      { method: 'DELETE', path: '/api/v1/integration/oauth-clients/:id', summary: 'Disconnect OAuth 2.1 MCP agent', description: 'Immediately revokes an OAuth grant and invalidates its active tokens.', authRequired: true, requiredRole: 'owner', responses: [{ statusCode: 200, description: 'Disconnected' }] }
    ],
    businessRules: ['Strictly Owner-only; Manager (service) keys and customer sessions are always rejected with 403'],
    assetReferences: ['Activity', 'Cloud', 'Mail', 'Database'],
    dependencies: [],
    integrationStatus: 'ready_for_android',
    nativeAndroidGuidelines: { suggestedComponent: 'Operations Center tabs in private Owner app only', lifecycleConsiderations: 'Always display explicit confirmations before purge-all, reset, or restore approve', offlineSupport: false }
  }
];
