/**
 * Exhaustive Page & Route Definitions for the Web Application.
 * Documents layout hierarchies, component arrangements, responsive behavior,
 * navigation triggers, and screen states.
 */

import { SHOP } from '../shopConfig';
import { PageDefinition } from './types';

export const SYSTEM_PAGES: PageDefinition[] = [
  {
    id: 'page_welcome',
    path: '/',
    name: 'Welcome & Portal Gateway',
    parentHub: 'public_portal',
    title: SHOP.integrationName,
    description: 'Landing screen welcoming visitors, showcasing the boutique brand, social links, and providing access to Customer Shop, Owner Login (triple-tap secret), and Delivery Manager Login.',
    layoutHierarchy: ['WelcomeScreen', 'HomeThemeBackground', 'CactusMascot', 'StoreEnterCTA', 'TripleTapSecretTriggers'],
    componentTree: [
      {
        name: 'HomeThemeBackground',
        role: 'Dynamic background artwork based on selected store theme',
      },
      {
        name: 'CactusMascot',
        role: 'Brand mascot illustration with purple sunglasses & smile',
      },
      {
        name: 'CustomerEnterButton',
        role: 'Primary CTA button directing verified customers into the catalog',
      },
      {
        name: 'OwnerTripleTapTrigger',
        role: 'Hidden security trigger: 3 rapid clicks on mascot/icon opens Owner Auth Modal',
      },
      {
        name: 'ManagerTripleTapTrigger',
        role: 'Hidden security trigger: 3 rapid clicks on footer label opens Manager Auth Modal',
      }
    ],
    responsiveBehavior: {
      mobileColumns: 1,
      tabletColumns: 1,
      desktopColumns: 1,
      breakpoints: { sm: '640px', md: '768px', lg: '1024px' }
    },
    navigationTriggers: [
      { label: 'Enter Store', target: 'page_customer_catalog', condition: 'Customer authenticated or enters phone' },
      { label: 'Owner Portal (Triple Tap)', target: 'modal_owner_auth', condition: '3 taps in 600ms' },
      { label: 'Manager Portal (Triple Tap)', target: 'modal_service_auth', condition: '3 taps in 600ms' }
    ],
    states: {
      loading: 'Soft skeleton shimmer while theme background loads',
      empty: 'Default theme backdrop if custom theme is not set',
      error: 'Graceful fallback to Kathmandu default theme'
    }
  },
  {
    id: 'page_customer_catalog',
    path: '/store',
    name: 'Customer Product Catalog',
    parentHub: 'customer_store',
    title: 'Boutique Catalog & Voice Shopping',
    description: 'Main shopping experience with 1-4 dynamic column view selection, category art cards, swipe navigation between sub-categories, voice search via Web Speech API, real-time search history, and AI Assistant widget.',
    layoutHierarchy: [
      'StoreHeader',
      'SaleAmbience',
      'SaleBanner',
      'SearchBarWithMicrophone',
      'SearchHistoryDropdown',
      'ColumnViewSelector',
      'CategorySwiper',
      'ProductGrid',
      'ChatbotWidget'
    ],
    componentTree: [
      {
        name: 'StoreHeader',
        role: 'Top sticky bar with hamburger menu, store name, column layout selector, shopping cart bag with badge, and profile button',
      },
      {
        name: 'SaleBanner',
        role: 'Promotional announcement banner showing active category sales or storewide discounts',
      },
      {
        name: 'SearchBar',
        role: 'Search input with voice search microphone button (Web Speech API) and touch hold-to-delete history',
      },
      {
        name: 'CategoryTabs',
        role: 'Top navigation for Men, Women, Kids, Shoes, Accessories, and New Arrivals',
      },
      {
        name: 'SwipeNav',
        role: 'Touch gesture swipe handler allowing horizontal navigation between sub-categories with dot indicators',
      },
      {
        name: 'ProductCardGallery',
        role: 'Individual product tiles with multi-image carousel, discount price strike-through, size chip selector, favorite heart, and Order button',
      },
      {
        name: 'ChatbotWidget',
        role: 'Floating "Ask AI" assistant with voice input microphone and conversational product search',
      }
    ],
    responsiveBehavior: {
      mobileColumns: 2,
      tabletColumns: 3,
      desktopColumns: 4,
      breakpoints: { sm: '640px', md: '768px', lg: '1024px', xl: '1280px' }
    },
    navigationTriggers: [
      { label: 'Open Menu Drawer', target: 'drawer_slide_menu' },
      { label: 'View Placed Orders', target: 'modal_customer_orders' },
      { label: 'Edit Profile', target: 'modal_edit_profile' },
      { label: 'Open Product Image Zoom', target: 'modal_image_zoom' },
      { label: 'Place Order', target: 'modal_order_confirm' },
      { label: 'Open AI Assistant', target: 'widget_ai_chatbot' }
    ],
    states: {
      loading: 'Animated product card skeletons while catalog syncs',
      empty: 'Friendly empty state with "No products found in this category" and Reset Search button',
      error: 'Offline banner with auto-reconnect polling'
    }
  },
  {
    id: 'page_product_deeplink',
    path: '/?product=:id',
    name: 'Shared Product Deep Link',
    parentHub: 'customer_store',
    title: 'Shared Product Viewer',
    description: 'Enables customers receiving a shared WhatsApp link (/p/:id or /?product=:id) to land directly on that specific item and prompt order confirmation or registration.',
    layoutHierarchy: ['ProductLinkOpener', 'ProductCatalog', 'OrderConfirmModal'],
    componentTree: [
      { name: 'ProductLinkOpener', role: 'Extracts product ID from query string and opens targeted product modal' },
      { name: 'OrderConfirmModal', role: 'Pre-fills product name, price, photo, and size selection' }
    ],
    responsiveBehavior: {
      mobileColumns: 1,
      tabletColumns: 2,
      desktopColumns: 3,
      breakpoints: { sm: '640px', md: '768px' }
    },
    navigationTriggers: [
      { label: 'Close to Catalog', target: 'page_customer_catalog' }
    ],
    states: {
      loading: 'Resolving product ID against in-memory catalog',
      empty: 'Notice if shared product was removed from shop',
      error: 'Notice if link format is invalid'
    }
  },
  {
    id: 'page_owner_hub',
    path: '/owner',
    name: 'Owner Hub & Catalog Management',
    parentHub: 'owner_hub',
    title: 'Owner Business Management Portal',
    description: 'Comprehensive business management suite for the shop owner. Manage products, groups, storewide discounts, staged publishing, category titles, Operations Center, and Recycle Bin.',
    layoutHierarchy: [
      'StoreHeader',
      'OwnerHubPortal',
      'StagedPublishBanner',
      'DiscountPercentController',
      'CatalogActionsBar',
      'OwnerProductGrid',
      'OperationsCenterModal'
    ],
    componentTree: [
      { name: 'StagedChangesBanner', role: 'Alerts owner of unpublished local changes with single-tap "Publish Now"' },
      { name: 'DiscountController', role: 'Storewide percentage discount toggle and quick select buttons (10%, 20%, 30%, 50%)' },
      { name: 'AddProductButton', role: 'Trigger to open single item creation modal' },
      { name: 'AddGroupButton', role: 'Trigger to create multi-variant clothing group' },
      { name: 'OperationsCenterButton', role: 'Trigger to open Operations Center with live agent health dot' },
      { name: 'OwnerProductCard', role: 'Product management card with 3-dot action menu (Edit, Copy Code, Delete)' }
    ],
    responsiveBehavior: {
      mobileColumns: 2,
      tabletColumns: 3,
      desktopColumns: 4,
      breakpoints: { sm: '640px', md: '768px', lg: '1024px', xl: '1280px' }
    },
    navigationTriggers: [
      { label: 'Add New Product', target: 'modal_add_product' },
      { label: 'Add Product Group', target: 'modal_add_group' },
      { label: 'Customize Store Look', target: 'modal_store_customizer' },
      { label: 'Manage Categories & Subcategories', target: 'modal_manage_titles' },
      { label: 'Category Sale Manager', target: 'modal_category_sale' },
      { label: 'Home Theme Backgrounds', target: 'modal_home_theme' },
      { label: 'Operations Center & Recycle Bin', target: 'modal_operations_center' },
      { label: 'AI Bulk Catalog Upload', target: 'modal_ai_bulk_upload' }
    ],
    states: {
      loading: 'Loading inventory records and staged diffs',
      empty: 'Catalog empty state prompting owner to add first product or restore backup',
      error: 'Authentication error toast if session token expires'
    }
  },
  {
    id: 'page_manager_hub',
    path: '/service',
    name: 'Delivery Manager Hub',
    parentHub: 'manager_hub',
    title: 'Customer Service & Order Dispatch Hub',
    description: 'Logistics management dashboard featuring the full order fulfillment lifecycle (Pending, Accepted/Packing, Out for Delivery, Completed, Rejected/Stock-Hold, Cancelled, Returned), driver accounts with PIN codes, live GPS tracking, delivery proof photos, notes/customer messages, and WhatsApp dispatch.',
    layoutHierarchy: [
      'StoreHeader',
      'CustomerServicePortal',
      'DriverPhoneManagementBar',
      'OrderSearchAndFilter',
      'OrderKanbanColumns',
      'ManagerLiveTrackPanel'
    ],
    componentTree: [
      { name: 'DriverSelector', role: 'Assign delivery driver account or default phone for dispatch' },
      { name: 'OrderSearchInput', role: 'Search orders by customer name, phone number, token, or order ID' },
      { name: 'OrderColumnPending', role: 'Newly placed customer orders waiting for acceptance' },
      { name: 'OrderColumnAccepted', role: 'Accepted orders ready for packing (with packingAt marker)' },
      { name: 'OrderColumnOutForDelivery', role: 'Orders out with a driver featuring live GPS tracking & proof upload' },
      { name: 'OrderColumnCompleted', role: 'Delivered orders archive (plus Rejected, Cancelled, and Returned)' },
      { name: 'WhatsAppDispatchButton', role: 'Generates pre-formatted WhatsApp message to send delivery instructions to driver' }
    ],
    responsiveBehavior: {
      mobileColumns: 1,
      tabletColumns: 2,
      desktopColumns: 4,
      breakpoints: { sm: '640px', md: '768px', lg: '1024px' }
    },
    navigationTriggers: [
      { label: 'Add Driver Phone', target: 'form_add_driver' },
      { label: 'Barcode / Product Lookup', target: 'modal_manager_lookup' },
      { label: 'Change Delivery Passkey', target: 'modal_change_passkey' }
    ],
    states: {
      loading: 'Polling latest real-time orders',
      empty: 'No orders currently in this status column',
      error: 'Sync error indicator with retry button'
    }
  },
  {
    id: 'page_operations_center',
    path: '/ops',
    name: 'Operations Center & Self-Healing Hub',
    parentHub: 'operations_center',
    title: 'System Health, Automated Repair & Recycle Bin',
    description: 'High-availability operational center displaying 11 system indicators, 8 self-healing repair agents, live event stream, and recycle bin with zero-loss recovery and type-DELETE purging.',
    layoutHierarchy: [
      'OperationsCenterModal',
      'LivePulseBar',
      'RepairPanel',
      'RecycleBin',
      'HealthCardsGrid',
      'LiveEventLog'
    ],
    componentTree: [
      { name: 'SystemPulseBar', role: 'Real-time heartbeat showing live agents on duty and fix count' },
      { name: 'RepairAgentList', role: 'Detailed cards for all 8 agents (Sentinel, Solver, Safe Mode Keeper, Photo Repair, Cloud Sync, Backup, Email, Files)' },
      { name: 'RecycleBinSection', role: 'List of deleted products/groups with instant Recover button and type-DELETE Purge' },
      { name: 'LiveStreamFeed', role: 'Live chronological stream of automated checks, repairs, and warnings' }
    ],
    responsiveBehavior: {
      mobileColumns: 1,
      tabletColumns: 2,
      desktopColumns: 3,
      breakpoints: { sm: '640px', md: '768px', lg: '1024px' }
    },
    navigationTriggers: [
      { label: 'Manual Sync Now', target: 'api_mirror_sync' },
      { label: 'Make Verified Backup', target: 'api_backup_create' },
      { label: 'Restore from Cloud', target: 'modal_restore_preview' }
    ],
    states: {
      loading: 'Querying /api/ops/center and /api/ops/repair',
      empty: 'No pending repairs or recycle bin items',
      error: 'Notice when server is running in standalone local mode'
    }
  }
];
