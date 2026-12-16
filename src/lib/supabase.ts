import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const env = (import.meta as { env?: Record<string, string | undefined> }).env;
const rawUrlInput = env?.VITE_SUPABASE_URL?.trim() || '';
const rawAnonKey = env?.VITE_SUPABASE_ANON_KEY?.trim() || '';

export function normalizeSupabaseUrl(value: string): string {
  if (!value) return '';
  try {
    const u = new URL(value);
    const validProtocol =
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
    if (!validProtocol) return '';
    return u.origin;
  } catch {
    return '';
  }
}

export const supabaseUrlOrigin: string = normalizeSupabaseUrl(rawUrlInput);

export const isSupabaseConfigured: boolean = Boolean(supabaseUrlOrigin && rawAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrlOrigin, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
