import type { StreamErrorCode } from "@/types/stream";

export interface AgentErrorDetails {
  status: "failed";
  code: StreamErrorCode;
  reason: string;
  retryable: boolean;
  retryAfterSeconds?: number;
  retryAfterMs?: number;
  failedNode?: string | null;
}

export class AgentPipelineError extends Error {
  readonly code: StreamErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
  readonly retryAfterMs?: number;
  readonly failedNode?: string | null;

  constructor(options: {
    message: string;
    code: StreamErrorCode;
    retryable: boolean;
    retryAfterSeconds?: number;
    retryAfterMs?: number;
    failedNode?: string | null;
  }) {
    super(options.message);
    this.name = "AgentPipelineError";
    this.code = options.code;
    this.retryable = options.retryable;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.retryAfterMs = options.retryAfterMs;
    this.failedNode = options.failedNode;
  }

  toDetails(): AgentErrorDetails {
    return {
      status: "failed",
      code: this.code,
      reason: this.message,
      retryable: this.retryable,
      retryAfterSeconds: this.retryAfterSeconds,
      retryAfterMs: this.retryAfterMs,
      failedNode: this.failedNode,
    };
  }
}

function extractRetryAfter(rawError: string): {
  retryAfterSeconds?: number;
  retryAfterMs?: number;
} {
  const match =
    rawError.match(/retry in ([\d.]+)s/i) || rawError.match(/retry after ([\d.]+)s/i);
  if (!match) return {};
  const parsedSec = parseFloat(match[1]);
  if (isNaN(parsedSec) || parsedSec <= 0) return {};
  return {
    retryAfterSeconds: Math.ceil(parsedSec),
    retryAfterMs: Math.round(parsedSec * 1000),
  };
}

export function classifyAgentError(
  error: unknown,
  failedNode?: string | null
): AgentErrorDetails {
  if (error instanceof AgentPipelineError) {
    const details = error.toDetails();
    return failedNode !== undefined && !details.failedNode
      ? { ...details, failedNode }
      : details;
  }

  const rawError = error instanceof Error ? error.message : String(error ?? "Unknown error");
  const lower = rawError.toLowerCase();
  const retryTiming = extractRetryAfter(rawError);

  let code: StreamErrorCode = "UNKNOWN";
  let retryable = false;

  if (
    lower.includes("quota exceeded") ||
    lower.includes("resource_exhausted") ||
    lower.includes("insufficient_quota") ||
    lower.includes("billing")
  ) {
    code = "QUOTA_EXCEEDED";
    retryable = false;
  } else if (
    lower.includes("guardrail violation") ||
    lower.includes("flagged as unsafe")
  ) {
    code = "CONTENT_UNSAFE";
    retryable = false;
  } else if (lower.includes("safety service unavailable")) {
    code = "SAFETY_SERVICE_UNAVAILABLE";
    retryable = true;
  } else if (
    lower.includes("unauthorized") ||
    lower.includes("401") ||
    lower.includes("api_key") ||
    lower.includes("forbidden")
  ) {
    code = "AUTH_ERROR";
    retryable = false;
  } else if (
    lower.includes("aborted") ||
    lower.includes("deadline exceeded")
  ) {
    code = "TIMEOUT";
    retryable = false;
  } else if (
    lower.includes("rate limit") ||
    lower.includes("429") ||
    lower.includes("too many requests")
  ) {
    code = "RATE_LIMIT";
    retryable = true;
  } else if (
    lower.includes("overloaded") ||
    lower.includes("503") ||
    lower.includes("529") ||
    lower.includes("high demand") ||
    lower.includes("spikes in demand")
  ) {
    code = "MODEL_OVERLOADED";
    retryable = true;
  } else if (
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("etimedout") ||
    lower.includes("econnreset")
  ) {
    code = "TIMEOUT";
    retryable = true;
  }

  return {
    status: "failed",
    code,
    reason: rawError,
    retryable,
    retryAfterSeconds: retryTiming.retryAfterSeconds,
    retryAfterMs: retryTiming.retryAfterMs,
    failedNode: failedNode ?? null,
  };
}

export function isTransientAgentError(error: unknown): boolean {
  if (!error) return false;
  const classified = classifyAgentError(error);
  return (
    classified.retryable &&
    (classified.code === "RATE_LIMIT" ||
      classified.code === "MODEL_OVERLOADED" ||
      classified.code === "TIMEOUT")
  );
}
