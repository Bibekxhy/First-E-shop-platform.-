/**
 * Frontend Component Catalog and Interaction Definitions.
 * Maps component names, source files, prop contracts, user interactions, and visual styles.
 */

import { ComponentSpecification } from './types';

export const SYSTEM_COMPONENTS: ComponentSpecification[] = [
  {
    name: 'StoreHeader',
    description: 'Sticky top navigation bar dynamically tailored to the active portal (Customer, Owner, or Delivery Manager).',
    category: 'layout',
    sourceFile: 'src/components/StoreHeader.tsx',
    props: [],
    interactiveElements: [
      { name: 'HamburgerMenuButton', action: 'Opens SlideMenuDrawer', event: 'click', behavior: 'Toggles isSlideMenuOpen to true' },
      { name: 'ColumnLayoutButtons', action: 'Switches product grid to 1, 2, 3, or 4 columns', event: 'click', behavior: 'Updates productGridColumns state' },
      { name: 'ShoppingBagButton', action: 'Opens CustomerOrdersModal', event: 'click', behavior: 'Toggles isCustomerOrdersOpen to true' },
      { name: 'ProfileAvatarButton', action: 'Opens EditProfileModal', event: 'click', behavior: 'Toggles isEditProfileOpen to true' },
      { name: 'PublishNowButton', action: 'Publishes staged owner changes to public shop', event: 'click', behavior: 'Calls publishChanges()' }
    ],
    visualSpecs: {
      padding: '8px 16px',
      borderRadius: '0px',
      background: 'bg-[#f1f3f5]/95 dark:bg-[#121316]/95 backdrop-blur',
      elevation: 'border-b border-slate-200 dark:border-slate-800'
    }
  },
  {
    name: 'ProductCatalog',
    description: 'Main product browsing catalog with responsive column grid, search bar with speech recognition, category tabs, and swipe gestures.',
    category: 'display',
    sourceFile: 'src/components/ProductCatalog.tsx',
    props: [],
    interactiveElements: [
      { name: 'SearchInput', action: 'Filters products by keyword/code', event: 'change', behavior: 'Updates searchQuery and opens search history overlay' },
      { name: 'MicrophoneButton', action: 'Starts or stops speech recognition', event: 'voice', behavior: 'Toggles Web Speech API recording with pulse animation' },
      { name: 'SearchHistoryPill', action: 'Selects prior search keyword', event: 'click', behavior: 'Fills search query' },
      { name: 'SearchHistoryHold', action: 'Deletes search history item', event: 'long_press', behavior: 'Prompts hold-to-delete confirmation' },
      { name: 'SubcategorySwipe', action: 'Navigates between subcategories', event: 'swipe', behavior: 'Advances subcategory index left/right' }
    ],
    visualSpecs: {
      padding: '16px',
      borderRadius: '16px',
      background: 'bg-[#f8fafc] dark:bg-[#111827]',
      elevation: 'none'
    }
  },
  {
    name: 'ProductCardImageGallery',
    description: 'Product card gallery displaying product photo carousel, discount price strike-through, size selector chips, favorite heart, and Order button.',
    category: 'card',
    sourceFile: 'src/components/ProductCardImageGallery.tsx',
    props: [
      { name: 'item', type: 'object', required: true, description: 'ProductItem data object' },
      { name: 'activeSize', type: 'string', required: false, description: 'Currently highlighted size' },
      { name: 'onSelectSize', type: 'string', required: false, description: 'Callback when size is picked' }
    ],
    interactiveElements: [
      { name: 'ImageTap', action: 'Opens full-screen ImageZoomModal', event: 'click', behavior: 'Sets zoomedImage state' },
      { name: 'SizeChip', action: 'Selects apparel size', event: 'click', behavior: 'Selects size for subsequent order' },
      { name: 'FavoriteHeart', action: 'Toggles item in personal wishlist', event: 'click', behavior: 'Toggles ID in localStorage favourites' },
      { name: 'OrderButton', action: 'Opens OrderConfirmModal for item', event: 'click', behavior: 'Sets orderTargetItem state' },
      { name: 'WhatsAppShare', action: 'Shares product directly via WhatsApp link', event: 'click', behavior: 'Copies or launches WhatsApp intent' }
    ],
    visualSpecs: {
      padding: '12px',
      borderRadius: '16px',
      background: 'bg-white dark:bg-slate-900',
      elevation: 'border border-slate-200/90 dark:border-slate-800 shadow-xs'
    }
  },
  {
    name: 'ChatbotWidget',
    description: 'Floating AI Shopping Assistant with voice microphone button, Nepali/English language understanding, product recommendation cards, and order drafts.',
    category: 'modal',
    sourceFile: 'src/chatbot/ChatbotWidget.tsx',
    props: [],
    interactiveElements: [
      { name: 'FloatingTrigger', action: 'Expands the AI shopping chat window', event: 'click', behavior: 'Sets open to true' },
      { name: 'MessageInput', action: 'Types question or order request', event: 'change', behavior: 'Updates input text' },
      { name: 'ChatMicButton', action: 'Transcribes voice input into message field', event: 'voice', behavior: 'Streams interim & final speech-to-text' },
      { name: 'SendButton', action: 'Submits user prompt to Gemini AI proxy', event: 'submit', behavior: 'Posts to /api/chat and shows typing indicator' },
      { name: 'DraftConfirmButton', action: 'Places order from structured draft', event: 'click', behavior: 'Calls placeOrder with draft parameters' }
    ],
    visualSpecs: {
      padding: '12px',
      borderRadius: '24px',
      background: 'bg-white dark:bg-slate-900',
      elevation: 'fixed z-[60] shadow-2xl border border-slate-200 dark:border-slate-700'
    }
  },
  {
    name: 'OrderConfirmModal',
    description: 'Order placement dialog where customer selects size, reviews pricing with active discounts, and confirms order to receive a unique token.',
    category: 'modal',
    sourceFile: 'src/components/OrderConfirmModal.tsx',
    props: [
      { name: 'item', type: 'object', required: true, description: 'ProductItem targeted for order' },
      { name: 'onClose', type: 'string', required: true, description: 'Callback to dismiss modal' }
    ],
    interactiveElements: [
      { name: 'SizePickerOption', action: 'Picks item size', event: 'click', behavior: 'Sets active size state' },
      { name: 'QuantityControls', action: 'Increments/decrements order quantity', event: 'click', behavior: 'Adjusts quantity state (min 1)' },
      { name: 'ConfirmOrderButton', action: 'Submits order to server', event: 'submit', behavior: 'Calls placeOrder and reveals generated product token' }
    ],
    visualSpecs: {
      padding: '20px',
      borderRadius: '24px',
      background: 'bg-white dark:bg-slate-900',
      elevation: 'shadow-2xl border border-slate-200 dark:border-slate-800'
    }
  },
  {
    name: 'CustomerServicePortal',
    description: 'Delivery Manager Hub supporting Pending → Accepted (Packing) → Out for Delivery → Completed (plus Rejected/Cancelled/Returned), driver accounts, live GPS tracking, proof photos, notes, customer messaging, and WhatsApp dispatch.',
    category: 'layout',
    sourceFile: 'src/components/CustomerServicePortal.tsx',
    props: [],
    interactiveElements: [
      { name: 'StatusAdvanceButton', action: 'Transitions order via /api/v1/integration/orders/:id/action (accept, packing, out_for_delivery, completed, reject, returned)', event: 'click', behavior: 'Updates order status on server' },
      { name: 'DriverSelectorDropdown', action: 'Assigns driver account for dispatch', event: 'change', behavior: 'Calls assign-driver or sets active driver phone' },
      { name: 'WhatsAppDispatchButton', action: 'Launches WhatsApp with pre-filled customer delivery address & passkey token', event: 'click', behavior: 'Opens WhatsApp URI' },
      { name: 'OrderSearchInput', action: 'Searches orders by customer, phone, or token', event: 'change', behavior: 'Filters order cards' }
    ],
    visualSpecs: {
      padding: '16px',
      borderRadius: '16px',
      background: 'bg-slate-100 dark:bg-slate-950',
      elevation: 'none'
    }
  },
  {
    name: 'OperationsCenterModal',
    description: 'Operations Center dashboard featuring 11 system indicators, 8 autonomous self-healing agents, live pulse feed, and recycle bin with recovery.',
    category: 'modal',
    sourceFile: 'src/components/OperationsCenterModal.tsx',
    props: [],
    interactiveElements: [
      { name: 'RecoverButton', action: 'Restores deleted product or group additively', event: 'click', behavior: 'Calls /api/ops/trash/:id/recover' },
      { name: 'PurgeButton', action: 'Permanently erases item after typing DELETE', event: 'click', behavior: 'Validates confirm==="DELETE" and calls /api/ops/trash/:id/purge' },
      { name: 'ManualCheckButton', action: 'Triggers immediate repair agent run', event: 'click', behavior: 'Calls /api/ops/repair' }
    ],
    visualSpecs: {
      padding: '20px',
      borderRadius: '24px',
      background: 'bg-slate-50 dark:bg-slate-950',
      elevation: 'shadow-2xl border border-slate-200 dark:border-slate-800'
    }
  },
  {
    name: 'SlideMenuDrawer',
    description: 'Side navigation drawer showing boutique branding, portal indicator, customer orders, wishlist favourites, driver directory, store customizer, and theme switcher.',
    category: 'navigation',
    sourceFile: 'src/components/SlideMenuDrawer.tsx',
    props: [],
    interactiveElements: [
      { name: 'TabSwitchMenu', action: 'Switches drawer sub-views (menu, favourites, orders, location, contact)', event: 'click', behavior: 'Sets activeTab state' },
      { name: 'ThemeToggle', action: 'Switches Light/Dark mode', event: 'click', behavior: 'Calls toggleTheme()' },
      { name: 'ExitPortalButton', action: 'Logs out and locks current portal', event: 'click', behavior: 'Calls exitCurrentPortal()' }
    ],
    visualSpecs: {
      padding: '16px',
      borderRadius: '0px 24px 24px 0px',
      background: 'bg-green-950 text-white',
      elevation: 'shadow-2xl'
    }
  }
];
