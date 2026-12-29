// Type definitions for StoreContext, cleanly separated from provider implementation.

import type { GridColumnCount } from '../utils/galleryPinchMath';
import type {
  ApparelCategory,
  CustomerOrder,
  CustomerPreferences,
  CustomerProfile,
  GenderMode,
  OrderItem,
  ProductGroup,
  ProductItem,
  StoreSettings,
  StorePortal,
  CustomCategoryTile,
  ZoomedImageState,
  OrderStatus,
  DirectChatChannel,
  DirectChatThread,
  PromoDiscountType
} from '../types/store';
import type { ResolvedCategory } from '../data/categories';
import type { SmartSizeChartInput } from '../utils/sizeChart';
import type { GeminiSizeChartInference, SizeChartCategory } from '../services/sizeChartAiService';
import type { PriceInfo } from '../utils/pricing';
import type { BackupStats } from '../utils/shopBackup';
import type { ParsedSmtpError } from '../ops/smtpErrorParser';

export interface InboxMessage {
  id: string;
  kind: 'accepted' | 'delivered' | 'out_of_stock' | 'restocked' | 'rate';
  title: string;
  text: string;
  orderIds?: string[];
  productCodes?: string[];
  productIds?: string[];
  createdAt: string;
  readAt?: string;
}

export interface SizeChartAiStatus {
  pendingCount: number;
  lastInferred: {
    productName: string;
    chartCategory: SizeChartCategory;
    audienceLabel: string;
    garmentLabel: string;
    source: 'gemini' | 'local';
    reason: string;
  } | null;
}

export interface BlacklistedSessionNotice {
  reason?: string;
  message?: string;
  attemptedVia?: 'phone' | 'email' | 'signup' | 'session';
  identifier?: string;
}

export interface AppliedPromoSummary {
  promoCode: string;
  promoDiscount: number;
  promoFreeDelivery: boolean;
  subtotalPrice: number;
}

export interface PromoCheckResponse {
  ok: boolean;
  code?: string;
  type?: PromoDiscountType;
  promoDiscount?: number;
  freeDelivery?: boolean;
  finalSubtotal?: number;
  finalDeliveryFee?: number;
  totalPayable?: number;
  label?: string;
  reason?: string;
  alreadyUsed?: boolean;
}

/** A sign-in from a new device waits here until the owner approves it from an e-mail (see src/server/ownerApproval.ts). */
export interface OwnerApprovalPending {
  id: string;
  pollKey: string;
  emailHint: string;
  expiresInSeconds: number;
}

export interface CategoryResult {
  ok: boolean;
  error?: string;
  id?: string;
}

export interface StoreContextType {
  // Store Settings
  settings: StoreSettings;
  updateSetting: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
  updateSettings: (partial: Partial<StoreSettings>) => void;
  resetTotalSales: () => Promise<{ ok: boolean; error?: string; salesResetAt?: string }>;

  // Theme
  isDarkMode: boolean;
  toggleTheme: () => void;

  // Active View & Filters
  gender: GenderMode;
  setGender: (g: GenderMode) => void;
  selectedCategory: ApparelCategory | 'all';
  setSelectedCategory: (cat: ApparelCategory | 'all') => void;
  selectedSubcategory: string | 'all';
  setSelectedSubcategory: (sub: string | 'all') => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  productGridColumns: number;
  setProductGridColumns: (cols: number) => void;
  managerGridColumns: GridColumnCount;
  setManagerGridColumns: (cols: number) => void;

  // Catalog Data & Management
  groups: ProductGroup[];
  hasStagedChanges: boolean;
  publishChanges: () => void;
  revertChanges: () => void;
  addGroup: (group: Omit<ProductGroup, 'id' | 'items'>, initialItems?: Array<Omit<ProductItem, 'id' | 'groupId' | 'createdAt'>>) => void;
  updateGroup: (groupId: string, data: Partial<ProductGroup>) => void;
  deleteGroup: (groupId: string) => void;
  addItemToGroup: (groupId: string, item: Omit<ProductItem, 'id' | 'groupId' | 'createdAt'>) => void;
  updateItem: (itemId: string, data: Partial<ProductItem>) => void;
  deleteItem: (itemId: string) => { success: boolean; error?: string };

