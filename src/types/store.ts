export type ApparelCategory =
  | 'men'
  | 'women'
  | 'kids'
  | 'footwear'
  | 'accessories'
  | 'bundles'
  | 'combo'
  | 'new_arrivals'
  | 'shirt'
  | 'pants'
  | 'cap'
  | 'shoes'
  | 'gloves'
  | 'socks'
  | string;

export interface CustomCategoryTile {
  id: string;
  maleLabel: string;
  femaleLabel: string;
  maleIcon: string;
  femaleIcon: string;
}

export type GenderMode = 'men' | 'women' | 'unisex';
export type CustomerGenderFilter = 'men' | 'women' | 'unisex' | 'all';

/** One piece inside a combo: its own picture and price. The combo's price is the total of its parts. */
export interface ComboPart {
  id: string;
  imageUrl: string;
  price: number;
  name?: string;
}

export interface ProductItem {
  id: string;
  groupId: string;
  name: string;
  price: number; // in Rs.
  imageUrl: string; // Cover image (first image)
  images?: string[]; // All gallery images: [coverImage, additionalImage1, additionalImage2, ...]
  backImages?: string[]; // Back photos: backImages[i] is the back of images[i]. The shop shows fronts only; the big viewer flips to the back on tap.
  extraAngles?: string[][]; // Plus angles: extraAngles[i] = extra angle URLs for images[i] (shown after front & back in shop auto-animation and tap-to-cycle viewer).
  sides?: boolean; // (old format, converted on load) images = [front, back]
  category: ApparelCategory;
  subcategory?: string; // Subcategory e.g. T-Shirts, Shirts, Sneakers, Watches, etc.
  gender: GenderMode;
  needsGenderReview?: boolean; // Flagged when legacy data has missing or ambiguous gender
  availableSizes?: string[]; // e.g. ['S', 'M', 'L', 'XL', 'XXL'] or ['38', '39', '40', '41', '42', '43', '44']
  selectedSize?: string;
  selectedImageUrl?: string; // Exact image chosen by the customer (overriding default/reference first image)
  description?: string;
  sizeChart?: string; // Optional size chart typed by the owner: one line per size, cells split by | (first line = heading)
  token?: string; // Unique product passkey / token, e.g. 122345F
  code?: string; // Unique product code like 104A / 8188B (owner hub only; used for exact search + WhatsApp share). Assigned automatically.
  slug?: string; // Clean URL slug e.g. "red-full-combo" (unique across shop, used for /product/:slug)
  slugSourceName?: string; // Product name from which current slug was generated (tracks renames cleanly)
  slugHistory?: string[]; // Previous slugs preserved so old shared links redirect to canonical URL
  comboParts?: ComboPart[]; // Combo category only: the pieces inside the combo (imageUrl = the main picture; price = their total)
  comboPartId?: string; // Transient selection when ordering a single part from a combo
  comboPartName?: string;
  comboSelectedParts?: ComboPart[]; // Transient selection when ordering 2+ picked pieces from a combo
  oosCount?: number; // how many times it ran out of stock (Sales insights)
  isOutOfStock?: boolean; // Set by owner or auto-set when limited stock reaches 0
  autoOutOfStock?: boolean; // True when isOutOfStock was triggered automatically by stock reaching 0
  saleStockManaged?: boolean; // True when stockQty is synced with Category Sale limited stock
  stockQty?: number; // Optional pieces remaining (auto-decrements on order reserve)
  createdAt: string;
}

export interface ZoomedImageState {
  url: string;
  title?: string;
  images?: string[];
  currentIndex?: number;
  product?: ProductItem;
  isGroup?: boolean;
  /** Optional combo piece index to pre-select when opening ComboDetailModal. */
  initialComboPartIndex?: number;
  /** Look-only viewer (e.g. Manager order photo): no owner edit controls, no cart. */
  viewOnly?: boolean;
}

export interface ProductGroup {
  id: string;
  name: string;
  category: ApparelCategory;
  subcategory?: string;
  gender: GenderMode;
  defaultPrice: number;
  items: ProductItem[];
}

/** An exact spot the customer chose to share for delivery (their phone's location at that moment). */
export interface DeliveryPin {
  lat: number;
  lng: number;
  accuracy?: number; // metres
  at: string; // when it was shared (ISO)
}

export interface CustomerPreferences {
  closeGridPopup: boolean;
  gridAnimations: boolean;
  gridMusic: boolean;
  gridColumns?: 1 | 2 | 3 | 4;
}

