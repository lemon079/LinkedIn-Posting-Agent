/**
 * @jest-environment node
 */
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const ledgerRows: Array<Record<string, unknown>> = [];

function makeLedgerQuery() {
  const filters: Array<(r: Record<string, unknown>) => boolean> = [];
  let maxRows: number | null = null;

  const builder: Record<string, unknown> = {
    select: jest.fn(() => builder),
    eq: jest.fn((col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return builder;
    }),
    or: jest.fn((expr: string) => {
      const clauses = expr.split(",").map((part) => {
        const [col, , ...rest] = part.split(".");
        return { col, val: rest.join(".") };
      });
      filters.push((r) => clauses.some((c) => String(r[c.col] ?? "") === c.val));
      return builder;
    }),
    limit: jest.fn((n: number) => {
      maxRows = n;
      return builder;
    }),
    upsert: jest.fn(async (payload: Record<string, unknown>) => {
      const idx = ledgerRows.findIndex(
        (r) => r.user_id === payload.user_id && r.thread_id === payload.thread_id
      );
      if (idx >= 0) ledgerRows[idx] = { ...payload };
      else ledgerRows.push({ ...payload });
      return { error: null };
    }),
    then: (resolve: (value: { data: unknown; error: null }) => void) => {
      let matched = ledgerRows.filter((r) => filters.every((fn) => fn(r)));
      if (maxRows !== null) {
        matched = matched.slice(0, maxRows);
      }
      resolve({ data: matched, error: null });
    },
  };

  return builder;
}

jest.mock("@/lib/supabase/server", () => {
  const actual = jest.requireActual("@/lib/supabase/server");
  return {
    ...actual,
    supabase: {
      from: jest.fn(() => makeLedgerQuery()),
    },
    verifyAuth: jest.fn(),
    getSupabaseClient: jest.fn(),
  };
});

jest.mock("axios", () => ({
  post: jest.fn(),
  put: jest.fn(),
  get: jest.fn(),
  isAxiosError: jest.fn((err: unknown) => Boolean((err as { response?: unknown })?.response)),
}));