  // Customer State
  currentCustomer: CustomerProfile | null;
  savedCustomers: CustomerProfile[];
  registerCustomer: (profile: Omit<CustomerProfile, 'customerNumber' | 'createdAt'>, extra: { pin: string; email?: string; emailCode?: string; skipVerify?: boolean; googleIdToken?: string }) => Promise<{ customerNumber: string; username: string; error?: string; blacklisted?: boolean; blacklistReason?: string }>;
  /** logs in with the phone number + PIN. `needsPin`: this account has a PIN, ask for it. `needsSetup`: an older account that must now add a PIN / recovery e-mail. */
  loginCustomer: (identifier: string, pin?: string) => Promise<{ success: boolean; error?: string; needsPin?: boolean; needsSetup?: boolean; blacklisted?: boolean; blacklistReason?: string }>;
  /** sends a 6-digit code to an e-mail ('signup' = new account, 'email' = adding / changing the recovery e-mail while signed in) */
  sendCustomerEmailCode: (purpose: 'signup' | 'email', email: string) => Promise<{ ok: boolean; error?: string; errorDetail?: ParsedSmtpError | null; canSkip?: boolean; blacklisted?: boolean; blacklistReason?: string }>;
  /** forgot PIN, step 1: a code goes to the recovery e-mail saved on the account */
  loginUnified: (
    identifier: string,
    password?: string,
    backupCode?: string
  ) => Promise<{
    success: boolean;
    role?: 'customer' | 'owner' | 'service';
    error?: string;
    needsPin?: boolean;
    needsSetup?: boolean;
    blacklisted?: boolean;
    blacklistReason?: string;
    pending?: OwnerApprovalPending;
  }>;
  forgotCustomerPin: (phone: string) => Promise<{ ok: boolean; maskedEmail?: string; error?: string; errorDetail?: ParsedSmtpError | null; blacklisted?: boolean; blacklistReason?: string }>;
  /** forgot PIN, step 2: code + new PIN; on success the customer is signed in */
  resetCustomerPin: (phone: string, code: string, newPin: string) => Promise<{ ok: boolean; error?: string; blacklisted?: boolean; blacklistReason?: string }>;
  changeCustomerPin: (currentPin: string, newPin: string) => Promise<{ ok: boolean; error?: string }>;
  setCustomerRecoveryEmail: (email: string, opts: { code?: string; skipVerify?: boolean; currentPin?: string; googleIdToken?: string }) => Promise<{ ok: boolean; error?: string }>;
  /** true only after the shop server has confirmed this customer's session (a profile saved in the browser is never proof) */
  isCustomerAuthenticated: boolean;
  logoutCustomer: () => Promise<void> | void;
  sessionReplaced: boolean;
  dismissSessionReplaced: () => void;
  sessionBlacklisted: BlacklistedSessionNotice | null;
  dismissSessionBlacklisted: () => void;
  updateCustomerProfile: (data: Partial<CustomerProfile>) => Promise<{ ok: boolean; error?: string }>;
  updateCustomerPreferences: (prefs: Partial<CustomerPreferences>) => Promise<{ ok: boolean; error?: string }>;

  // Orders
  orders: CustomerOrder[];
  customerOrders: CustomerOrder[];
  cartPulseCount: number;
  placeOrder: (item: OrderItem | OrderItem[], promo?: AppliedPromoSummary) => { success: boolean; orderId?: string; token?: string; reason?: string };
  checkPromoCode: (
    code: string,
    opts:
      | { productId: string; comboPartId?: string; quantity: number }
      | { items: Array<{ productId: string; comboPartId?: string; quantity: number }> }
  ) => Promise<PromoCheckResponse>;
  cancelOrder: (orderId: string) => void;
  cancelOrderItem: (orderId: string, itemIndex: number) => void;
  cancelAllOrders: () => void;
  markOrderDone: (orderId: string) => void;