export interface CustomerProfile {
  customerNumber: string; // e.g. NP-849201
  username?: string; // unique username e.g. ram_4829
  name: string;
  phone: string;
  district: string;
  municipality: string;
  wardNo: string;
  place?: string; // optional place/tole/area/landmark
  pin?: DeliveryPin; // optional shared location
  password?: string;
  email?: string; // recovery e-mail (compulsory for new accounts)
  emailVerified?: boolean;
  hasLoginPin?: boolean; // the PIN itself never leaves the server
  preferences?: CustomerPreferences; // individualized per-account settings (never shared globally)
  createdAt: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  imageUrl: string;
  price: number;
  quantity: number;
  selectedSize?: string; // e.g. 'M' or '41'
  category?: ApparelCategory;
  comboPartId?: string; // Present when customer ordered an individual part from a combo
  comboPartName?: string;
  token?: string; // Unique single-use passkey/token, e.g. 122345F
  outOfStock?: boolean; // Set when manager marks this individual item out of stock in a multi-item order
  outOfStockAt?: string;
  restockedAt?: string;
}

export type OrderStatus = 'pending' | 'accepted' | 'out_for_delivery' | 'completed' | 'cancelled' | 'rejected' | 'returned';

export type PromoDiscountType = 'percent' | 'fixed' | 'free_delivery';
export type PromoExpiryUnit = 'hours' | 'days' | 'months' | 'years';

export interface PromoRedemptionRecord {
  customerNumber: string;
  accountKeys: string[];
  orderId: string;
  orderNumber?: number;
  discountAmount: number;
  freeDelivery: boolean;
  redeemedAt: string;
}

