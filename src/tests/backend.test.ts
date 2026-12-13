/**
 * @jest-environment node
 */
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

import { GET as healthCheckGet, POST as healthCheckPost } from "@/app/api/health-check/route";
import { POST as draftPost } from "@/app/api/draft/route";
import { POST as publishPost } from "@/app/api/publish/route";
import { POST as feedbackPost } from "@/app/api/feedback/route";
import { GET as settingsGet, POST as settingsPost } from "@/app/api/user/settings/route";
import { DELETE as settingsLinkedInDelete } from "@/app/api/user/settings/linkedin/route";
import { GET as mediaUploadSign } from "@/app/api/media/upload/sign/route";
import { agent } from "@/modules/agent";
import { publishDraft } from "@/modules/linkedin/publishService";
import { checkConnection } from "@/modules/agent/llm/health";
import { verifyAuth, getSupabaseClient } from "@/lib/supabase/server";
import { getSignedUploadUrl } from "@/modules/media";
import { encrypt } from "@/lib/security/crypto";
import { config } from "@/config/env";

jest.mock("@/modules/agent", () => ({
  agent: {
    invoke: jest.fn(),
    streamEvents: jest.fn(),
  },
  checkConnection: jest.fn(),
}));

jest.mock("@/modules/linkedin/publishService", () => ({
  publishDraft: jest.fn(),
}));

jest.mock("@/modules/agent/llm/health", () => ({
  checkConnection: jest.fn(),
}));

jest.mock("@/lib/supabase/server", () => {
  const actual = jest.requireActual("@/lib/supabase/server");
  return {
    ...actual,
    supabase: null,
    verifyAuth: jest.fn(),
    getSupabaseClient: jest.fn(),
  };
});

jest.mock("@/modules/media", () => ({
  getSignedUploadUrl: jest.fn(),
  deleteStorageFile: jest.fn(),
}));

jest.mock("@/lib/security/crypto", () => ({
  encrypt: (val: string) => `encrypted-${val}`,
  decrypt: (val: string) => (val ? val.replace("encrypted-", "") : ""),
  safeDecrypt: (val: string) => (val ? val.replace("encrypted-", "") : ""),
}));

