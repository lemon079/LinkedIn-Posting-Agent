import type { User } from "@supabase/supabase-js";
import { extractAuthToken, getSupabaseClient, verifyAuth } from "@/lib/supabase/server";

export function getBearerToken(request: Request): string | undefined {
  return extractAuthToken(request);
}

export async function getRequestAuth(request: Request): Promise<{
  user: User | null;
  token: string | undefined;
  client: ReturnType<typeof getSupabaseClient>;
  authError?: string;
  isAnonymous: boolean;
}> {
  const token = extractAuthToken(request);
  const user = await verifyAuth(request);
  const client = token && user ? getSupabaseClient(token) : null;

  const authError = token && !user ? "Invalid or expired session token" : undefined;

  return {
    user,
    token,
    client,
    authError,
    isAnonymous: !token && !user,
  };
}
