import { createClient, type User } from "@supabase/supabase-js";
import { config } from "@/config/env";
import type { Database } from "@/types/database.types";
import { logger } from "@/lib/logger";

const log = logger.child({ module: "SupabaseServer" });

export const supabase =
  config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY
    ? createClient<Database>(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      })
    : null;

export function extractAuthToken(request: Request): string | undefined {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && bearer !== "undefined" && bearer !== "null") {
      return bearer;
    }
  }

  const cookiesHeader = request.headers.get("cookie") || "";
  const match = cookiesHeader.match(/(?:^|;\s*)(?:praxis_session|sb_access_token)=([^;]+)/);
  if (match) {
    try {
      const cookieToken = decodeURIComponent(match[1]).trim();
      if (cookieToken && cookieToken !== "undefined" && cookieToken !== "null") {
        return cookieToken;
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/**
 * Returns a request-scoped Supabase client forwarding the user's authorization JWT.
 * Fails closed (returns null) when a user token is provided but NEXT_PUBLIC_SUPABASE_ANON_KEY
 * is missing, preventing silent escalation to SUPABASE_SERVICE_ROLE_KEY.
 */
export function getSupabaseClient(token?: string) {
  if (!config.SUPABASE_URL) return null;

  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (token) {
    if (!anonKey) {
      log.error("NEXT_PUBLIC_SUPABASE_ANON_KEY is missing; refusing to escalate user request to service-role client");
      return null;
    }
    return createClient<Database>(config.SUPABASE_URL, anonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
  }

  if (!config.SUPABASE_SERVICE_ROLE_KEY) return null;

  return createClient<Database>(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export async function verifyAuth(request: Request): Promise<User | null> {
  if (!supabase) {
    return null;
  }

  const token = extractAuthToken(request);
  if (!token) {
    return null;
  }

  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(token);

    if (error || !user) {
      log.warn("Auth token validation failed", { error: error?.message || "User not found" });
      return null;
    }

    return user;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Token verification failed";
    log.error("Exception during token verification", { error: msg });
    return null;
  }
}
