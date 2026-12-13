import { NextResponse } from "next/server";
import crypto from "crypto";
import { getRequestAuth } from "@/modules/auth/session";
import { publishDraft } from "@/modules/linkedin/publishService";
import { checkLocalSafetyRules } from "@/lib/security/safety";
import { resolveLinkedInCredentials } from "@/modules/user";
import { isValidUserStoragePath } from "@/modules/media/storage";
import { supabase } from "@/lib/supabase/server";
import { redactSecrets } from "@/lib/utils";
import { logger } from "@/lib/logger";
import { MAX_LINKEDIN_POST_CHARS } from "@/lib/constants";
import { validateSafeUrl } from "@/lib/security/urlValidation";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rateLimit";
import { config } from "@/config/env";
import type { PublishRequest } from "@/modules/linkedin/types";

export const maxDuration = 60;

interface PublishOutcome {
  status: number;
  body: {
    postUrl?: string;
    postUrn?: string;
    alreadyPublished?: boolean;
    error?: string;
  };
}

const inFlightPublishes = new Map<string, Promise<PublishOutcome>>();

async function tryCheckLedger(
  userId: string,
  threadId: string,
  idempotencyKey: string
): Promise<{ alreadyPublishedUrl?: string; inProgress?: boolean }> {
  if (!supabase) return {};
  try {
    const { data, error } = await supabase
      .from("publish_requests")
      .select("status, post_url")
      .eq("user_id", userId)
      .or(`thread_id.eq.${threadId},idempotency_key.eq.${idempotencyKey}`)
      .limit(1);

    if (error || !data || data.length === 0) return {};
    const existing = data[0];
    if (existing.status === "published" && existing.post_url) {
      return { alreadyPublishedUrl: existing.post_url };
    }
    if (existing.status === "in_progress") {
      return { inProgress: true };
    }
  } catch {
    // Graceful no-op if publish_requests table has not been migrated yet
  }
  return {};
}

async function tryRecordLedger(
  userId: string,
  threadId: string,
  idempotencyKey: string,
  status: "in_progress" | "published" | "failed",
  postUrl?: string,
  errorMessage?: string
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from("publish_requests").upsert(
      {
        user_id: userId,
        thread_id: threadId,
        idempotency_key: idempotencyKey,
        status,
        post_url: postUrl || null,
        error_message: errorMessage || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,thread_id" }
    );
  } catch {
    // Non-blocking if publish_requests table has not been migrated yet
  }
}

