// Shapes shared by the chatbot server code and the chat widget.

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** A real product from the shop catalog, built by the server (never written by the AI). */
export interface ProductCard {
  id: string;
  name: string;
  groupName: string;
  category: string;
  subcategory?: string;
  gender: string;
  price: number; // price the customer pays now (discount applied)
  originalPrice?: number; // only set while a store discount is active
  sizes: string[];
  imageUrl: string | null;
  description: string;
  outOfStock?: boolean; // the shop marked it out of stock: it cannot be ordered
}

/** An order the customer can confirm with a button. Created by the server after checking the catalog. */
export interface OrderDraft {
  productId: string;
  name: string;
  imageUrl: string | null;
  category: string;
  size: string;
  quantity: number;
  basePrice: number; // catalog price per piece, the same value the normal order button sends
  unitPrice: number; // price per piece after the store discount
  total: number;
}

export interface ChatUsageSummary {
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  resetAt: number;
}

export interface ChatLimitStatus {
  ok: true;
  limited: boolean;
  reason?: 'customer' | 'global' | 'busy';
  window?: 'day' | 'minute';
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  retryAfterSeconds?: number;
  resetAt?: number;
}

export interface ChatResponse {
  ok: true;
  reply: string;
  cards: ProductCard[];
  orderDraft: OrderDraft | null;
  fixed?: boolean; // true when the answer was built from the shop settings (no AI call)
  fromCache?: boolean; // true when this is a saved reply (no AI call was made)
  usage?: ChatUsageSummary;
}

export interface ChatErrorResponse {
  ok: false;
  code: 'not_configured' | 'rate_limited' | 'busy' | 'quota' | 'timeout' | 'bad_request' | 'ai_error';
  error: string;
  retryAfterSeconds?: number;
  limitReached?: boolean;
  resetAt?: number;
}

export const CHAT_LIMITS = {
  maxMessages: 8, // conversation turns sent to Gemini
  maxCharsPerMessage: 600,
  maxTotalChars: 3000,
  maxOrderQuantity: 10,
  maxCards: 6
} as const;
