import { NextResponse } from "next/server";
import crypto from "crypto";
import { getRequestAuth } from "@/modules/auth";
import { getSignedUploadUrl } from "@/modules/media";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rateLimit";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

export async function GET(request: Request) {
  const startTime = Date.now();
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-MediaSign", requestId });

  const clientIp = getClientIp(request);
  const ipRate = await checkRateLimitAsync(`media_sign_ip_${clientIp}`, { limit: 60, windowMs: 60_000 });
  if (!ipRate.allowed) {
    return NextResponse.json(
      { error: "Too many media upload requests. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(ipRate.resetMs / 1000)) } }
    );
  }

  log.info("Incoming signed upload URL request received");
  try {
    const { searchParams } = new URL(request.url);
    const filename = searchParams.get("filename");
    const mimeType = searchParams.get("mimeType")?.toLowerCase().trim();

    if (!filename || !mimeType) {
      log.error("Validation error: Missing filename or mimeType");
      return NextResponse.json({ error: "Missing filename or mimeType" }, { status: 400 });
    }

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      log.warn(`Validation error: Unsupported or dangerous mimeType "${mimeType}"`);
      return NextResponse.json(
        {
          error: `Unsupported media type "${mimeType}". Allowed types: image/jpeg, image/png, image/webp, image/gif, application/pdf.`,
        },
        { status: 400 }
      );
    }

    const { user, authError } = await getRequestAuth(request);
    if (authError) {
      log.warn("Rejecting media sign request with expired or invalid auth token", { error: authError });
      return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
    }
    if (!user) {
      log.error("Authentication error: User is not authenticated");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userRate = await checkRateLimitAsync(`media_sign_user_${user.id}`, { limit: 30, windowMs: 60_000 });
    if (!userRate.allowed) {
      return NextResponse.json(
        { error: "Too many media upload requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(userRate.resetMs / 1000)) } }
      );
    }

    log.info("Requesting signed URL", { userId: user.id, filename, mimeType });
    const result = await getSignedUploadUrl(filename, mimeType, user.id);
    const durationMs = Date.now() - startTime;

    if (result.error || !result.uploadUrl) {
      const safeErr = redactSecrets(result.error || "Failed to generate signed URL");
      log.error("Service call failed to generate signed URL", { error: safeErr, durationMs });
      return NextResponse.json({ error: safeErr }, { status: 500 });
    }

    log.info("Signed upload URL successfully generated", {
      storagePath: result.storagePath,
      userId: user.id,
      durationMs,
    });
    return NextResponse.json({
      uploadUrl: result.uploadUrl,
      storagePath: result.storagePath,
      readUrl: result.readUrl,
    });
  } catch (err: unknown) {
    const durationMs = Date.now() - startTime;
    const msg = err instanceof Error ? redactSecrets(err.message) : "Unknown error";
    log.error("Media sign handler failed", { error: msg, durationMs });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