export async function POST(request: Request) {
  const startTime = Date.now();
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-Publish", requestId });
  log.info("Incoming post publish request received");

  try {
    const ip = getClientIp(request);
    const ipRateLimit = await checkRateLimitAsync(`publish_ip:${ip}`, {
      windowMs: 60 * 1000,
      limit: 20,
    });

    if (!ipRateLimit.allowed) {
      log.warn("Publish endpoint IP rate limit exceeded", { ip });
      return NextResponse.json(
        { error: "Too many publish requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(ipRateLimit.resetMs / 1000)) } }
      );
    }

    const body = (await request.json()) as PublishRequest;
    const { draft, threadId, files, topic, domain, critiqueScore } = body;
    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() ||
      body.idempotencyKey?.trim() ||
      threadId;

    if (!draft || !threadId) {
      log.error("Validation error: Missing threadId or draft");
      return NextResponse.json({ error: "Missing threadId or draft" }, { status: 400 });
    }

    const trimmedDraft = draft.trim();
    if (!trimmedDraft) {
      return NextResponse.json({ error: "Draft content cannot be empty." }, { status: 400 });
    }
    if (draft.length > MAX_LINKEDIN_POST_CHARS) {
      return NextResponse.json(
        { error: `Draft exceeds LinkedIn's ${MAX_LINKEDIN_POST_CHARS}-character limit (${draft.length} chars).` },
        { status: 400 }
      );
    }

    const safetyCheck = checkLocalSafetyRules(draft);
    if (!safetyCheck.safe) {
      log.warn("Blocked unsafe edited draft at publish boundary", { reason: safetyCheck.reason });
      return NextResponse.json(
        { error: `Guardrail violation: ${safetyCheck.reason}` },
        { status: 400 }
      );
    }

    const { user, client, authError } = await getRequestAuth(request);
    if (!user || authError) {
      log.warn("Rejecting publish request: user not authenticated", { error: authError });
      return NextResponse.json({ error: "Authentication required to publish." }, { status: 401 });
    }

    const userRateLimit = await checkRateLimitAsync(`publish_user:${user.id}`, {
      windowMs: 60 * 1000,
      limit: 10,
    });
    if (!userRateLimit.allowed) {
      log.warn("Publish endpoint user rate limit exceeded", { userId: user.id });
      return NextResponse.json(
        { error: "Too many publish requests. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(userRateLimit.resetMs / 1000)) } }
      );
    }

    if (files && Array.isArray(files) && files.length > 0) {
      const hasImages = files.some((f) => f.type?.startsWith("image/"));
      const hasDocs = files.some((f) => f.type && !f.type.startsWith("image/"));
      if (hasImages && hasDocs) {
        return NextResponse.json(
          { error: "LinkedIn does not allow mixing images and PDF documents in one post." },
          { status: 400 }
        );
      }

      for (const file of files) {
        if (file.storagePath && !isValidUserStoragePath(file.storagePath, user.id)) {
          log.error("Rejected cross-tenant or invalid media storagePath in publish payload", {
            userId: user.id,
            storagePath: file.storagePath,
          });
          return NextResponse.json(
            { error: "Forbidden media attachment storage path." },
            { status: 403 }
          );
        }

        if (file.readUrl) {
          const safeValidation = validateSafeUrl(file.readUrl, { allowLocal: false });
          if (!safeValidation.isValid) {
            log.error("Disallowed media readUrl in publish payload", { url: file.readUrl });
            return NextResponse.json(
              { error: `Invalid or disallowed media attachment URL: ${safeValidation.error || "Blocked URL"}` },
              { status: 400 }
            );
          }
          if (config.SUPABASE_URL) {
            try {
              const trustedHost = new URL(config.SUPABASE_URL).hostname.toLowerCase();
              const readUrlHost = new URL(file.readUrl).hostname.toLowerCase();
              if (readUrlHost !== trustedHost) {
                log.error("Untrusted media host in publish payload", { readUrlHost, trustedHost });
                return NextResponse.json(
                  {
                    error: `Disallowed media attachment host "${readUrlHost}". Host must match trusted Supabase storage host.`,
                  },
                  { status: 400 }
                );
              }
            } catch {
              return NextResponse.json(
                { error: "Invalid media attachment URL." },
                { status: 400 }
              );
            }
          }
        }
      }
    }

    const { liToken, liUrn } = await resolveLinkedInCredentials(request, client, user.id);
    if (!liToken || !liUrn) {
      log.error("LinkedIn credentials missing for user", { userId: user.id });
      return NextResponse.json(
        { error: "LinkedIn not connected. Please sign in with LinkedIn in Settings." },
        { status: 401 }
      );
    }

    const lockKey = `${user.id}:${threadId}`;
    const existingFlight = inFlightPublishes.get(lockKey);
    if (existingFlight) {
      log.info("Joining in-flight publish request for duplicate submission", { userId: user.id, threadId });
      const sharedOutcome = await existingFlight;
      return NextResponse.json(sharedOutcome.body, { status: sharedOutcome.status });
    }

    const ledgerState = await tryCheckLedger(user.id, threadId, idempotencyKey);
    if (ledgerState.alreadyPublishedUrl) {
      log.info("Returning idempotent cached publish URL from ledger", { userId: user.id, threadId });
      return NextResponse.json({
        postUrl: ledgerState.alreadyPublishedUrl,
        alreadyPublished: true,
      });
    }
    if (ledgerState.inProgress) {
      return NextResponse.json(
        { error: "A publish for this draft is already in progress. Please wait a moment." },
        { status: 409 }
      );
    }

    const executePublish = async (): Promise<PublishOutcome> => {
      await tryRecordLedger(user.id, threadId, idempotencyKey, "in_progress");

      const result = await publishDraft({
        userId: user.id,
        draft,
        liToken,
        liUrn,
        files: files || null,
        metadata: {
          topic,
          domain,
          critiqueScore,
        },
      });

      if (!result.ok) {
        const safeErr = redactSecrets(result.error);
        log.error("Publishing failed", { error: safeErr, durationMs: Date.now() - startTime });
        await tryRecordLedger(user.id, threadId, idempotencyKey, "failed", undefined, safeErr);
        return { status: 500, body: { error: safeErr } };
      }

      await tryRecordLedger(user.id, threadId, idempotencyKey, "published", result.postUrl);
      log.info("Publish request succeeded", { postUrl: result.postUrl, durationMs: Date.now() - startTime });
      return {
        status: 200,
        body: { postUrl: result.postUrl, postUrn: result.postUrn },
      };
    };

    const flightPromise = executePublish().finally(() => {
      inFlightPublishes.delete(lockKey);
    });
    inFlightPublishes.set(lockKey, flightPromise);

    const outcome = await flightPromise;
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (err: unknown) {
    const durationMs = Date.now() - startTime;
    const msg = err instanceof Error ? redactSecrets(err.message) : "Internal server error";
    log.error("Unhandled error during post publishing", { error: msg, durationMs });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
