/**
 * End-to-End Business Workflows for Native Mobile Reproduction.
 * Details the actors, triggers, sequential steps, endpoints, validations, and error fallbacks.
 */

import { WorkflowDefinition } from './types';

export const SYSTEM_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: 'wf_customer_ordering',
    name: 'Customer Product Ordering & Passkey Generation',
    description: 'A verified customer browses the catalog, selects a product, chooses size/quantity, reviews pricing with active discounts, and confirms the order. The system assigns a unique single-use passkey token and notifies the shop in real time.',
    primaryActor: 'customer',
    trigger: 'Customer clicks "Order" button on a product card or chatbot order draft',
    steps: [
      {
        stepNumber: 1,
        title: 'Authentication Verification',
        actor: 'system',
        action: 'Checks if customer is signed in (currentCustomer and customerSessionOk). If not, prompts CustomerAuthModal.',
        screenEffect: 'Displays CustomerAuthModal if unverified; otherwise opens OrderConfirmModal',
        failureHandled: 'Customer enters phone number, name, address; system saves profile and resumes order'
      },
      {
        stepNumber: 2,
        title: 'Size & Quantity Selection',
        actor: 'customer',
        action: 'Taps available size chip (e.g. S, M, L, XL) and chooses quantity.',
        inputData: ['selectedSize', 'quantity'],
        validationRun: ['selectedSize must be in product.availableSizes', 'quantity >= 1'],
        screenEffect: 'Highlights chosen size chip and updates total price with active discounts',
        failureHandled: 'Disables "Confirm Order" button until size is selected'
      },
      {
        stepNumber: 3,
        title: 'Order Passkey Generation & Submission',
        actor: 'customer',
        action: 'Presses "Confirm Order". The application generates a unique single-use product passkey token (e.g. 122345F).',
        endpointCalled: 'POST /api/orders',
        screenEffect: 'Displays order success dialog with the unique passkey token and delivery confirmation',
        failureHandled: 'Shows error toast if price changed or product was removed'
      },
      {
        stepNumber: 4,
        title: 'Real-time Merchant Sync & Push',
        actor: 'system',
        action: 'Server persists order to store.json and customers_orders.json, triggers cloud sync, and issues Web Push notification to merchant.',
        screenEffect: 'Increments order badge count on store header cart icon',
        failureHandled: 'Retries order persistence locally if network temporarily drops'
      }
    ],
    outcome: 'Order saved in status "pending" with unique single-use token; merchant alerted; customer can view order in My Orders.',
    securityChecks: [
      'Customer phone number must be valid Nepal mobile number',
      'Owner accounts are forbidden from placing customer orders',
      'Server recalculates final price to prevent client-side tampering'
    ]
  },
  {
    id: 'wf_voice_search',
    name: 'Voice-Activated Product Search',
    description: 'Shopper taps microphone button, speaks product keywords (e.g. "search for oversized black hoodie"), Web Speech API transcribes audio, cleans command phrases, and filters catalog.',
    primaryActor: 'customer',
    trigger: 'Customer taps microphone button in search bar or chatbot footer',
    steps: [
      {
        stepNumber: 1,
        title: 'Microphone Permission Request',
        actor: 'system',
        action: 'Requests RECORD_AUDIO permission from user browser/device.',
        screenEffect: 'Shows microphone permission prompt or starts listening',
        failureHandled: 'Displays friendly toast: "Microphone permission was denied. Please allow microphone access."'
      },
      {
        stepNumber: 2,
        title: 'Live Audio Transcription',
        actor: 'customer',
        action: 'User speaks product name or search command.',
        screenEffect: 'Displays active red pulsing ring on microphone button and real-time interim transcript banner',
        failureHandled: 'Shows "No speech detected" if user is silent and stops listening after timeout'
      },
      {
        stepNumber: 3,
        title: 'Command Cleaning & Query Filtering',
        actor: 'system',
        action: 'Strips conversational prefixes ("find me", "show me", "search for") and populates searchQuery.',
        screenEffect: 'Filters product grid instantly and appends query to recent search history',
        failureHandled: 'Falls back to raw transcript if regex prefix does not match'
      }
    ],
    outcome: 'Catalog filtered to spoken products; query saved to search history for quick re-use.',
    securityChecks: ['Microphone stream strictly local to speech engine; no audio recording stored on server']
  },
  {
    id: 'wf_ai_chatbot_shopping',
    name: 'Conversational AI Shopping & Order Drafting',
    description: 'Shopper asks the AI assistant about clothing, prices, sizes, or recommendations in English or Nepali. AI replies with product cards and structured order drafts.',
    primaryActor: 'customer',
    trigger: 'Customer taps "Ask AI" floating button',
    steps: [
      {
        stepNumber: 1,
        title: 'Chat Dialog Opening',
        actor: 'customer',
        action: 'Taps floating Ask AI button in bottom-right corner.',
        screenEffect: 'Smoothly expands chat window with boutique teal header and suggested query chips',
        failureHandled: 'Restores prior message history from local widget state'
      },
      {
        stepNumber: 2,
        title: 'Prompt Submission (Text or Voice)',
        actor: 'customer',
        action: 'Types or speaks a query: e.g. "Show me shoes under 5000" or "मलाई टोपी देखाउनुस्".',
        endpointCalled: 'POST /api/chat',
        screenEffect: 'Appends user bubble and shows animated 3-dot typing indicator',
        failureHandled: 'Enforces 2-second rate-limiting cooldown with countdown timer'
      },
      {
        stepNumber: 3,
        title: 'AI Product Recommendation & Draft',
        actor: 'system',
        action: 'Gemini model returns answer along with product recommendation cards and optional order draft.',
        screenEffect: 'Renders clickable product cards (with Order and Zoom buttons) and amber order draft card',
        failureHandled: 'Shows friendly retry prompt if AI service is temporarily busy'
      },
      {
        stepNumber: 4,
        title: 'Draft Order Confirmation',
        actor: 'customer',
        action: 'Customer reviews size, quantity, and price on draft card and taps "Confirm order".',
        endpointCalled: 'POST /api/orders',
        screenEffect: 'Updates draft state to "confirmed" with server total',
        failureHandled: 'If customer is not logged in, opens CustomerAuthModal and holds draft'
      }
    ],
    outcome: 'Shopper receives personalized recommendations and can order items directly through conversational interface.',
    securityChecks: [
      'Server validates AI rate limits (max 15 requests per minute per IP)',
      'Input capped at 600 characters to prevent prompt injection',
      'Inventory availability re-verified before creating order'
    ]
  },
  {
    id: 'wf_owner_staged_publishing',
    name: 'Owner Inventory Editing & Staged Live Publishing',
    description: 'The boutique owner creates products, modifies prices, or updates categories. Changes remain staged locally until the owner clicks "Publish Now", which syncs them to the public store and cloud copy.',
    primaryActor: 'owner',
    trigger: 'Owner saves product edits or adds new inventory',
    steps: [
      {
        stepNumber: 1,
        title: 'Local Change Staging',
        actor: 'owner',
        action: 'Edits product price, sizes, or adds new item. Saves in owner portal.',
        screenEffect: 'Owner grid reflects edits immediately; amber banner appears: "You have unpublished store changes."',
        failureHandled: 'Validates that prices are positive and at least one size/photo is provided'
      },
      {
        stepNumber: 2,
        title: 'Live Publish Trigger',
        actor: 'owner',
        action: 'Clicks "Publish Now" in the header.',
        endpointCalled: 'PUT /api/groups',
        validationRun: ['Owner Bearer token required'],
        screenEffect: 'Hides amber banner, shows green success notice: "Store changes published successfully to public!"',
        failureHandled: 'Rolls back to previous catalog if server write fails'
      },
      {
        stepNumber: 3,
        title: 'Recycle Bin Archival of Deletions',
        actor: 'system',
        action: 'Before overwriting, the server diffs previous catalog against new catalog. Any deleted products or groups are saved into data/trash.json and the cloud copy.',
        screenEffect: 'Recycle bin in Operations Center receives archived items',
        failureHandled: 'Items remain recoverable even if server is wiped'
      },
      {
        stepNumber: 4,
        title: 'Realtime SSE Broadcast',
        actor: 'system',
        action: 'Server increments groups version (gv) and broadcasts sync event to all connected customer browsers.',
        screenEffect: 'Customer catalog automatically updates without page reload',
        failureHandled: 'Customer clients poll on reconnection if SSE disconnected'
      }
    ],
    outcome: 'New inventory published to public customers; deleted items safeguarded in Recycle Bin; cloud copy updated.',
    securityChecks: [
      'Strictly requires owner session authentication (requireRole("owner"))',
      'Assigns immutable unique product codes to every item'
    ]
  },
  {
    id: 'wf_manager_delivery_dispatch',
    name: 'Delivery Order Dispatch, Live Tracking & Proof',
    description: 'Manager reviews pending orders, accepts and marks them packing, assigns a delivery driver account, dispatches as out_for_delivery with live GPS tracking, and records completion with optional delivery proof photo.',
    primaryActor: 'manager',
    trigger: 'New order arrives in "Pending" queue',
    steps: [
      {
        stepNumber: 1,
        title: 'Accept & Pack Order',
        actor: 'manager',
        action: 'Manager verifies order details, calls customer if needed, accepts the order, and marks it as packing.',
        screenEffect: 'Moves order from Pending to Accepted (packingAt recorded)',
        endpointCalled: 'POST /api/v1/integration/orders/:id/action',
        failureHandled: 'Order state remains unchanged; error banner alerts manager to retry'
      },
      {
        stepNumber: 2,
        title: 'Driver Account Assignment',
        actor: 'manager',
        action: 'Assigns an active delivery driver account (or uses WhatsApp dispatch link with default driver phone).',
        screenEffect: 'Links driverId and driverPhone on the order',
        endpointCalled: 'POST /api/v1/integration/orders/:id/assign-driver',
        failureHandled: 'Rejects revoked driver keys cleanly with 404'
      },
      {
        stepNumber: 3,
        title: 'Out for Delivery & Live GPS Tracking',
        actor: 'manager',
        action: 'Transitions order to out_for_delivery and publishes live GPS position (from manager or driver app).',
        endpointCalled: 'POST /api/v1/integration/orders/:id/track',
        screenEffect: 'Customer sees live road route, distance, and ETA; push notification dispatched',
        failureHandled: 'Live tracking falls back gracefully if GPS signal pauses'
      },
      {
        stepNumber: 4,
        title: 'Complete Delivery & Proof Photo',
        actor: 'manager',
        action: 'Uploads optional delivery proof photo and marks order completed (or returned if refused).',
        endpointCalled: 'POST /api/v1/integration/orders/:id/proof',
        screenEffect: 'Order moves to Completed with deliveredAt timestamp and clears live GPS coordinates',
        failureHandled: 'Proof upload and status change retry independently'
      }
    ],
    outcome: 'Order fulfilled end-to-end with activity attribution, live tracking, proof photo, and customer push updates.',
    securityChecks: ['Manager must authenticate with valid Manager session or int_ API key; driver tokens are isolated to /api/v1/driver/*']
  },
  {
    id: 'wf_recycle_bin_recovery',
    name: 'Recycle Bin Recovery & Zero-Loss Protection',
    description: 'Owner opens Operations Center → Recycle bin to view deleted products or groups. Clicking "Recover" restores them additively back into the live catalog without duplicates or overwrites.',
    primaryActor: 'owner',
    trigger: 'Owner accidentally deleted a product or group and wants it back',
    steps: [
      {
        stepNumber: 1,
        title: 'Recycle Bin Inspection',
        actor: 'owner',
        action: 'Opens Operations Center → Recycle bin.',
        endpointCalled: 'GET /api/ops/trash',
        screenEffect: 'Lists deleted items with thumbnail, deletion timestamp, item count, and cloud sync status',
        failureHandled: 'Shows friendly empty state if recycle bin contains no deleted items'
      },
      {
        stepNumber: 2,
        title: 'One-Click Recovery',
        actor: 'owner',
        action: 'Clicks "Recover" on desired product or group.',
        endpointCalled: 'POST /api/ops/trash/:id/recover',
        screenEffect: 'Restores item into shared catalog; shows success badge: "Recovered [name] (X products back in the shop)"',
        failureHandled: 'Refuses recovery if item was already recovered or purged'
      },
      {
        stepNumber: 3,
        title: 'Photo Healing',
        actor: 'system',
        action: 'Verifies that referenced photo files exist on disk; fetches any missing photos back from cloud copy.',
        screenEffect: 'Product immediately displays photo thumbnails in catalog',
        failureHandled: 'Photos remain cached in cloud storage'
      }
    ],
    outcome: 'Accidentally deleted items restored seamlessly with zero duplicate records.',
    securityChecks: [
      'Owner role required',
      'Permanent purge requires explicit typing of uppercase word "DELETE"'
    ]
  }
];
