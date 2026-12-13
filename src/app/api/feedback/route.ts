import { NextResponse } from "next/server";
import crypto from "crypto";
import { Client } from "langsmith";
import { getRequestAuth } from "@/modules/auth";
import { logger } from "@/lib/logger";
import { redactSecrets } from "@/lib/utils";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rateLimit";

const MAX_COMMENT_LENGTH = 1000;
const MAX_RUN_ID_LENGTH = 128;

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-Feedback", requestId });

  const clientIp = getClientIp(request);
  const ipRate = await checkRateLimitAsync(`feedback_ip_${clientIp}`, { limit: 60, windowMs: 60_000 });
  if (!ipRate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(ipRate.resetMs / 1000)) } }
    );
  }

  try {
    const { user, authError } = await getRequestAuth(request);
    if (authError) {
      return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
    }
    if (!user) {
      return NextResponse.json({ error: "Authentication required to submit feedback." }, { status: 401 });
    }

    const userRate = await checkRateLimitAsync(`feedback_user_${user.id}`, { limit: 30, windowMs: 60_000 });
    if (!userRate.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(userRate.resetMs / 1000)) } }
      );
    }

    const body = await request.json();
    const { runId, score, value, comment } = body as {
      runId?: string;
      score?: number;
      value?: string;
      comment?: string;
    };

    const trimmedRunId = typeof runId === "string" ? runId.trim() : "";
    if (!trimmedRunId || trimmedRunId.length > MAX_RUN_ID_LENGTH) {
      return NextResponse.json({ error: "runId (string) is required" }, { status: 400 });
    }
    if (typeof score !== "number" || (score !== 0 && score !== 1)) {
      return NextResponse.json({ error: "score must be 0 or 1" }, { status: 400 });
    }
    if (comment !== undefined && (typeof comment !== "string" || comment.length > MAX_COMMENT_LENGTH)) {
      return NextResponse.json(
        { error: `comment must be a string up to ${MAX_COMMENT_LENGTH} characters` },
        { status: 400 }
      );
    }

    const client = new Client();
    await client.createFeedback(trimmedRunId, "user_rating", {
      score,
      value: value ?? (score === 1 ? "positive" : "negative"),
      comment: comment ?? undefined,
    });

    log.info("User feedback recorded", {
      userId: user.id,
      runId: trimmedRunId,
      score,
      value: value ?? (score === 1 ? "positive" : "negative"),
    });
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? redactSecrets(err.message) : "Unknown error";
    log.error("Feedback submission failed", { error: msg });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
