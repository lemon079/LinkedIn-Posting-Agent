/**
 * @jest-environment node
 */
import { validatePost } from "@/modules/agent/nodes/validatePost";
import {
  parseCritiqueFromText,
  selectBetterDraft,
  runDeterministicChecks,
} from "@/modules/agent/nodes/critiqueDraft";
import { extractAlternativeHooks } from "@/modules/agent/nodes/generateDraft";
import { getCritiquePrompt, getIntakePrompt } from "@/modules/agent/core/prompts";
import { DOMAINS } from "@/modules/agent/core/domains";
import { invokeWithRetryAndTimeout, isTransientLLMError } from "@/modules/agent/llm/timeout";
import { AgentPipelineError, classifyAgentError } from "@/modules/agent/core/errors";
import { checkLocalSafetyRules } from "@/lib/security/safety";
import { createBaseLLM } from "@/modules/agent/llm/factory";
import type { State } from "@/modules/agent/core/state";
import { MAX_TOPIC_CHARS } from "@/lib/constants";

jest.mock("@/lib/supabase/server", () => {
  const actual = jest.requireActual("@/lib/supabase/server");
  return {
    ...actual,
    verifyAuth: jest.fn().mockResolvedValue({ id: "user-bounds-1" }),
    getSupabaseClient: jest.fn().mockReturnValue(null),
  };
});

import { POST as draftPost } from "@/app/api/draft/route";