  // Pricing & Categories
  getEffectivePrice: (price: number, product?: { id?: string; category?: string; subcategory?: string; gender?: string }) => number;
  getPriceInfo: (product: { id?: string; price: number; category?: string; subcategory?: string; gender?: string }) => PriceInfo;
  addCustomCategoryTile: (tile: Omit<CustomCategoryTile, 'id'>) => void;
  removeCategoryTile: (categoryId: string) => void;
  restoreCategoryTile: (categoryId: string) => void;
  resetAllCategoryTitles: () => void;
  // The one category list shared by the owner screens and the customer shop (saved on the server in settings.categoryTree)
  categories: ResolvedCategory[]; // what customers see (hidden / removed left out)
  allCategories: ResolvedCategory[]; // everything, flagged (owner screens)
  addCategory: (input: { name: string; stickerUrl?: string; emoji?: string; description?: string }) => CategoryResult;
  updateCategory: (id: string, patch: { name?: string; stickerUrl?: string | null; description?: string; hidden?: boolean }) => CategoryResult;
  removeCategory: (id: string) => CategoryResult; // hides it from the shop; products are never touched; can be restored
  restoreCategory: (id: string) => CategoryResult;
  purgeCategory: (id: string) => CategoryResult; // erases a removed category for good - only when no product uses it
  moveCategory: (id: string, direction: 'up' | 'down') => CategoryResult;
  addSubcategory: (categoryId: string, input: { name: string; imageUrl?: string }) => CategoryResult;
  updateSubcategory: (categoryId: string, subId: string, patch: { name?: string; imageUrl?: string | null; hidden?: boolean }) => CategoryResult;
  removeSubcategory: (categoryId: string, subId: string) => CategoryResult;
  moveSubcategory: (categoryId: string, subId: string, direction: 'up' | 'down') => CategoryResult;
  isManageTitlesOpen: boolean;
  isCategorySaleOpen: boolean;
  /** Saves settings and waits until the server has them (false if it could not be reached in time). */
  saveSettingsNow: (partial: Partial<StoreSettings>, opts?: { deferBeforeMs?: number }) => Promise<boolean>;
  setIsCategorySaleOpen: (open: boolean) => void;
  setIsManageTitlesOpen: (open: boolean) => void;

  // Owner State
  isOwnerLoggedIn: boolean;
  /** true only on the very first visit: nothing cached yet and the first fetch has not answered */
  catalogLoading: boolean;
  loginOwner: (password: string, id?: string, backupCode?: string) => Promise<{ success: boolean; error?: string; pending?: OwnerApprovalPending }>;
  /** the e-mail approval of a new device: ask whether the owner has tapped "Yes, it is me" yet (signs in when approved) */
  pollOwnerApproval: (p: OwnerApprovalPending) => Promise<{ status: 'pending' | 'approved' | 'denied' | 'expired' | 'gone' | 'error' }>;
  resendOwnerApproval: (p: OwnerApprovalPending) => Promise<{ ok: boolean; error?: string; waitSeconds?: number }>;
  logoutOwner: () => void;
  changeOwnerPassword: (newPass: string, recoveryPhone: string) => Promise<any> | void;
  changeOwnerCredentials: (newId: string, newPass: string, recoveryPhone?: string, code?: string) => Promise<any> | void;
  customerLiveStats: { activeCustomers: number; totalRegisteredCustomers: number };

