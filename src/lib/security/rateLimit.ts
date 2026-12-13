import { supabase } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

/**
 * Sliding Window Rate Limiter with bounded LRU memory cap and O(1) amortized queue eviction,
 * plus free distributed adapters (Upstash Redis REST API or Supabase Postgres atomic RPC).
 */

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
}

export interface RateLimitStore {
  check(identifier: string, options: RateLimitOptions): RateLimitResult;
}

export interface AsyncRateLimitStore {
  check(identifier: string, options: RateLimitOptions): Promise<RateLimitResult>;
}

interface RateLimitRecord {
  timestamps: number[];
  head: number;
}

const MAX_ENTRIES = 10_000;
const CLEANUP_INTERVAL_MS = 300_000;
const UPSTASH_TIMEOUT_MS = 2_000;
const RPC_RETRY_COOLDOWN_MS = 60_000;

export class BoundedMemoryRateLimitStore implements RateLimitStore {
  private readonly store = new Map<string, RateLimitRecord>();

  constructor() {
    if (typeof setInterval !== "undefined") {
      const cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, record] of this.store.entries()) {
          while (record.head < record.timestamps.length && now - record.timestamps[record.head] >= CLEANUP_INTERVAL_MS) {
            record.head++;
          }
          if (record.head >= record.timestamps.length) {
            this.store.delete(key);
          } else if (record.head > 64) {
            record.timestamps = record.timestamps.slice(record.head);
            record.head = 0;
          }
        }
      }, CLEANUP_INTERVAL_MS);

      if (cleanupTimer && typeof cleanupTimer.unref === "function") {
        cleanupTimer.unref();
      }
    }
  }

  check(identifier: string, options: RateLimitOptions): RateLimitResult {
    const now = Date.now();
    const { limit, windowMs } = options;

    let record = this.store.get(identifier);
    if (record) {
      // Refresh LRU position
      this.store.delete(identifier);
      this.store.set(identifier, record);
    } else {
      if (this.store.size >= MAX_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
      record = { timestamps: [], head: 0 };
      this.store.set(identifier, record);
    }

    // Advance head pointer past expired timestamps (O(1) amortized)
    while (record.head < record.timestamps.length && now - record.timestamps[record.head] >= windowMs) {
      record.head++;
    }

    // Compact occasionally to avoid unbounded dead prefix
    if (record.head > 0 && record.head * 2 >= record.timestamps.length) {
      record.timestamps = record.timestamps.slice(record.head);
      record.head = 0;
    }

    const activeCount = record.timestamps.length - record.head;
    if (activeCount >= limit) {
      const oldestTimestamp = record.timestamps[record.head];
      const resetMs = Math.max(0, windowMs - (now - oldestTimestamp));
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetMs,
      };
    }

    record.timestamps.push(now);
    const remaining = Math.max(0, limit - (activeCount + 1));
    return {
      allowed: true,
      limit,
      remaining,
      resetMs: windowMs,
    };
  }
}

export class UpstashRateLimitStore implements AsyncRateLimitStore {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(restUrl: string, restToken: string) {
    this.baseUrl = restUrl.replace(/\/+$/, "");
    this.token = restToken;
  }

