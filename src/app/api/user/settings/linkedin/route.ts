import { NextResponse } from "next/server";
import crypto from "crypto";
import { getRequestAuth } from "@/modules/auth";
import { disconnectLinkedInCredentials } from "@/modules/user";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request) {
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-UserSettingsLinkedIn", requestId });
  const { user, client, authError } = await getRequestAuth(request);

  if (authError) {
    return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
  }

  if (!client || !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const rateCheck = await checkRateLimitAsync(`settings_li_del_${user.id}`, { limit: 15, windowMs: 60_000 });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many disconnect requests. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(rateCheck.resetMs / 1000)) } }
    );
  }

  try {
    await disconnectLinkedInCredentials(client, user.id);
    log.info("Disconnected LinkedIn credentials", { userId: user.id });
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Failed to disconnect LinkedIn account";
    log.error("Failed to disconnect LinkedIn account", { userId: user.id, error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