export interface PromoCode {
  id: string;
  code: string;
  description?: string;
  type: PromoDiscountType;
  value: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number;
  allowWithSale: boolean;
  onePerCustomer: boolean;
  maxUses?: number;
  usedCount: number;
  usedByCustomers?: string[];
  usedByAccounts?: string[];
  redemptions?: PromoRedemptionRecord[];
  durationValue?: number;
  durationUnit?: PromoExpiryUnit;
  expiresAt?: string | null;
  active: boolean;
  showInAssistant?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerOrder {
  id: string;
  orderNumber: number; // 1, 2, 3...
  customerNumber: string;
  customerName: string;
  phone: string;
  district: string;
  municipality: string;
  wardNo: string;
  place?: string;
  pin?: DeliveryPin; // exact delivery spot the customer shared (optional)
  items: OrderItem[];
  subtotalPrice?: number; // gross active items subtotal before promoDiscount
  promoCode?: string;
  promoDiscount?: number;
  promoFreeDelivery?: boolean;
  promoUsageReleased?: boolean;
  totalPrice: number; // PRODUCTS only (after promoDiscount). What the customer pays = totalPrice + deliveryCharge (see src/utils/delivery.ts)
  deliveryCharge?: number; // the shop's delivery fee copied onto the order when it was created by the server (missing = none)
  status: OrderStatus;
  orderToken?: string; // Primary passkey/token for this order
  assignedRider?: string;
  /** Set by the manager app when an accepted order is being packed (the status stays 'accepted'). */
  packingAt?: string;
  createdAt: string;
  deliveredAt?: string;
  cancelledAt?: string;
  /** set by the server when the order is first accepted: the prices are locked from then on and count in Total Sales */
  acceptedAt?: string;
  /** set by the server when the order was sent out for delivery / delivered (the times shown in the order journey) */
  dispatchedAt?: string;
  completedAt?: string;
  rejectedAt?: string;
  rejectReason?: string;
  /** set when the manager declined the order because a product is out of stock; restockedAt is set when it came back */
  stockHold?: { products: { id: string; name: string; code: string }[]; by: string; at: string; restockedAt?: string; withOrder?: string };
  /** units reserved from live limited stock on order placement (Option B) */
  stockReserved?: Record<string, number>;
  /** true once reserved units have been restored on cancel/reject */
  stockReleased?: boolean;
  /** true once delivered so later returns never auto-restock without owner action */
  stockFinalized?: boolean;
  returnedAt?: string;
  serviceNotes?: string[];
  payment?: import('../payments/core').OrderPayment; // [payments] written only by the server
  updatedAt?: string; // set by the shared server whenever the order changes
}

export type StorePortal = 'customer' | 'owner' | 'service';

export interface StoreSettings {
  shopName: string;
  shopNameColor: string;
  location: string;
  logoUrl?: string;
  homeBannerUrl?: string;
  curvedTitle?: boolean;
  theme: 'light' | 'dark';
  phone: string;
  whatsapp: string;
  email: string;
  tiktokFb: string;
  /** Optional social links shown as icons at the bottom of the home page */
  facebookUrl?: string;
  instagramUrl?: string;
  tiktokUrl?: string;
  ownerId?: string;
  ownerPassword?: string;
  ownerPasswordHash?: string;
  serviceId?: string;
  servicePasskey?: string;
  servicePasskeyHash?: string;
  recoveryPhone: string;
  recoveryEmail?: string;
  deliveryFee?: number; // flat delivery fee per order in whole rupees, set by the owner (0 = free; never set = Rs. 100)
  deliveryInfo?: string; // Shown to customers: delivery areas, charges, days (typed by the owner)
  returnPolicy?: string; // Shown to customers: exchange / return rules (typed by the owner)
  privacyNotice?: string; // Shown to customers: what personal details the shop keeps and why (typed by the owner)
  defaultDeliveryPhone?: string;
  deliveryDriverPhones?: string[];
  isOwnerConfigured: boolean;
  cardBgColor?: string;
  cardOrderButtonColor?: string;
  cardOrderButtonText?: string;
  cardButtonTextColor?: string;
  cardPriceColor?: string;
  cardTextColor?: string;
  // Store Discount
  discountPercent?: number; // e.g. 20 for 20%
  isDiscountActive?: boolean;
  homeTheme?: string; // id from src/data/homeThemes.ts (home page background)
  // Category sale (owner 3-dot menu): fixed sale price and/or % off for chosen categories, optional timer
  categorySale?: import('../utils/pricing').CategorySale;
  // Festive & promotional storefront decoration (Owner -> Category Sales -> Decorate Page)
  pageDecor?: import('../data/pageDecorThemes').PageDecorSettings;
  // Custom Category Tiles added by Owner
  customCategories?: CustomCategoryTile[];
  // Category IDs removed/hidden by Owner (e.g. 'shoes', 'cap')
  removedCategoryIds?: string[];
  // Storefront animation controls controlled by the owner
  removeAnimation?: boolean;
  removedAnimations?: Partial<Record<AnimationKey, boolean>>;
  disabledAnimationClasses?: Record<string, boolean>;
  /** When true, hides the floating AI chatbot icon from the customer hub. */
  hideChatbot?: boolean;
  // The owner's full category + subcategory list (names, pictures, order, hidden, removed). Saved on the server and
  // read by both the owner screens and the customer shop. See src/data/categories.ts (resolveCategories).
  categoryTree?: any[];
  /** ISO timestamp of the last owner Total Sales & Sales Insights reset; only completed sales after this moment count. */
  salesResetAt?: string;
  /** Active Customer Shop grid-switch pop-up pack ('default' or an id from src/data/customGridPacks.ts) */
  customGridPackId?: string;
  /** Google Search & Product SEO configuration editable by the owner */
  seo?: StoreSeoSettings;
}

export interface StoreSeoSettings {
  /** Primary custom live domain origin (e.g. https://www.yourshop.com.np) stored in the live database so republishing never resets it */
  canonicalBaseUrl?: string;
  /** Additional trusted custom domain hostnames (e.g. ['yourshop.com.np', 'shop.yourbrand.com']) allowed for live requests and CSRF/SEO */
  customDomains?: string[];
  /** Custom homepage SEO title (recommended 35-60 characters) */
  siteTitle?: string;
  /** Custom homepage meta description (recommended 120-160 characters) */
  metaDescription?: string;
  /** Comma-separated focus keywords for Nepal clothing & fashion search */
  keywords?: string;
  /** Google Search Console HTML tag verification token */
  googleSiteVerification?: string;
  /** Optional custom title suffix for product/category pages (defaults to shopName) */
  titleSuffix?: string;
  /** Return/exchange window in days for Google Merchant Listings structured data */
  returnDays?: number;
  /** Estimated Nepal delivery window (min-max business days) */
  deliveryMinDays?: number;
  deliveryMaxDays?: number;
  /** Owner launch checklist completion toggles */
  launchChecklist?: Record<string, boolean>;
}

export type AnimationKey =
  | 'productAutoFlip'
  | 'shopNameBoard'
  | 'welcomeScreen'
  | 'saleEffects'
  | 'cartAndAssistant'
  | 'pageTransitions'
  | 'orderCelebration'
  | 'flyToBag'
  | 'favouriteHeartPop'
  | 'categoryTabSlide'
  | 'productCardReveal'
  | 'deliveryTrackerPulse';

export type DirectChatChannel = 'manager' | 'owner';

export interface DirectChatMessage {
  id: string;
  senderRole: 'customer' | 'manager' | 'owner';
  senderLabel: string;
  text: string;
  orderNumber?: number;
  createdAt: string;
  readAt?: string;
}

export interface DirectChatThread {
  channel?: DirectChatChannel;
  customerNumber: string;
  customerName: string;
  customerPhone: string;
  district: string;
  orderNumbers: number[];
  lastMessageAt: string;
  expiresAt: string;
  lastSender: 'customer' | 'manager' | 'owner';
  unreadForCustomer: number;
  unreadForManager: number;
  customerLastReadAt?: string;
  staffLastReadAt?: string;
  messages: DirectChatMessage[];
}
