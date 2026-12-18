import { createClient } from "@supabase/supabase-js";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const PRODUCT_IMAGES_BUCKET = "product-images";
export const VIDEOS_BUCKET = "videos";

type SupabaseEnv = { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string };

// Mirrors src/lib/prisma.ts's getDb() — reading plain `process.env.X` for a Worker secret is
// not the OpenNext-documented access pattern (see https://opennext.js.org/cloudflare/bindings,
// which calls for getCloudflareContext().env for every binding, including secrets) and was
// unreliable here in production even though the secret was set via `wrangler secret put`.
// Falls back to process.env outside the Workers runtime (plain `next dev`, and the standalone
// scripts/compress-existing-images.ts maintenance script).
function resolveCredentials(): { url?: string; key?: string } {
  try {
    const { env } = getCloudflareContext();
    const e = env as SupabaseEnv;
    if (e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY) return { url: e.SUPABASE_URL, key: e.SUPABASE_SERVICE_ROLE_KEY };
  } catch {
    // Not running under the OpenNext Cloudflare runtime — fall through to process.env.
  }
  return { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
}

/** Server-only client using the service role key — never import from client code. */
export function supabaseAdmin() {
  const { url, key } = resolveCredentials();
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
  return createClient(url, key, { auth: { persistSession: false } });
}
