import { NextResponse } from "next/server";
import crypto from "crypto";
import { checkConnection } from "@/modules/agent/llm/health";
import { getRequestAuth } from "@/modules/auth";
import { redactSecrets } from "@/lib/utils";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rateLimit";
import { supabase } from "@/lib/supabase/server";
import { fetchUserSettingsRow } from "@/modules/user/settings";
import { safeDecrypt } from "@/lib/security/crypto";
import { logger } from "@/lib/logger";
import type { HealthRequest } from "@/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const startTime = Date.now();
  let dbStatus: "ok" | "unconfigured" | "degraded" = "unconfigured";

  if (supabase) {
    try {
      const { error } = await supabase.from("user_settings").select("user_id").limit(1);
      dbStatus = error ? "degraded" : "ok";
    } catch {
      dbStatus = "degraded";
    }
  }

  const latencyMs = Date.now() - startTime;
  const healthy = dbStatus !== "degraded";

  return NextResponse.json(
    {
      ok: healthy,
      status: healthy ? "healthy" : "degraded",
      checks: {
        supabase: dbStatus,
      },
      latencyMs,
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-HealthCheck", requestId });

  const clientIp = getClientIp(request);
  const ipRateCheck = await checkRateLimitAsync(`health_ip_${clientIp}`, { limit: 60, windowMs: 60_000 });
  if (!ipRateCheck.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many health check requests. Please wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(ipRateCheck.resetMs / 1000)) } }
    );
  }

  try {
    const { user, client, authError } = await getRequestAuth(request);
    if (authError) {
      return NextResponse.json(
        { ok: false, error: "Session expired. Please sign in again." },
        { status: 401 }
      );
    }
    if (!user) {
      return NextResponse.json(
        { ok: false, error: "Authentication required for provider health checks." },
        { status: 401 }
      );
    }

    const userRateCheck = await checkRateLimitAsync(`health_user_${user.id}`, { limit: 30, windowMs: 60_000 });
    if (!userRateCheck.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many health check requests. Please wait a minute and try again." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(userRateCheck.resetMs / 1000)) } }
      );
    }

    const body = (await request.json()) as HealthRequest;
    const { provider, apiKey, model, ollamaBaseUrl, useSavedKey } = body;
    if (!provider) {
      return NextResponse.json({ ok: false, error: "Missing provider" }, { status: 400 });
    }

    let resolvedApiKey = apiKey;
    const isMasked = !apiKey || apiKey === "••••••••••••" || apiKey.includes("•") || /[^\x00-\xFF]/.test(apiKey);

    if ((useSavedKey || isMasked) && provider !== "ollama") {
      const dbClient = client || supabase;
      if (dbClient) {
        const row = await fetchUserSettingsRow(dbClient, user.id);
        if (row?.encrypted_api_key) {
          const decrypted = safeDecrypt(row.encrypted_api_key);
          if (decrypted && !decrypted.includes("•")) {
            resolvedApiKey = decrypted;
          }
        }
      }

      if (resolvedApiKey && (resolvedApiKey === "••••••••••••" || resolvedApiKey.includes("•"))) {
        resolvedApiKey = undefined;
      }
    }

    const result = await checkConnection(provider, resolvedApiKey, model, ollamaBaseUrl);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Health check failed";
    log.error("Provider health check failed", { error: msg });
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
