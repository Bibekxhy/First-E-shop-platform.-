import type express from 'express';

export interface RouteSession {
  role: 'owner' | 'service' | 'customer' | 'driver';
  createdAt: number;
  expiresAt?: number;
  customerNumber?: string;
  driverId?: string;
  driverName?: string;
  districts?: string[];
  ownerSyncs?: number;
  token?: string;
  userId?: string;
  [key: string]: any;
}

export interface SharedRuntimeState {
  groups: any[] | null;
  settings: Record<string, any> | null;
  orders: any[];
  customers: any[];
  messages: any[];
  directChats?: any[];
  salesLedger: any[];
  feedback: any[];
  reports: any[];
  blacklistedPhones?: any[];
  blacklistedEmails?: any[];
  promos: any[];
  gv: number;
  sv: number;
  ov: number;
  mv: number;
  cv?: number;
  pv?: number;
  [key: string]: any;
}

export interface BaseRouteDeps {
  shared: SharedRuntimeState;
  getSessionFromRequest: (req: express.Request | any) => RouteSession | null;
  requireRole?: (...roles: Array<'owner' | 'service' | 'customer' | 'driver'>) => express.RequestHandler;
  requireSignedIn?: (req: express.Request | any, res: express.Response | any, next: express.NextFunction) => void;
  flushShared?: () => boolean;
  flushSharedAsync?: () => Promise<boolean>;
  persistShared?: () => void;
  broadcastRealtimeSync?: (...args: any[]) => void;
  findCustomerByNumber?: (num: string) => any | null;
  [key: string]: any;
}

export interface AiRoutesDeps extends Omit<BaseRouteDeps, 'getSessionFromRequest'> {
  getSessionFromRequest?: BaseRouteDeps['getSessionFromRequest'];
  requireRole: (...roles: any[]) => any;
  checkAIRateLimit: (req: any, res: any, next: any) => any;
  parseAndValidateImage: (
    rawImage: any,
    label?: string
  ) => { isValid: boolean; cleanBase64?: string; mimeType?: string; error?: string };
}

export interface PushRoutesDeps extends Omit<BaseRouteDeps, 'shared'> {
  shared?: SharedRuntimeState;
  requireRole: (...roles: any[]) => any;
}

export interface PromoRoutesDeps extends BaseRouteDeps {
  requireRole: (...roles: any[]) => any;
  requireSignedIn: (req: any, res: any, next: any) => void;
  flushShared: () => boolean;
  broadcastRealtimeSync: (...args: any[]) => void;
}

export interface CatalogResetRoutesDeps extends Omit<BaseRouteDeps, 'getSessionFromRequest'> {
  getSessionFromRequest?: BaseRouteDeps['getSessionFromRequest'];
  requireRole: (...roles: any[]) => any;
  trash: any;
  flushShared: () => boolean;
  IMG_DIR: string;
  broadcastRealtimeSync: (...args: any[]) => void;
  externalizePhotos: (groups: any[]) => any[];
}

export interface ChatMessageRoutesDeps extends BaseRouteDeps {
  requireSignedIn: (req: any, res: any, next: any) => void;
  flushShared: () => boolean;
  broadcastRealtimeSync: (...args: any[]) => void;
  persistShared: () => void;
}

export interface OrdersAndSyncRoutesDeps extends BaseRouteDeps {
  purgeExpiredOrders: () => void;
  wasBlacklistedReason: (req: any) => { blacklisted: boolean; reason: string };
  clearSessionCookie: (res: any) => void;
  persistShared: () => void;
  wasReplaced: (req: any) => boolean;
  customerStatsNow: () => any;
  publicSettings: (settings: any, isOwner?: boolean, isStaff?: boolean) => any;
  requireRole: (...roles: any[]) => any;
  externalizePhotos: (groups: any[]) => any[];
  trash: any;
  broadcastRealtimeSync: (...args: any[]) => void;
  SECRET_SETTING_KEYS: readonly string[] | Set<string>;
  emailQueue: any;
  flushShared: () => boolean;
  rejectIfBlacklistedSession: (req: any, res: any) => boolean;
  DEMO_ORDER_ID: RegExp;
  findProduct: (productId: string) => any;
  storeCustomerMessage: (msg: any) => any;
  productExists: (productId: string) => boolean;
  productNameOf: (productId: string, ...rest: any[]) => string;
  categoryOfProduct: (productId: string, ...rest: any[]) => string;
  pushToCloudAndWait: (reason: string) => Promise<any>;
}

export interface StockAndReviewRoutesDeps extends BaseRouteDeps {
  requireRole: (...roles: any[]) => any;
  setProductStock: (productId: string, outOfStock: boolean) => boolean;
  findProduct: (productId: string) => any;
  flushShared: () => boolean;
  broadcastRealtimeSync: (...args: any[]) => void;
  storeCustomerMessage: (msg: any) => any;
  persistShared: () => void;
  purgeExpiredOrders: () => void;
  productExists: (productId: string) => boolean;
  pushCustomerNow: (customerNumber: string, payload?: any) => void;
  productNameOf: (productId: string, ...rest: any[]) => string;
  rejectIfBlacklistedSession?: (req: any, res: any) => boolean;
}
