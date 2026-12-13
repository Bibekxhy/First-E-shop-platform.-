// Shared Supabase repository utility helpers (hashing, normalization, batched upserts/deletes).

import crypto from 'node:crypto';
import { isSupabaseConfigured, requireSupabaseAdmin, sanitizeErr } from '../supabaseAdmin.ts';

export function sha1(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex');
}

export function cleanInt(val: any, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function toIso(val: any, fallback?: string): string {
  if (val) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return fallback || new Date().toISOString();
}

export function normPhone(phone: any): string {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  return d.length > 10 ? d.slice(-10) : d;
}

export function normEmail(email: any): string {
  return String(email || '').trim().toLowerCase();
}

export async function upsertBatches(table: string, rows: any[], onConflict: string, batchSize = 200): Promise<void> {
  if (!rows.length || !isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await sb.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`${table} upsert failed: ${sanitizeErr(error)}`);
  }
}

export async function deleteByIds(table: string, column: string, ids: string[], batchSize = 200): Promise<void> {
  if (!ids.length || !isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    const { error } = await sb.from(table).delete().in(column, chunk);
    if (error) throw new Error(`${table} delete failed: ${sanitizeErr(error)}`);
  }
}
