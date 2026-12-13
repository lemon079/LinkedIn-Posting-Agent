import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function stripAnsi(text: string): string {
  if (!text || typeof text !== "string") return text;
  if (!text.includes("\x1b")) return text;
  return text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

const FAST_SECRET_SIGNAL_RE =
  /\x1b|AIza|sk-|tvly-|ghp_|gho_|github_pat_|xox[baprs]-|AQ|eyJ|Bearer\s|=/i;

export function redactSecrets(text: string): string {
  if (!text || typeof text !== "string") return text;
  if (!FAST_SECRET_SIGNAL_RE.test(text)) return text;

  let redacted = stripAnsi(text);

  // Google Gemini API keys
  redacted = redacted.replace(/AIzaSy[a-zA-Z0-9_-]{20,50}/g, "[REDACTED_API_KEY]");

  // OpenAI & Anthropic API keys
  redacted = redacted.replace(/sk-(?:ant-|proj-)?[a-zA-Z0-9_-]{20,}/g, "[REDACTED_API_KEY]");

  // Tavily API keys
  redacted = redacted.replace(/tvly-(?:dev-|prod-)?[a-zA-Z0-9_-]{12,}/g, "[REDACTED_API_KEY]");

  // GitHub and Slack tokens
  redacted = redacted.replace(/(?:ghp_|gho_|github_pat_)[a-zA-Z0-9_]{16,}/g, "[REDACTED_TOKEN]");
  redacted = redacted.replace(/xox[baprs]-[a-zA-Z0-9-]{12,}/g, "[REDACTED_TOKEN]");

  // Standalone JWTs (header.payload.signature)
  redacted = redacted.replace(
    /\beyJ[a-zA-Z0-9_-]{8,}\.eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\b/g,
    "[REDACTED_JWT]"
  );

  // LinkedIn OAuth tokens
  redacted = redacted.replace(/AQ[a-zA-Z0-9_-]{40,}/g, "[REDACTED_TOKEN]");

  // Bearer tokens in headers or strings
  redacted = redacted.replace(/Bearer\s+[a-zA-Z0-9._~+/-]+=*/gi, "Bearer [REDACTED_TOKEN]");

  // Generic key=value credentials
  redacted = redacted.replace(
    /(api_key|apikey|token|secret|password|authorization|client_secret)=["']?[a-zA-Z0-9_.-]{8,}["']?/gi,
    "$1=[REDACTED]"
  );

  // Signed URL query parameters
  redacted = redacted.replace(
    /(^|[?&])((?:sig|signature|X-Amz-Signature|token|access_token|key|api_key|auth)=)[^&\s"'>]+/gi,
    "$1$2[REDACTED]"
  );

  return redacted;
}

const SENSITIVE_KEY_RE = /password|secret|apikey|api_key|token|auth|authorization/i;

export function sanitizeLogData<T>(data: T): T {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data === "string") {
    return redactSecrets(data) as unknown as T;
  }

  if (typeof data === "number" || typeof data === "boolean") {
    return data;
  }

  if (data instanceof Error) {
    return {
      name: data.name,
      message: redactSecrets(data.message),
      stack: data.stack ? redactSecrets(data.stack) : undefined,
    } as unknown as T;
  }

  if (Array.isArray(data)) {
    return data.map((item) => sanitizeLogData(item)) as unknown as T;
  }

  if (typeof data === "object") {
    const sanitizedObj: Record<string, unknown> = {};
    const record = data as Record<string, unknown>;
    for (const key in record) {
      if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
      if (SENSITIVE_KEY_RE.test(key)) {
        sanitizedObj[key] = "[REDACTED]";
      } else {
        sanitizedObj[key] = sanitizeLogData(record[key]);
      }
    }
    return sanitizedObj as T;
  }

  return data;
}

export function sanitizeUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.search) {
      return `${parsed.origin}${parsed.pathname}?${redactSecrets(parsed.search.slice(1))}`;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return redactSecrets(rawUrl);
  }
}

export function cleanErrorMessage(rawError: string): string {
  if (!rawError) return "An unexpected error occurred.";

  const safeError = redactSecrets(rawError);
  const err = safeError.toLowerCase();

  if (
    err.includes("model") &&
    (err.includes("not found") ||
      err.includes("not_found") ||
      err.includes("does not exist") ||
      err.includes("404") ||
      err.includes("unsupported") ||
      err.includes("unknown model"))
  ) {
    return "The selected model was not found, is unsupported, or has not been pulled/installed.";
  }

  if (
    err.includes("key") &&
    (err.includes("invalid") ||
      err.includes("not found") ||
      err.includes("bad") ||
      err.includes("401") ||
      err.includes("403") ||
      err.includes("unauthorized") ||
      err.includes("api_key"))
  ) {
    return "Invalid API Key. Please check your credentials and try again.";
  }

  if (
    err.includes("fetch failed") ||
    err.includes("econnrefused") ||
    err.includes("enotfound") ||
    err.includes("failed to fetch") ||
    err.includes("network") ||
    err.includes("timeout") ||
    err.includes("unreachable")
  ) {
    return "Network connection failed. Please check your internet connection or verify if the service is active.";
  }

  if (
    err.includes("rate limit") ||
    err.includes("ratelimit") ||
    err.includes("quota") ||
    err.includes("429") ||
    err.includes("resource_exhausted") ||
    err.includes("insufficient_quota") ||
    err.includes("exhausted") ||
    err.includes("billing")
  ) {
    const retryMatch = safeError.match(/(?:retry|wait|try again)\s+(?:in|after)\s+~?([0-9.]+)\s*s(?:econds?)?/i);
    if (retryMatch && retryMatch[1]) {
      const sec = Math.ceil(parseFloat(retryMatch[1]));
      return `API rate limit reached, retry in ~${sec}s or switch providers in Settings.`;
    }
    return "API rate limit or usage quota exceeded. Please check your billing profile, try again later, or switch providers in Settings.";
  }

  if (safeError.length < 120) {
    return safeError;
  }

  return "An unexpected error occurred. Please verify your settings and try again.";
}