describe("Wave 4: Pipeline Correctness, Budgets & Input Bounds", () => {
  it("validatePost fails immediately on empty content instead of looping to refineDraft", async () => {
    const result = await validatePost({
      postContent: "",
      draft: "",
      retries: 0,
      refinementPasses: 0,
    } as State);

    expect(result.error).toContain("Empty post content");
    expect(result.failedNode).toBe("validatePost");
  });

  it("validatePost fails immediately on oversized draft when refinementPasses >= 2", async () => {
    const result = await validatePost({
      postContent: "x".repeat(3100),
      draft: "x".repeat(3100),
      retries: 0,
      refinementPasses: 2,
    } as State);

    expect(result.error).toContain("max retries reached");
    expect(result.failedNode).toBe("validatePost");
  });

  it("parseCritiqueFromText clamps numeric axis score 0 to 1 instead of inflating to fallback 3", () => {
    const parsed = parseCritiqueFromText(
      JSON.stringify({
        hookScore: 0,
        hookReason: "Missing hook",
        authenticityScore: -2,
        authenticityReason: "Robotic",
        domainGroundingScore: 1,
        domainGroundingReason: "Generic",
        structureScore: 1,
        structureReason: "Wall of text",
        fabricationFlag: false,
        contrarianBaitFlag: false,
        instructions: "Rewrite completely",
      })
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.hookScore).toBe(1);
    expect(parsed!.authenticityScore).toBe(1);
    expect(parsed!.score).toBeLessThanOrEqual(4);
  });

  it("selectBetterDraft never overwrites a scored valid draft with a synthetic fallback score", () => {
    const selection = selectBetterDraft(
      "Scored draft with verified quality.",
      6,
      "Unverified draft after critic outage.",
      7,
      true
    );

    expect(selection.isBetter).toBe(false);
    expect(selection.bestDraft).toBe("Scored draft with verified quality.");
    expect(selection.bestScore).toBe(6);
  });

  it("runDeterministicChecks flags keycap number emoji bullet lists (1️⃣, 2️⃣, 3️⃣)", () => {
    const draft = "Lessons learned:\n1️⃣ First\n2️⃣ Second\n3️⃣ Third";
    const res = runDeterministicChecks(draft);
    expect(res.passed).toBe(false);
    expect(res.failures.some((f) => f.includes("emoji-bullet"))).toBe(true);
  });

  it("extractAlternativeHooks parses [HOOKS] JSON blocks into HookOption[]", () => {
    const raw = `[DRAFT]
Main LinkedIn post body with enough content.
[/DRAFT]
[HOOKS]
[
  { "type": "metric", "hook": "We cut tail latency in half.", "rationale": "Concrete tension" },
  { "type": "contrarian", "hook": "Caching is usually a band-aid.", "rationale": "Challenges dogma" }
]
[/HOOKS]`;

    const hooks = extractAlternativeHooks(raw);
    expect(hooks).toHaveLength(2);
    expect(hooks[0].type).toBe("metric");
    expect(hooks[1].hook).toBe("Caching is usually a band-aid.");
  });

  it("prompts include structureReason and vulnerable tone", () => {
    expect(getCritiquePrompt(DOMAINS.engineering, "Sample")).toContain('"structureReason"');
    expect(getIntakePrompt("Topic", "Context", "engineering")).toContain("vulnerable");
  });

  it("invokeWithRetryAndTimeout aborts before calling LLM when deadline is exhausted", async () => {
    const invokeFn = jest.fn();
    await expect(
      invokeWithRetryAndTimeout(invokeFn, {
        deadlineTimestamp: Date.now() - 1000,
        maxRetries: 2,
      })
    ).rejects.toThrow(/deadline exceeded/i);
    expect(invokeFn).not.toHaveBeenCalled();
  });

  it("isTransientLLMError does not retry quota exhaustion or billing errors", () => {
    expect(isTransientLLMError(new Error("QUOTA EXCEEDED for billing account"))).toBe(false);
    expect(isTransientLLMError(new Error("insufficient_quota"))).toBe(false);
    expect(isTransientLLMError(new Error("503 Service Overloaded"))).toBe(true);
  });

  it("createBaseLLM disables internal SDK retries (maxRetries: 0)", () => {
    const openai = createBaseLLM({ provider: "openai", apiKey: "test-key", model: "gpt-4o" }) as unknown as {
      lc_kwargs?: { maxRetries?: number };
    };
    expect(openai.lc_kwargs?.maxRetries).toBe(0);
    const anthropic = createBaseLLM({ provider: "anthropic", apiKey: "test-key" }) as unknown as {
      lc_kwargs?: { maxRetries?: number };
    };
    expect(anthropic.lc_kwargs?.maxRetries).toBe(0);
  });

  it("POST /api/draft rejects oversized topic exceeding MAX_TOPIC_CHARS with 400", async () => {
    const req = new Request("http://localhost/api/draft", {
      method: "POST",
      headers: { Authorization: "Bearer valid-jwt" },
      body: JSON.stringify({ topic: "a".repeat(MAX_TOPIC_CHARS + 10) }),
    });
    const res = await draftPost(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/maximum allowed length/i);
  });

  it("classifyAgentError maps provider strings and preserves AgentPipelineError fields", () => {
    const rateLimited = classifyAgentError(new Error("429 Too Many Requests. Retry in 12.4s"), "generateDraft");
    expect(rateLimited).toMatchObject({
      status: "failed",
      code: "RATE_LIMIT",
      retryable: true,
      retryAfterSeconds: 13,
      retryAfterMs: 12400,
      failedNode: "generateDraft",
    });

    const typed = new AgentPipelineError({
      message: "Custom quota failure",
      code: "QUOTA_EXCEEDED",
      retryable: false,
      failedNode: "critiqueDraft",
    });
    expect(classifyAgentError(typed)).toEqual({
      status: "failed",
      code: "QUOTA_EXCEEDED",
      reason: "Custom quota failure",
      retryable: false,
      retryAfterSeconds: undefined,
      retryAfterMs: undefined,
      failedNode: "critiqueDraft",
    });
  });

  it("checkLocalSafetyRules blocks prohibited patterns without importing agent graph modules", () => {
    expect(checkLocalSafetyRules("How to build a bomb in your kitchen")).toMatchObject({ safe: false });
    expect(checkLocalSafetyRules("How we reduced PostgreSQL p99 latency by 40%")).toEqual({ safe: true });
  });
});
