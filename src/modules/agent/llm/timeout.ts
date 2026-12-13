import { isTransientAgentError } from "../core/errors";

export const DEFAULT_LLM_TIMEOUT_MS = 18000;
export const DRAFT_TIMEOUT_MS = 18000;
export const INTAKE_TIMEOUT_MS = 10000;
export const CRITIC_TIMEOUT_MS = 10000;
export const REFINE_TIMEOUT_MS = 12000;
export const GUARDRAIL_TIMEOUT_MS = 5000;
export const MIN_VIABLE_LLM_TIMEOUT_MS = 4000;

export function getRemainingTimeoutMs(
  deadlineTimestamp?: number | null,
  fallbackTimeoutMs: number = DEFAULT_LLM_TIMEOUT_MS,
  minTimeoutMs: number = MIN_VIABLE_LLM_TIMEOUT_MS
): number {
  if (!deadlineTimestamp) return fallbackTimeoutMs;
  const remaining = deadlineTimestamp - Date.now() - 1000;
  if (remaining <= minTimeoutMs) return minTimeoutMs;
  return Math.min(fallbackTimeoutMs, remaining);
}

export function isDeadlineExceeded(
  deadlineTimestamp?: number | null,
  minViableMs: number = MIN_VIABLE_LLM_TIMEOUT_MS
): boolean {
  if (!deadlineTimestamp) return false;
  return deadlineTimestamp - Date.now() - 1000 < minViableMs;
}

export function isTransientLLMError(error: unknown): boolean {
  return isTransientAgentError(error);
}

export async function invokeWithTimeout<T>(
  llmInvokePromise: Promise<T>,
  timeoutMs: number = DEFAULT_LLM_TIMEOUT_MS,
  abortController?: AbortController
): Promise<T> {
  if (abortController?.signal?.aborted) {
    throw new Error("LLM invocation was aborted prior to execution");
  }

  let timeoutHandle: NodeJS.Timeout;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      try {
        if (abortController && !abortController.signal.aborted) {
          abortController.abort();
        }
      } catch {
        // Ignore abort listener errors
      }
      reject(new Error(`LLM invocation timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (typeof timeoutHandle.unref === "function") {
      timeoutHandle.unref();
    }
  });

  try {
    return await Promise.race([llmInvokePromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle!);
  }
}

export interface RetryTimeoutOptions {
  timeoutMs?: number;
  maxRetries?: number;
  initialDelayMs?: number;
  deadlineTimestamp?: number | null;
  signal?: AbortSignal;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

export async function invokeWithRetryAndTimeout<T>(
  invokeFn: (signal: AbortSignal) => Promise<T>,
  opts: RetryTimeoutOptions = {}
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 1;
  const initialDelayMs = opts.initialDelayMs ?? 400;
  const configuredTimeout = opts.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      throw new Error("LLM invocation aborted by caller");
    }

    if (isDeadlineExceeded(opts.deadlineTimestamp)) {
      throw new Error("Pipeline latency deadline exceeded before starting LLM call");
    }

    const timeoutMs = getRemainingTimeoutMs(opts.deadlineTimestamp, configuredTimeout);
    const controller = new AbortController();

    const onParentAbort = () => {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    };
    if (opts.signal) {
      opts.signal.addEventListener("abort", onParentAbort, { once: true });
    }

    try {
      return await invokeWithTimeout(invokeFn(controller.signal), timeoutMs, controller);
    } catch (err) {
      lastError = err;
      const isTransient = isTransientLLMError(err);

      if (attempt < maxRetries && isTransient && !opts.signal?.aborted) {
        const delay = initialDelayMs * Math.pow(2, attempt) + Math.random() * 200;
        if (opts.deadlineTimestamp && Date.now() + delay + MIN_VIABLE_LLM_TIMEOUT_MS >= opts.deadlineTimestamp) {
          break;
        }
        if (opts.onRetry) {
          opts.onRetry(attempt + 1, err, delay);
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      break;
    } finally {
      if (opts.signal) {
        opts.signal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  throw lastError;
}
