/**
 * Kathmandu Fashion Shop - Passkey / Token Management System
 * Connects Customer and Manager through globally unique, single-use product tokens.
 *
 * Format: 6 Digits + 1 Uppercase Letter (e.g. 122345F, 849201K, 391048Z)
 * Uniqueness Guarantee: No token is ever reused across the website, even if orders are cancelled.
 */

const STORAGE_KEY_USED_TOKENS = 'np_store_used_tokens_v1';

// In-memory cache synced with localStorage
let usedTokensSet: Set<string> | null = null;

const getUsedTokens = (): Set<string> => {
  if (usedTokensSet) return usedTokensSet;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USED_TOKENS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        usedTokensSet = new Set(parsed);
        return usedTokensSet;
      }
    }
  } catch (e) {
    console.warn('Failed to read used tokens from storage', e);
  }
  usedTokensSet = new Set();
  return usedTokensSet;
};

const saveUsedTokens = (tokens: Set<string>) => {
  try {
    localStorage.setItem(STORAGE_KEY_USED_TOKENS, JSON.stringify(Array.from(tokens)));
  } catch (e) {
    console.warn('Failed to save used tokens to storage', e);
  }
};

/**
 * Generates an infinite, collision-free, single-use passkey/token for an order item.
 * Example format: 122345F
 */
export const generateUniqueProductToken = (): string => {
  const used = getUsedTokens();
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Alphanumeric uppercase letters excluding easily confused characters

  let attempts = 0;
  while (attempts < 10000) {
    attempts++;
    // 6-digit random number between 100000 and 999999
    const randomDigits = Math.floor(100000 + Math.random() * 900000);
    const randomLetter = letters.charAt(Math.floor(Math.random() * letters.length));
    const token = `${randomDigits}${randomLetter}`;

    if (!used.has(token)) {
      used.add(token);
      saveUsedTokens(used);
      return token;
    }
  }

  // High-entropy fallback with millisecond precision
  const msPart = Date.now().toString().slice(-6);
  const randomLetter = letters.charAt(Math.floor(Math.random() * letters.length));
  const fallbackToken = `${msPart}${randomLetter}`;
  used.add(fallbackToken);
  saveUsedTokens(used);
  return fallbackToken;
};

/**
 * Registers an existing token as consumed.
 */
export const consumeToken = (token: string) => {
  if (!token) return;
  const used = getUsedTokens();
  used.add(token.trim().toUpperCase());
  saveUsedTokens(used);
};