  // Active Modals & Zoom
  zoomedImage: ZoomedImageState | null;
  setZoomedImage: (img: ZoomedImageState | null) => void;
  orderTargetItem: ProductItem | null;
  setOrderTargetItem: (item: ProductItem | null) => void;
  editingItem: ProductItem | null;
  setEditingItem: (item: ProductItem | null) => void;
  isOrderManagerOpen: boolean;
  setIsOrderManagerOpen: (open: boolean) => void;
  isStoreCustomizerOpen: boolean;
  setIsStoreCustomizerOpen: (open: boolean) => void;
  isCustomerAuthOpen: boolean;
  setIsCustomerAuthOpen: (open: boolean) => void;
  isOwnerAuthOpen: boolean;
  setIsOwnerAuthOpen: (open: boolean) => void;
  isSlideMenuOpen: boolean;
  setIsSlideMenuOpen: (open: boolean) => void;
  isOwnerProfileOpen: boolean;
  setIsOwnerProfileOpen: (open: boolean) => void;
  isEditProfileOpen: boolean;
  setIsEditProfileOpen: (open: boolean) => void;
  isCustomerOrdersOpen: boolean;
  setIsCustomerOrdersOpen: (open: boolean) => void;
  isPromoCodesOpen: boolean;
  setIsPromoCodesOpen: (open: boolean) => void;
  currentScreen: 'welcome' | 'store';
  /** true once the server has said who is signed in (after a refresh the hub waits for this) */
  authChecked: boolean;
  setCurrentScreen: (screen: 'welcome' | 'store') => void;

  // Dedicated Portals: Customer, Owner, Customer Service
  activePortal: StorePortal;
  setActivePortal: (portal: StorePortal) => void;

  // Owner Product Management
  addNewProduct: (productData: Omit<ProductItem, 'id' | 'createdAt'>) => void;
  pendingDeleteProduct: ProductItem | null;
  setPendingDeleteProduct: (product: ProductItem | null) => void;
  confirmDeleteProduct: () => { success: boolean; error?: string };
  isAddProductOpen: boolean;
  setIsAddProductOpen: (open: boolean) => void;
  productDraft: {
    name?: string;
    price?: number;
    category?: ApparelCategory;
    subcategory?: string;
    gender?: GenderMode;
    availableSizes?: string[];
  } | null;
  setProductDraft: (draft: {
    name?: string;
    price?: number;
    category?: ApparelCategory;
    subcategory?: string;
    gender?: GenderMode;
    availableSizes?: string[];
  } | null) => void;
  isAddGroupOpen: boolean;
  setIsAddGroupOpen: (open: boolean) => void;
  floatingGroup: ProductGroup | null;
  setFloatingGroup: (group: ProductGroup | null) => void;
  uploadCategory: ApparelCategory;
  setUploadCategory: (cat: ApparelCategory) => void;
  addGroupWithItems: (data: {
    name: string;
    category: ApparelCategory;
    subcategory?: string;
    gender: GenderMode;
    price: number;
    description?: string;
    availableSizes?: string[];
    sizeChart?: string;
    images: string[];
    pairs?: Array<[string, string]>; // Front + Back pairs: one product card per pair
  }) => void;
  addImagesToGroup: (groupId: string, newImages: string[]) => void;
  deleteChoiceFromGroup: (groupId: string, itemId: string, imageUrl?: string) => { success: boolean; closedGroup?: boolean };
  addImagesToProduct: (productId: string, newImages: string[]) => void;
  replaceProductImage: (productId: string, oldImageUrl: string, newImageUrl: string) => void;
  replaceProductBack: (productId: string, index: number, newBackUrl: string) => void;
  deleteProductImage: (productId: string, imageUrl: string) => { success: boolean };
  addMultipleIndividualProducts: (productsData: Array<Omit<ProductItem, 'id' | 'createdAt'>>) => void;
  addBulkProducts: (productsData: Array<Omit<ProductItem, 'id' | 'createdAt' | 'groupId'> & { groupId?: string }>) => { success: boolean; count: number };

  // Gemini Smart Size Chart Service Layer
  inferProductSizeChart: (input: SmartSizeChartInput) => Promise<GeminiSizeChartInference>;
  sizeChartAiStatus: SizeChartAiStatus;

