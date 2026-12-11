import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured = Boolean(url && anonKey);

// The anon key is public by design; every rule lives in Postgres RLS.
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

export const passwordLoginEnabled = import.meta.env.VITE_ENABLE_PASSWORD_LOGIN === 'true';
export const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined) ?? window.location.origin;

/** Throw Supabase errors so TanStack Query surfaces them. */
export function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** Page through a table past PostgREST's default 1000-row cap. */
export async function fetchAll<T>(table: string, select = '*'): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(
      await supabase
        .from(table)
        .select(select)
        .range(from, from + 999),
    ) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