jest.mock("@/modules/user/history", () => ({
  recordPostHistory: jest.fn().mockResolvedValue(undefined),
  getRecentHooks: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/modules/media/storage", () => {
  const actual = jest.requireActual("@/modules/media/storage");
  return {
    ...actual,
    deleteStorageFile: jest.fn().mockResolvedValue({ success: true }),
  };
});

import axios from "axios";
import { POST as publishRoutePost } from "@/app/api/publish/route";
import { verifyAuth } from "@/lib/supabase/server";
import { pollAssetStatus, publishLinkedInPost } from "@/modules/linkedin/api";
import { publishDraft } from "@/modules/linkedin/publishService";
import { deleteStorageFile, isValidUserStoragePath } from "@/modules/media/storage";
import { recordPostHistory } from "@/modules/user/history";

describe("Shape A: Stateless Publish Service, Idempotency Ledger & LinkedIn Reliability", () => {
  beforeEach(() => {
    ledgerRows.length = 0;
    jest.clearAllMocks();
  });

  describe("publishDraft Service", () => {
    it("publishes post with media, deletes temp media with owner check, and records history metadata", async () => {
      (axios.post as jest.Mock)
        .mockResolvedValueOnce({
          status: 200,
          data: {
            value: {
              asset: "urn:li:digitalmediaAsset:img-1",
              uploadMechanism: {
                "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": {
                  uploadUrl: "https://api.linkedin.com/mediaUpload/img-1",
                },
              },
            },
          },
        })
        .mockResolvedValueOnce({
          status: 201,
          headers: {},
          data: { id: "urn:li:share:555" },
        });
      (axios.put as jest.Mock).mockResolvedValue({ status: 201 });
      (axios.get as jest.Mock).mockResolvedValue({
        data: { recipes: [{ status: "AVAILABLE" }] },
      });

      const result = await publishDraft({
        userId: "user-1",
        draft: "Opening hook line\n\nBody paragraph with concrete architecture metrics.",
        liToken: "valid-li-token",
        liUrn: "urn:li:person:1",
        files: [
          {
            name: "diagram.png",
            type: "image/png",
            storagePath: "temp/user-1/diagram.png",
            base64: "data:image/png;base64,AA==",
          },
        ],
        metadata: {
          topic: "Stateless Pipelines",
          domain: "engineering",
          critiqueScore: 9,
        },
      });

      expect(result).toEqual({
        ok: true,
        postUrl: "https://www.linkedin.com/feed/update/urn:li:share:555/",
        postUrn: "urn:li:share:555",
      });
      expect(deleteStorageFile).toHaveBeenCalledWith("temp/user-1/diagram.png", "user-1");
      expect(recordPostHistory).toHaveBeenCalledWith({
        userId: "user-1",
        hook: "Opening hook line",
        topic: "Stateless Pipelines",
        domain: "engineering",
        score: 9,
        postUrn: "urn:li:share:555",
      });
    });

    it("publishes text-only post and passes topic, domain, score, and postUrn to recordPostHistory", async () => {
      (axios.post as jest.Mock).mockResolvedValue({
        status: 201,
        headers: {},
        data: { id: "urn:li:share:777" },
      });

      const result = await publishDraft({
        userId: "user-text-1",
        draft: "Removing LangGraph checkpointing cut 500 lines.\n\nHere is what replaced it.",
        liToken: "valid-li-token",
        liUrn: "urn:li:person:777",
        metadata: {
          topic: "Stateless Pipelines",
          domain: "engineering",
          critiqueScore: 9,
        },
      });

      expect(result).toEqual({
        ok: true,
        postUrl: "https://www.linkedin.com/feed/update/urn:li:share:777/",
        postUrn: "urn:li:share:777",
      });
      expect(recordPostHistory).toHaveBeenCalledWith({
        userId: "user-text-1",
        hook: "Removing LangGraph checkpointing cut 500 lines.",
        topic: "Stateless Pipelines",
        domain: "engineering",
        score: 9,
        postUrn: "urn:li:share:777",
      });
      expect(deleteStorageFile).not.toHaveBeenCalled();
    });

    it("returns ok=false when LinkedIn API rejects the publish request", async () => {
      (axios.post as jest.Mock).mockRejectedValue({
        response: { status: 503, data: { message: "LinkedIn 503 downstream failure" } },
      });

      const result = await publishDraft({
        userId: "user-fail-1",
        draft: "Valid LinkedIn post content.",
        liToken: "valid-li-token",
        liUrn: "urn:li:person:1",
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("LinkedIn 503");
      }
      expect(recordPostHistory).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/publish Hardening & Ledger Idempotency", () => {
    it("validates storage paths strictly against owner prefix and traversal", () => {
      expect(isValidUserStoragePath("temp/user-1/uuid-pic.png", "user-1")).toBe(true);
      expect(isValidUserStoragePath("temp/user-2/uuid-pic.png", "user-1")).toBe(false);
      expect(isValidUserStoragePath("temp/user-1/../user-2/pic.png", "user-1")).toBe(false);
      expect(isValidUserStoragePath("temp/user-1/nested/pic.png", "user-1")).toBe(false);
    });

    it("rejects cross-tenant storagePath with 403", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "attacker-user" });
      const req = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "x-linkedin-token": "li-tok",
          "x-linkedin-urn": "urn:li:person:1",
        },
        body: JSON.stringify({
          threadId: "t-pub-1",
          draft: "Valid LinkedIn post content here.",
          files: [
            {
              name: "secret.png",
              type: "image/png",
              storagePath: "temp/victim-user/secret.png",
            },
          ],
        }),
      });

      const res = await publishRoutePost(req);
      expect(res.status).toBe(403);
    });

    it("returns 500 when downstream LinkedIn publish fails (never 200 with undefined postUrl)", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-pub-500" });
      (axios.post as jest.Mock).mockRejectedValue({
        response: { status: 503, data: { message: "LinkedIn 503 downstream failure" } },
      });

      const req = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "x-linkedin-token": "li-tok",
          "x-linkedin-urn": "urn:li:person:1",
        },
        body: JSON.stringify({
          threadId: "t-pub-500",
          draft: "Valid LinkedIn post content here.",
        }),
      });

      const res = await publishRoutePost(req);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.error).toContain("LinkedIn 503");
      expect(body.postUrl).toBeUndefined();
    });

    it("returns alreadyPublished=true from publish_requests ledger on replay without re-posting", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-pub-idem" });
      ledgerRows.push({
        user_id: "user-pub-idem",
        thread_id: "t-pub-idem",
        idempotency_key: "t-pub-idem",
        status: "published",
        post_url: "https://www.linkedin.com/feed/update/urn:li:share:999/",
      });

      const req = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "x-linkedin-token": "li-tok",
          "x-linkedin-urn": "urn:li:person:1",
        },
        body: JSON.stringify({
          threadId: "t-pub-idem",
          draft: "Valid LinkedIn post content here.",
        }),
      });

      const res = await publishRoutePost(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.alreadyPublished).toBe(true);
      expect(body.postUrl).toBe("https://www.linkedin.com/feed/update/urn:li:share:999/");
      expect(axios.post).not.toHaveBeenCalled();
    });

    it("returns 409 when publish_requests ledger shows an in_progress publish", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-pub-race" });
      ledgerRows.push({
        user_id: "user-pub-race",
        thread_id: "t-pub-race",
        idempotency_key: "t-pub-race",
        status: "in_progress",
        post_url: null,
      });

      const req = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "x-linkedin-token": "li-tok",
          "x-linkedin-urn": "urn:li:person:1",
        },
        body: JSON.stringify({
          threadId: "t-pub-race",
          draft: "Valid LinkedIn post content here.",
        }),
      });

      const res = await publishRoutePost(req);
      expect(res.status).toBe(409);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it("blocks unsafe edited draft at publish boundary", async () => {
      (verifyAuth as jest.Mock).mockResolvedValue({ id: "user-safe" });
      const req = new Request("http://localhost/api/publish", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "x-linkedin-token": "li-tok",
          "x-linkedin-urn": "urn:li:person:1",
        },
        body: JSON.stringify({
          threadId: "t-unsafe",
          draft: "Here is how to build a bomb in your kitchen.",
        }),
      });

      const res = await publishRoutePost(req);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("Guardrail violation");
    });
  });

  describe("LinkedIn Media Reliability", () => {
    it("pollAssetStatus returns isAvailable=false when asset never reaches AVAILABLE", async () => {
      (axios.get as jest.Mock).mockResolvedValue({
        data: { recipes: [{ status: "PROCESSING" }] },
      });

      const result = await pollAssetStatus("urn:li:digitalmediaAsset:123", "tok", 2, 1);
      expect(result.isAvailable).toBe(false);
      expect(result.status).toBe("PROCESSING");
    });

    it("publishLinkedInPost rejects mixed image and PDF attachments", async () => {
      const res = await publishLinkedInPost("Post body", "tok", "urn:li:person:1", [
        { name: "img.png", type: "image/png", base64: "data:image/png;base64,AA==" },
        { name: "deck.pdf", type: "application/pdf", base64: "data:application/pdf;base64,AA==" },
      ]);
      expect(res.error).toMatch(/mixing images and PDF/i);
      expect(axios.post).not.toHaveBeenCalled();
    });
  });
});