  async check(identifier: string, options: RateLimitOptions): Promise<RateLimitResult> {
    const key = `praxis:rl:${identifier}`;
    const res = await fetch(`${this.baseUrl}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", key],
        ["PEXPIRE", key, options.windowMs, "NX"],
        ["PTTL", key],
      ]),
      signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`Upstash REST rate limit failed with status ${res.status}`);
    }

    const payload = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    const count = Number(payload?.[0]?.result);
    if (!Number.isFinite(count) || count < 1) {
      throw new Error("Upstash REST rate limit returned invalid INCR count");
    }

    const rawPttl = Number(payload?.[2]?.result);
    const resetMs = Number.isFinite(rawPttl) && rawPttl > 0 ? rawPttl : options.windowMs;

    return {
      allowed: count <= options.limit,
      limit: options.limit,
      remaining: Math.max(0, options.limit - count),
      resetMs,
    };
  }
}

export class SupabaseRateLimitStore implements AsyncRateLimitStore {
  private readonly client: SupabaseClient<Database>;
  private rpcUnavailableUntil = 0;

  constructor(client: SupabaseClient<Database>) {
    this.client = client;
  }

  async check(identifier: string, options: RateLimitOptions): Promise<RateLimitResult> {
    if (Date.now() < this.rpcUnavailableUntil) {
      throw new Error("Supabase check_rate_limit RPC temporarily bypassed");
    }

    const { data, error } = await this.client.rpc("check_rate_limit", {
      p_key: identifier,
      p_limit: options.limit,
      p_window_ms: options.windowMs,
    });

    if (error) {
      if (error.code === "42883" || error.code === "PGRST202") {
        this.rpcUnavailableUntil = Date.now() + RPC_RETRY_COOLDOWN_MS;
      }
      throw new Error(`Supabase check_rate_limit RPC error: ${error.message}`);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") {
      throw new Error("Supabase check_rate_limit RPC returned empty payload");
    }

    return {
      allowed: row.allowed,
      limit: options.limit,
      remaining: Math.max(0, Number(row.remaining ?? 0)),
      resetMs: Math.max(0, Number(row.reset_ms ?? options.windowMs)),
    };
  }
}

const memoryStore = new BoundedMemoryRateLimitStore();
let activeStore: RateLimitStore = memoryStore;
let customAsyncStore: AsyncRateLimitStore | null = null;
let cachedUpstashStore: { key: string; store: UpstashRateLimitStore } | null = null;
let cachedSupabaseStore: SupabaseRateLimitStore | null = null;

export function setRateLimitStore(store: RateLimitStore): void {
  activeStore = store;
}

export function setAsyncRateLimitStore(store: AsyncRateLimitStore | null): void {
  customAsyncStore = store;
}

export function checkRateLimit(
  identifier: string,
  options: RateLimitOptions = { limit: 30, windowMs: 60_000 }
): RateLimitResult {
  return activeStore.check(identifier, options);
}

function resolveDistributedStore(): AsyncRateLimitStore | null {
  if (customAsyncStore) {
    return customAsyncStore;
  }
  if (process.env.NODE_ENV === "test") {
    return null;
  }

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    const cacheKey = `${upstashUrl}:${upstashToken.slice(0, 8)}`;
    if (!cachedUpstashStore || cachedUpstashStore.key !== cacheKey) {
      cachedUpstashStore = {
        key: cacheKey,
        store: new UpstashRateLimitStore(upstashUrl, upstashToken),
      };
    }
    return cachedUpstashStore.store;
  }

  if (supabase) {
    if (!cachedSupabaseStore) {
      cachedSupabaseStore = new SupabaseRateLimitStore(supabase);
    }
    return cachedSupabaseStore;
  }

  return null;
}

/**
 * Distributed rate limit check. Uses Upstash Redis REST when configured,
 * otherwise Supabase Postgres atomic RPC when Supabase is configured,
 * falling back transparently to the bounded in-memory store on errors or in tests.
 */
export async function checkRateLimitAsync(
  identifier: string,
  options: RateLimitOptions = { limit: 30, windowMs: 60_000 }
): Promise<RateLimitResult> {
  const distributed = resolveDistributedStore();
  if (!distributed) {
    return activeStore.check(identifier, options);
  }

  try {
    return await distributed.check(identifier, options);
  } catch {
    return activeStore.check(identifier, options);
  }
}

/**
 * Extracts client IP preferring platform-verified headers over client-spoofable
 * leftmost X-Forwarded-For values.
 */
export function getClientIp(request: Request): string {
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const parts = vercelForwarded.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }

  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp?.trim()) {
    return cfIp.trim();
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp?.trim()) {
    return realIp.trim();
  }

  // Use rightmost entry appended by the trusted reverse proxy, never client-controlled leftmost
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }

  return "127.0.0.1";
}