  // Customer Service & Delivery Desk State
  isServiceLoggedIn: boolean;
  loginService: (passkey: string, id?: string) => Promise<{ success: boolean; error?: string }>;
  logoutService: () => void;
  changeServicePasskey: (newPasskey: string) => Promise<any> | void;
  changeServiceCredentials: (newId: string, newPasskey: string, code?: string) => Promise<any> | void;
  updateOrderStatus: (orderId: string, status: OrderStatus, riderName?: string) => void;
  batchUpdateOrderStatus: (orderIds: string[], status: OrderStatus, riderName?: string) => void;
  batchMarkOrderPacking: (orderIds: string[]) => void;
  addOrderServiceNote: (orderId: string, note: string) => void;
  isServiceAuthOpen: boolean;
  setIsServiceAuthOpen: (open: boolean) => void;

  // Shop Data Backup, Restore & Delete-all-products
  exportShopDataBackup: (onProgress?: (done: number, total: number) => void) => Promise<(BackupStats & { url?: string; fileName?: string }) | null>;
  shrinkExistingPhotos: () => Promise<{ count: number; beforeKB: number; afterKB: number }>;
  restoreShopDataBackup: (
    jsonText: string,
    onProgress?: (done: number, total: number) => void,
    options?: { ignoreChecksumMismatch?: boolean; onStage?: (label: string, percent: number) => void }
  ) => Promise<{
    success: boolean;
    error?: string;
    needsConfirm?: boolean; // the file's own checksum does not match its content (damaged or edited by hand)
    counts?: { products: number; groups: number };
    verified?: boolean;
    localOnly?: boolean;
    photosMissing?: number;
  }>;
  getShopDataResetPreview: () => {
    productGroupsCount: number;
    productItemsCount: number;
    ordersCount: number;
    customerSessionActive: boolean;
    activeCustomerName?: string;
    storageKeysTargeted: string[];
  };
  startShopDataResetTimer: () => Promise<{ ok: boolean; requiredSeconds: number; error?: string }>;
  cancelShopDataResetTimer: () => void;
  executeApprovedShopDataReset: () => Promise<{
    success: boolean;
    error?: string;
    deletedCount: { products: number; groups: number; photos: number };
  }>;
  isDataResetModalOpen: boolean;
  setIsDataResetModalOpen: (open: boolean) => void;

  // Exit portal back to main selection
  exitCurrentPortal: () => void;
  /** the signed-in customer's inbox (kept on the server against the account; shows on any device) */
  inboxMessages: InboxMessage[];
  markInboxRead: (ids: string[]) => void;
  markOutOfStock: (orderId: string, productIds: string[]) => Promise<{ ok: boolean; error?: string; partial?: boolean; remainingCount?: number; alsoDeclined?: number; alsoPartial?: number }>;
  restockProduct: (productId: string, restockQty?: number | null) => Promise<{ ok: boolean; error?: string; customersTold?: number; orders?: number; appliedQty?: number | null }>;
  restockOrders: (orderIds: string[]) => Promise<{ ok: boolean; error?: string; customersTold?: number; orders?: number; productsBack?: number }>;
  // Temporary Customer <-> Owner / Manager Direct Messaging (auto-deletes 24h after conversation stops)
  directChatThread: DirectChatThread | null;
  customerChatThreads: DirectChatThread[];
  customerChatThreadsByChannel: { owner: DirectChatThread | null; manager: DirectChatThread | null };
  customerChatChannel: DirectChatChannel;
  setCustomerChatChannel: (channel: DirectChatChannel) => void;
  directChatThreads: DirectChatThread[];
  chatUnreadCount: number;
  canCustomerDirectChat: boolean;
  isCustomerChatOpen: boolean;
  customerChatOrderRef: number | null;
  openCustomerChat: (orderNumber?: number, channel?: DirectChatChannel) => void;
  closeCustomerChat: () => void;
  isManagerChatOpen: boolean;
  setIsManagerChatOpen: (open: boolean) => void;
  sendDirectChatMessage: (
    text: string,
    targetCustomerNumber?: string,
    orderNumber?: number,
    channel?: DirectChatChannel
  ) => Promise<{ ok: boolean; error?: string }>;
  markDirectChatRead: (targetCustomerNumber?: string, channel?: DirectChatChannel) => Promise<void>;
}
