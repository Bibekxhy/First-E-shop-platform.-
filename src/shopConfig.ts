// EVERYTHING THAT BELONGS TO ONE PARTICULAR SHOP IS HERE.
// To make a copy of this site for another shopkeeper: change the values below, then run
//   npx tsx scripts/apply_shop_config.ts        (rewrites the few files a browser reads before any code runs)
// and follow NEW_SHOP.md. The shop's own data (products, customers, orders, logins) is never in the code: it lives in data/ and the cloud copy.
// A shop name or phone number the owner saves in the app always wins over the starting values here.

export interface ShopConfig {
  /** the name on the phone's home screen, the browser tab and link previews */
  appName: string;
  /** the shop name a brand-new shop starts with */
  shopName: string;
  /** shown only if the shop name is empty */
  fallbackShopName: string;
  /** starting contact details of a brand-new shop (the owner changes them in Settings) */
  location: string;
  phone: string;
  whatsapp: string;
  tiktokFb: string;
  recoveryPhone: string;
  defaultDeliveryPhone: string;
  deliveryDriverPhones: string[];
  /** the shop's PUBLIC web address (https, no private preview address). Shared links, WhatsApp messages and their picture cards use it,
   *  because Google AI Studio's own preview address (ais-dev-....run.app) shows other people a "Cookie check" page instead of the shop. */
  siteUrl: string;
  /** names shown to the AI chatbot's provider and in the phone-app integration pages */
  chatbotTitle: string;
  chatbotReferer: string;
  integrationName: string;
  integrationApiTitle: string;
  /** the folder (inside the server user's home) of the server's own copy of the logins; a different name per shop if two shops ever share one machine */
  credentialsFolder: string;
}

export const SHOP: ShopConfig = {
  appName: 'Trend Ware Nepal',
  shopName: 'Trend Ware Nepal',
  fallbackShopName: 'Trend Ware Nepal',
  location: 'New Road, Kathmandu, Nepal',
  phone: '+977-9841000000',
  whatsapp: '+977-9712069706',
  tiktokFb: 'trendwear.nepal',
  recoveryPhone: '+977-9841000000',
  defaultDeliveryPhone: '9841234567',
  deliveryDriverPhones: ['9841234567'],
  siteUrl: 'https://nepaleshop.ai.studio',
  chatbotTitle: 'Trend Ware Nepal Chatbot',
  chatbotReferer: 'https://trendwearnepal.app',
  integrationName: 'Trend Ware Nepal',
  integrationApiTitle: 'Trend Ware Nepal API & Android Integration System',
  credentialsFolder: '.trendwear-shop'
};
