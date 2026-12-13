import crypto from "crypto";
import { validateSafeUrl } from "@/lib/security/urlValidation";
import {
  checkRateLimit,
  checkRateLimitAsync,
  getClientIp,
  setAsyncRateLimitStore,
  SupabaseRateLimitStore,
  UpstashRateLimitStore,
} from "@/lib/security/rateLimit";
import {
  resolveApiKey,
  MissingApiKeyError,
  isMaskedOrInvalidKey,
} from "@/lib/security/apiKeyResolver";
import { encrypt, decrypt, safeDecrypt } from "@/lib/security/crypto";
import { mapRowToUserSettings, buildSettingsUpsert } from "@/modules/user/settings";
import type { UserSettingsRow } from "@/types/database.types";

describe("Security Hardening & Protection Tests", () => {
  describe("SSRF Protection & URL Validation", () => {
    it("allows valid localhost and custom Ollama base URLs in local environment", () => {
      const localhostRes = validateSafeUrl("http://localhost:11434");
      expect(localhostRes.isValid).toBe(true);
      expect(localhostRes.sanitizedUrl).toBe("http://localhost:11434");

      const ipRes = validateSafeUrl("http://127.0.0.1:11434/");
      expect(ipRes.isValid).toBe(true);
      expect(ipRes.sanitizedUrl).toBe("http://127.0.0.1:11434");
    });

    it("blocks localhost, 127.0.0.1, and ::1 when allowLocal is false", () => {
      const lh = validateSafeUrl("http://localhost:11434", { allowLocal: false });
      expect(lh.isValid).toBe(false);
      expect(lh.error).toMatch(/localhost|blocked/i);

      const ip = validateSafeUrl("http://127.0.0.1:11434", { allowLocal: false });
      expect(ip.isValid).toBe(false);
      expect(ip.error).toMatch(/loopback/i);

      const ipv6 = validateSafeUrl("http://[::1]:11434", { allowLocal: false });
      expect(ipv6.isValid).toBe(false);
      expect(ipv6.error).toMatch(/loopback/i);
    });

    it("rejects private IPv4 ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)", () => {
      const res10 = validateSafeUrl("http://10.0.0.1/api");
      expect(res10.isValid).toBe(false);
      expect(res10.error).toMatch(/private/i);

      const res172Start = validateSafeUrl("http://172.16.0.1:8080");
      expect(res172Start.isValid).toBe(false);
      expect(res172Start.error).toMatch(/private/i);

      const res172End = validateSafeUrl("http://172.31.255.255:8080");
      expect(res172End.isValid).toBe(false);
      expect(res172End.error).toMatch(/private/i);

      const res192 = validateSafeUrl("http://192.168.1.100");
      expect(res192.isValid).toBe(false);
      expect(res192.error).toMatch(/private/i);
    });

    it("blocks AWS/GCP/Azure link-local cloud metadata endpoints", () => {
      const awsRes = validateSafeUrl("http://169.254.169.254/latest/meta-data/");
      expect(awsRes.isValid).toBe(false);
      expect(awsRes.error).toMatch(/blocked|forbidden/i);

      const gcpRes = validateSafeUrl("http://metadata.google.internal/computeMetadata/v1/");
      expect(gcpRes.isValid).toBe(false);
      expect(gcpRes.error).toMatch(/blocked/i);
    });

    it("blocks IPv4-mapped IPv6, NAT64, ULA, IPv6 link-local, 0.0.0.0, and CGNAT bypass vectors", () => {
      const vectors = [
        "http://[::ffff:169.254.169.254]/latest/meta-data/",
        "http://[::ffff:a9fe:a9fe]/latest/meta-data/",
        "http://[64:ff9b::169.254.169.254]/latest/meta-data/",
        "http://[fc00::1]:11434",
        "http://[fd12:3456::1]:11434",
        "http://[fe80::1]:11434",
        "http://0.0.0.0:11434",
        "http://100.64.0.1:11434",
        "http://[::]:11434",
      ];
      for (const target of vectors) {
        const res = validateSafeUrl(target);
        expect(res.isValid).toBe(false);
      }

      const mappedLoopback = validateSafeUrl("http://[::ffff:127.0.0.1]:11434", { allowLocal: false });
      expect(mappedLoopback.isValid).toBe(false);
    });

    it("rejects non-HTTP protocols and malformed URLs", () => {
      expect(validateSafeUrl("file:///etc/passwd").isValid).toBe(false);
      expect(validateSafeUrl("ftp://evil.com/payload").isValid).toBe(false);
      expect(validateSafeUrl("javascript:alert(1)").isValid).toBe(false);
      expect(validateSafeUrl("").isValid).toBe(false);
    });
  });

  describe("API Key Resolver", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      delete process.env.GOOGLE_API_KEY;
      delete process.env.OPENAI_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      delete process.env.TAVILY_API_KEY;
    });

    afterAll(() => {
      process.env = originalEnv;
    });

    it("prioritizes explicitKey over userKey and environment", () => {
      process.env.OPENAI_API_KEY = "env-openai-key";
      const key = resolveApiKey("openai", {
        explicitKey: "explicit-key-123",
        userKey: "user-key-456",
      });
      expect(key).toBe("explicit-key-123");
    });

    it("falls back to userKey if explicitKey is absent or masked", () => {
      process.env.ANTHROPIC_API_KEY = "env-anthropic-key";
      const key = resolveApiKey("anthropic", {
        explicitKey: "••••••••••••",
        userKey: "user-decrypted-anthropic-key",
      });
      expect(key).toBe("user-decrypted-anthropic-key");
    });

    it("falls back to environment variable when explicit and user keys are absent", () => {
      process.env.OPENAI_API_KEY = "sk-from-env-var-999";
      const key = resolveApiKey("openai");
      expect(key).toBe("sk-from-env-var-999");
    });

    it("resolves google and gemini identically to GOOGLE_API_KEY", () => {
      process.env.GOOGLE_API_KEY = "google-secret-key-111";
      expect(resolveApiKey("gemini")).toBe("google-secret-key-111");
      expect(resolveApiKey("google")).toBe("google-secret-key-111");
    });

    it("resolves tavily to TAVILY_API_KEY", () => {
      process.env.TAVILY_API_KEY = "tvly-test-123";
      expect(resolveApiKey("tavily")).toBe("tvly-test-123");
    });

    it("throws MissingApiKeyError with clear message if no key found", () => {
      expect(() => resolveApiKey("openai")).toThrow(MissingApiKeyError);
      expect(() => resolveApiKey("openai")).toThrow(/No API key configured for provider "openai"/);
    });

    it("never logs or exposes raw key values in error messages", () => {
      try {
        resolveApiKey("anthropic");
      } catch (err) {
        expect(err).toBeInstanceOf(MissingApiKeyError);
        const msg = (err as Error).message;
        expect(msg).not.toContain("sk-");
        expect(msg).not.toContain("secret");
      }
    });

    it("validates masked and invalid keys properly", () => {
      expect(isMaskedOrInvalidKey("••••••••••••")).toBe(true);
      expect(isMaskedOrInvalidKey("key-with-•-bullet")).toBe(true);
      expect(isMaskedOrInvalidKey("")).toBe(true);
      expect(isMaskedOrInvalidKey(undefined)).toBe(true);
      expect(isMaskedOrInvalidKey("valid-key-abcdef-123456")).toBe(false);
    });
  });

  describe("API Rate Limiting & Client IP Extraction", () => {
    it("enforces sliding window limits and reports remaining quota", () => {
      const testIp = `test-ip-${Date.now()}`;
      const opt = { limit: 3, windowMs: 5000 };

      const r1 = checkRateLimit(testIp, opt);
      expect(r1.allowed).toBe(true);
      expect(r1.remaining).toBe(2);

      const r2 = checkRateLimit(testIp, opt);
      expect(r2.allowed).toBe(true);
      expect(r2.remaining).toBe(1);

      const r3 = checkRateLimit(testIp, opt);
      expect(r3.allowed).toBe(true);
      expect(r3.remaining).toBe(0);

      const r4 = checkRateLimit(testIp, opt);
      expect(r4.allowed).toBe(false);
      expect(r4.remaining).toBe(0);
      expect(r4.resetMs).toBeGreaterThan(0);
    });

    it("prefers trusted proxy headers and rightmost XFF IP against spoofing", () => {
      const spoofedReq = new Request("http://localhost/api/draft", {
        headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.42" },
      });
      expect(getClientIp(spoofedReq)).toBe("198.51.100.42");

      const vercelReq = new Request("http://localhost/api/draft", {
        headers: {
          "x-forwarded-for": "1.2.3.4",
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      });
      expect(getClientIp(vercelReq)).toBe("203.0.113.10");
    });

    it("SupabaseRateLimitStore delegates to atomic check_rate_limit RPC and enforces limits", async () => {
      const rpcMock = jest.fn().mockResolvedValue({
        data: [{ allowed: true, remaining: 4, reset_ms: 55_000 }],
        error: null,
      });
      const fakeClient = { rpc: rpcMock } as unknown as ConstructorParameters<typeof SupabaseRateLimitStore>[0];
      const store = new SupabaseRateLimitStore(fakeClient);

      const res = await store.check("draft_user_1", { limit: 5, windowMs: 60_000 });
      expect(rpcMock).toHaveBeenCalledWith("check_rate_limit", {
        p_key: "draft_user_1",
        p_limit: 5,
        p_window_ms: 60_000,
      });
      expect(res).toEqual({
        allowed: true,
        limit: 5,
        remaining: 4,
        resetMs: 55_000,
      });
    });

    it("UpstashRateLimitStore executes REST pipeline INCR/PEXPIRE/PTTL and computes remaining quota", async () => {
      const origFetch = globalThis.fetch;
      const fetchMock = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ result: 3 }, { result: 1 }, { result: 42_000 }],
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      try {
        const store = new UpstashRateLimitStore("https://example.upstash.io/", "test-token");
        const res = await store.check("publish_user:42", { limit: 2, windowMs: 60_000 });
        expect(fetchMock).toHaveBeenCalledWith(
          "https://example.upstash.io/pipeline",
          expect.objectContaining({
            method: "POST",
            headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
          })
        );
        expect(res).toEqual({
          allowed: false,
          limit: 2,
          remaining: 0,
          resetMs: 42_000,
        });
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it("checkRateLimitAsync falls back gracefully to in-memory store when distributed store throws", async () => {
      setAsyncRateLimitStore({
        check: jest.fn().mockRejectedValue(new Error("Simulated DB outage")),
      });
      try {
        const key = `fallback-key-${Date.now()}`;
        const r1 = await checkRateLimitAsync(key, { limit: 1, windowMs: 10_000 });
        expect(r1.allowed).toBe(true);
        const r2 = await checkRateLimitAsync(key, { limit: 1, windowMs: 10_000 });
        expect(r2.allowed).toBe(false);
      } finally {
        setAsyncRateLimitStore(null);
      }
    });
  });

  describe("Cryptographic Secret Handling", () => {
    const origKeys = process.env.ENCRYPTION_KEYS;
    const origKey = process.env.ENCRYPTION_KEY;

    afterEach(() => {
      if (origKeys === undefined) delete process.env.ENCRYPTION_KEYS;
      else process.env.ENCRYPTION_KEYS = origKeys;
      if (origKey === undefined) delete process.env.ENCRYPTION_KEY;
      else process.env.ENCRYPTION_KEY = origKey;
    });

    it("encrypts and decrypts secret strings faithfully with version prefix", () => {
      const secret = "sk-ant-api03-abcdef123456789";
      const encrypted = encrypt(secret);

      expect(encrypted).not.toBe(secret);
      expect(encrypted.split(".").length).toBe(3);
      expect(encrypted.startsWith("v1:")).toBe(true);

      const decrypted = decrypt(encrypted);
      expect(decrypted).toBe(secret);
    });

    it("fails closed on dotless plaintext instead of returning raw input", () => {
      expect(decrypt("sk-raw-unencrypted-secret")).toBe("");
      expect(safeDecrypt("sk-raw-unencrypted-secret")).toBe("");
    });

    it("supports ENCRYPTION_KEYS rotation and legacy SHA-256 ciphertexts", () => {
      const oldSecret = "old-encryption-secret-00000000000000000000000000000000";
      const newSecret = "new-encryption-secret-11111111111111111111111111111111";

      // Create a legacy unprefixed SHA-256 ciphertext with oldSecret
      const legacyKey = crypto.createHash("sha256").update(oldSecret).digest();
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", legacyKey, iv);
      let enc = cipher.update("legacy-token-value", "utf8", "hex");
      enc += cipher.final("hex");
      const legacyCiphertext = `${iv.toString("hex")}.${enc}.${cipher.getAuthTag().toString("hex")}`;

      process.env.ENCRYPTION_KEYS = `v2:${newSecret},v1:${oldSecret}`;
      const newEncrypted = encrypt("rotated-secret-value");
      expect(newEncrypted.startsWith("v2:")).toBe(true);
      expect(decrypt(newEncrypted)).toBe("rotated-secret-value");
      expect(decrypt(legacyCiphertext)).toBe("legacy-token-value");
    });

    it("safeDecrypt safely returns empty string on tampered ciphertext", () => {
      const tampered = "123456789012.abcdef.999999";
      const result = safeDecrypt(tampered);
      expect(result).toBe("");
    });
  });

  describe("Client Secret Stripping & Settings Masking", () => {
    it("masks encrypted api keys and tokens when returning to client", () => {
      const row: UserSettingsRow = {
        user_id: "user-123",
        llm_provider: "openai",
        llm_model: "gpt-4o",
        ollama_base_url: null,
        encrypted_api_key: encrypt("sk-proj-secret-key-12345"),
        encrypted_linkedin_token: encrypt("AQX-linkedin-oauth-token-999"),
        encrypted_tavily_key: null,
        encrypted_linkedin_refresh_token: null,
        linkedin_urn: "urn:li:person:abcdef",
        linkedin_token_expires_at: 1750000000,
        updated_at: new Date().toISOString(),
      };

      const mapped = mapRowToUserSettings(row);

      expect(mapped.apiKey).toBe("••••••••••••");
      expect(mapped.liToken).toBe("••••••••••••");
      expect(mapped.linkedInConnected).toBe(true);
      expect(mapped.liUrn).toBe("urn:li:person:abcdef");
    });

    it("preserves existing database secrets when masked placeholder is submitted", () => {
      const upsert = buildSettingsUpsert("user-123", {
        provider: "anthropic",
        apiKey: "••••••••••••",
        liToken: "••••••••••••",
        modelName: "claude-3-5-sonnet",
      });

      expect(upsert.encrypted_api_key).toBeUndefined();
      expect(upsert.encrypted_linkedin_token).toBeUndefined();
      expect(upsert.llm_provider).toBe("anthropic");
      expect(upsert.llm_model).toBe("claude-3-5-sonnet");
    });
  });
});