describe("Backend API Endpoints", () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    delete (global as unknown as Record<string, unknown>).window;
    delete (globalThis as unknown as Record<string, unknown>).window;
    jest.clearAllMocks();
    jest.resetAllMocks();
    (verifyAuth as jest.Mock).mockResolvedValue(null);
    (getSupabaseClient as jest.Mock).mockReturnValue(null);
  });

  describe("GET & POST /api/health-check", () => {
    test("GET returns readiness payload with latencyMs", async () => {
      const response = await healthCheckGet();
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.ok).toBe(true);
      expect(json.status).toBe("healthy");
      expect(typeof json.latencyMs).toBe("number");
    });

    test("POST returns 401 when unauthenticated", async () => {
      const request = new Request("http://localhost/api/health-check", {
        method: "POST",
        body: JSON.stringify({ provider: "gemini", apiKey: "mock-key" }),
      });

      const response = await healthCheckPost(request);
      expect(response.status).toBe(401);
      expect(checkConnection).not.toHaveBeenCalled();
    });

    test("POST returns 400 on missing provider when authenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-hc-1" });
      const request = new Request("http://localhost/api/health-check", {
        method: "POST",
        headers: { Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({}),
      });

      const response = await healthCheckPost(request);
      expect(response.status).toBe(400);

      const json = await response.json();
      expect(json.ok).toBe(false);
      expect(json.error).toBe("Missing provider");
    });

    test("POST invokes checkConnection and returns success status when authenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-hc-2" });
      (checkConnection as jest.Mock).mockResolvedValue({ ok: true });

      const request = new Request("http://localhost/api/health-check", {
        method: "POST",
        headers: { Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({ provider: "gemini", apiKey: "mock-key" }),
      });

      const response = await healthCheckPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.ok).toBe(true);
      expect(checkConnection).toHaveBeenCalledWith("gemini", "mock-key", undefined, undefined);
    });
  });

  describe("POST /api/feedback", () => {
    test("returns 401 when unauthenticated", async () => {
      const request = new Request("http://localhost/api/feedback", {
        method: "POST",
        body: JSON.stringify({ runId: "run-123", score: 1 }),
      });

      const response = await feedbackPost(request);
      expect(response.status).toBe(401);
    });
  });

  describe("user settings API", () => {
    test("GET returns 401 if unauthenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue(null);

      const request = new Request("http://localhost/api/user/settings");
      const response = await settingsGet(request);
      expect(response.status).toBe(401);
    });

    test("POST returns 401 if unauthenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue(null);

      const request = new Request("http://localhost/api/user/settings", {
        method: "POST",
        body: JSON.stringify({ provider: "gemini" }),
      });
      const response = await settingsPost(request);
      expect(response.status).toBe(401);
    });

    test("DELETE /api/user/settings/linkedin returns 401 if unauthenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue(null);
      const request = new Request("http://localhost/api/user/settings/linkedin", {
        method: "DELETE",
      });
      const response = await settingsLinkedInDelete(request);
      expect(response.status).toBe(401);
    });

    test("GET returns mapped credentials on authenticated database call", async () => {
      const mockUser = { id: "test-user-id" };
      const mockSettings = {
        llm_provider: "openai",
        llm_model: "gpt-4",
        ollama_base_url: "http://localhost:11434",
        encrypted_api_key: encrypt("open-key"),
        encrypted_linkedin_token: encrypt("li-token"),
        linkedin_urn: "urn:li:person:123",
      };

      const mockSupabase = {
        from: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: mockSettings, error: null }),
      };

      (verifyAuth as jest.Mock).mockResolvedValue(mockUser);
      (getSupabaseClient as jest.Mock).mockReturnValue(mockSupabase);

      const request = new Request("http://localhost/api/user/settings", {
        headers: { Authorization: "Bearer mock-token" },
      });

      const response = await settingsGet(request);
      const json = await response.json();
      expect(response.status).toBe(200);
      expect(json).toMatchObject({
        provider: "openai",
        apiKey: "••••••••••••",
        modelName: "gpt-4",
        ollamaBaseUrl: "http://localhost:11434",
        liToken: "••••••••••••",
        liUrn: "urn:li:person:123",
        linkedInConnected: true,
      });
    });

    test("POST upserts updated user parameters in database", async () => {
      const mockUser = { id: "test-user-id" };
      const mockSupabase = {
        from: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
        upsert: jest.fn().mockResolvedValue({ error: null }),
        insert: jest.fn().mockResolvedValue({ error: null }),
        update: jest.fn().mockResolvedValue({ error: null }),
      };

      (verifyAuth as jest.Mock).mockResolvedValue(mockUser);
      (getSupabaseClient as jest.Mock).mockReturnValue(mockSupabase);

      const request = new Request("http://localhost/api/user/settings", {
        method: "POST",
        headers: { Authorization: "Bearer mock-token" },
        body: JSON.stringify({
          provider: "gemini",
          apiKey: "my-key",
          modelName: "gemini-3.7-flash",
          ollamaBaseUrl: "http://localhost:11434",
        }),
      });

      const response = await settingsPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.ok).toBe(true);
      expect(mockSupabase.from).toHaveBeenCalledWith("user_settings");
    });

    test("POST rejects unsafe metadata URL in ollamaBaseUrl", async () => {
      const mockUser = { id: "test-user-ssrf" };
      const mockSupabase = { from: jest.fn() };
      (verifyAuth as jest.Mock).mockResolvedValue(mockUser);
      (getSupabaseClient as jest.Mock).mockReturnValue(mockSupabase);

      const request = new Request("http://localhost/api/user/settings", {
        method: "POST",
        headers: { Authorization: "Bearer mock-token" },
        body: JSON.stringify({
          provider: "ollama",
          ollamaBaseUrl: "http://169.254.169.254/latest/meta-data/",
        }),
      });

      const response = await settingsPost(request);
      expect(response.status).toBe(400);
      expect(mockSupabase.from).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/draft", () => {
    test("rejects unauthenticated request even with spoofed x-linkedin-token and server LINKEDIN_ACCESS_TOKEN", async () => {
      const origToken = config.LINKEDIN_ACCESS_TOKEN;
      (config as unknown as Record<string, unknown>).LINKEDIN_ACCESS_TOKEN = "server-env-li-token";
      try {
        (verifyAuth as jest.Mock).mockResolvedValue(null);
        const request = new Request("http://localhost/api/draft", {
          method: "POST",
          headers: { "x-linkedin-token": "spoofed-header-token" },
          body: JSON.stringify({ topic: "Tech Trends", context: "Be professional" }),
        });

        const response = await draftPost(request);
        expect(response.status).toBe(401);
        expect(agent.streamEvents).not.toHaveBeenCalled();
      } finally {
        (config as unknown as Record<string, unknown>).LINKEDIN_ACCESS_TOKEN = origToken;
      }
    });

    test("runs stateless state graph and returns draft from root on_chain_end for authenticated user", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-draft-1" });
      (agent.streamEvents as jest.Mock).mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          yield {
            event: "on_chain_start",
            name: "LangGraph",
            run_id: "root-run-1",
          };
          yield {
            event: "on_chain_end",
            name: "LangGraph",
            run_id: "root-run-1",
            data: {
              output: {
                postContent: "Mock Draft content",
                error: null,
                reasoningSteps: [{ title: "Outline & Planning", output: "Planning output" }],
              },
            },
          };
        },
      });

      const request = new Request("http://localhost/api/draft", {
        method: "POST",
        headers: { Authorization: "Bearer valid-jwt" },
        body: JSON.stringify({ topic: "Tech Trends", context: "Be professional" }),
      });

      const response = await draftPost(request);
      expect(response.status).toBe(200);

      const text = await response.text();
      const finalLine = text.split("\n").find((l) => l.startsWith("data: ") && l.includes('"type":"final"'));
      expect(finalLine).toBeDefined();

      const finalJson = JSON.parse(finalLine!.slice(6));
      expect(finalJson.draft).toBe("Mock Draft content");
      expect(finalJson.reasoningSteps).toEqual([{ title: "Outline & Planning", output: "Planning output" }]);
      expect(agent.streamEvents).toHaveBeenCalled();
    });

    test("returns 401 when authentication is missing", async () => {
      const request = new Request("http://localhost/api/draft", {
        method: "POST",
        body: JSON.stringify({ topic: "Tech Trends", context: "Be professional" }),
      });

      const response = await draftPost(request);
      expect(response.status).toBe(401);
      const data = await response.json();
      expect(data.error).toContain("LinkedIn");
    });
  });

  describe("POST /api/publish", () => {
    test("returns 400 on missing parameters", async () => {
      const request = new Request("http://localhost/api/publish", {
        method: "POST",
        body: JSON.stringify({ threadId: "123" }),
      });

      const response = await publishPost(request);
      expect(response.status).toBe(400);

      const json = await response.json();
      expect(json.error).toBe("Missing threadId or draft");
    });

    test("returns 401 when unauthenticated (Option 2A)", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue(null);

      const request = new Request("http://localhost/api/publish", {
        method: "POST",
        body: JSON.stringify({ threadId: "123", draft: "My Final Draft" }),
      });

      const response = await publishPost(request);
      expect(response.status).toBe(401);

      const json = await response.json();
      expect(json.error).toBe("Authentication required to publish.");
    });

    test("returns 401 when user is authenticated but LinkedIn is not connected", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });

      const request = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: { Authorization: "Bearer test-jwt" },
        body: JSON.stringify({ threadId: "123", draft: "My Final Draft" }),
      });

      const response = await publishPost(request);
      expect(response.status).toBe(401);

      const json = await response.json();
      expect(json.error).toContain("LinkedIn not connected");
    });

    test("calls publishDraft service and returns published url for authenticated user", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });
      (publishDraft as jest.Mock).mockResolvedValue({
        ok: true,
        postUrl: "https://linkedin.com/123",
        postUrn: "urn:li:share:123",
      });

      const request = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer test-jwt",
          "x-linkedin-token": "mock-li-token",
          "x-linkedin-urn": "urn:li:person:123",
        },
        body: JSON.stringify({
          threadId: "123",
          draft: "My Final Draft",
          topic: "Kafka",
          domain: "engineering",
          critiqueScore: 8,
        }),
      });

      const response = await publishPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.postUrl).toBe("https://linkedin.com/123");
      expect(publishDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-123",
          draft: "My Final Draft",
          liToken: "mock-li-token",
          liUrn: "urn:li:person:123",
          metadata: {
            topic: "Kafka",
            domain: "engineering",
            critiqueScore: 8,
          },
        })
      );
    });

    test("calls publishDraft service and forwards media files when present", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });
      (publishDraft as jest.Mock).mockResolvedValue({
        ok: true,
        postUrl: "https://linkedin.com/123",
      });

      const mockFile = { name: "test.png", type: "image/png", base64: "data:image/png;base64,123" };
      const request = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer test-jwt",
          "x-linkedin-token": "mock-li-token",
          "x-linkedin-urn": "urn:li:person:123",
        },
        body: JSON.stringify({ threadId: "123", draft: "My Final Draft", files: [mockFile] }),
      });

      const response = await publishPost(request);
      expect(response.status).toBe(200);

      const json = await response.json();
      expect(json.postUrl).toBe("https://linkedin.com/123");
      expect(publishDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-123",
          draft: "My Final Draft",
          files: [mockFile],
        })
      );
    });
  });

  describe("GET /api/media/upload/sign", () => {
    test("returns 400 on missing query parameters", async () => {
      const request = new Request("http://localhost/api/media/upload/sign", {
        method: "GET",
      });
      const response = await mediaUploadSign(request);
      expect(response.status).toBe(400);
      const json = await response.json();
      expect(json.error).toBe("Missing filename or mimeType");
    });

    test("returns 400 on unsupported or dangerous MIME type", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });
      const dangerousTypes = ["text/html", "image/svg+xml", "application/x-msdownload", "application/javascript"];

      for (const mime of dangerousTypes) {
        const request = new Request(`http://localhost/api/media/upload/sign?filename=file&mimeType=${encodeURIComponent(mime)}`, {
          method: "GET",
          headers: { Authorization: "Bearer test-token" },
        });
        const response = await mediaUploadSign(request);
        expect(response.status).toBe(400);
        const json = await response.json();
        expect(json.error).toContain("Unsupported media type");
      }
    });

    test("returns 500 when storage generation fails or client is not configured", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });
      const request = new Request("http://localhost/api/media/upload/sign?filename=test.png&mimeType=image/png", {
        method: "GET",
        headers: { Authorization: "Bearer test-token" },
      });
      (getSignedUploadUrl as jest.Mock).mockResolvedValue({ error: "Supabase storage is not configured" });

      const response = await mediaUploadSign(request);
      expect(response.status).toBe(500);
      const json = await response.json();
      expect(json.error).toBe("Supabase storage is not configured");
    });

    test("returns 401 when user is not authenticated", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue(null);
      const request = new Request("http://localhost/api/media/upload/sign?filename=test.png&mimeType=image/png", {
        method: "GET",
      });
      const response = await mediaUploadSign(request);
      expect(response.status).toBe(401);
      const json = await response.json();
      expect(json.error).toBe("Unauthorized");
    });

    test("generates signed upload URL successfully for allowed types", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-123" });
      (getSupabaseClient as jest.Mock).mockReturnValue({});
      (getSignedUploadUrl as jest.Mock).mockResolvedValue({
        uploadUrl: "http://supabase-signed-upload-url",
        storagePath: "temp/user-123/123-test.png",
        readUrl: "http://mock-public-url",
      });

      const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
      for (const mimeType of allowedTypes) {
        const request = new Request(`http://localhost/api/media/upload/sign?filename=test.file&mimeType=${encodeURIComponent(mimeType)}`, {
          method: "GET",
          headers: { Authorization: "Bearer test-token" },
        });
        const response = await mediaUploadSign(request);
        expect(response.status).toBe(200);

        const json = await response.json();
        expect(json.uploadUrl).toBe("http://supabase-signed-upload-url");
        expect(json.storagePath).toBe("temp/user-123/123-test.png");
        expect(json.readUrl).toBe("http://mock-public-url");
      }
    });
  });
});
