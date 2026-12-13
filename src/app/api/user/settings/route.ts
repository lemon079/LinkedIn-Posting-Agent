import { NextResponse } from "next/server";
import crypto from "crypto";
import { getRequestAuth } from "@/modules/auth";
import {
  fetchUserSettingsRow,
  mapRowToUserSettings,
  saveUserSettings,
} from "@/modules/user";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { validateSafeUrl } from "@/lib/security/urlValidation";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";
import type { UserSettings } from "@/modules/user/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-UserSettings", requestId });
  const { user, client, authError } = await getRequestAuth(request);

  if (authError) {
    return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
  }

  if (!client || !user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }

  const rateCheck = await checkRateLimitAsync(`settings_get_${user.id}`, { limit: 60, windowMs: 60_000 });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many settings requests. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rateCheck.resetMs / 1000)) } }
    );
  }

  try {
    const data = await fetchUserSettingsRow(client, user.id);
    if (!data) {
      return NextResponse.json(
        {},
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    return NextResponse.json(mapRowToUserSettings(data), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Failed to load settings";
    log.error("Failed to fetch user settings", { userId: user.id, error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-UserSettings", requestId });
  const { user, client, authError } = await getRequestAuth(request);

  if (authError) {
    return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
  }

  if (!client || !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const rateCheck = await checkRateLimitAsync(`settings_post_${user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many settings updates. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rateCheck.resetMs / 1000)) } }
    );
  }

  try {
    const body = (await request.json()) as UserSettings;
    if (body.ollamaBaseUrl) {
      const urlCheck = validateSafeUrl(body.ollamaBaseUrl);
      if (!urlCheck.isValid) {
        return NextResponse.json(
          { error: urlCheck.error || "Invalid Ollama base URL." },
          { status: 400 }
        );
      }
      body.ollamaBaseUrl = urlCheck.sanitizedUrl;
    }

    await saveUserSettings(client, user.id, body);
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Failed to save settings";
    log.error("Failed to save user settings", { userId: user.id, error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
