// A signed-in person as the server remembers them (kept in memory and saved to sessions.json).
export interface ServerSession {
  token: string;
  role: 'owner' | 'service' | 'customer';
  userId: string;
  username?: string;
  customerNumber?: string;
  createdAt: number;
  expiresAt: number;
}
