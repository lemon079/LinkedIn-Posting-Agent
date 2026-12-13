import type { DraftVersion, HookOption } from "@/types";
import {
  applyHookToDraft,
  appendDraftVersion,
  buildInitialDraftVersions,
  resolveHookSelection,
} from "@/hooks/useDraftVersions";

describe("Draft Version Chain & Hook Lab History (Production Module)", () => {
  describe("1. Hook Scope Replacement Integrity", () => {
    test("replaces strictly the opening hook lines before first double-newline and preserves rest of draft body", () => {
      const originalDraft = `Most microservices architectures are just distributed monoliths in disguise.

Here are the 3 architectural rules we enforced after our 2024 outage:
1. Zero cross-service synchronous transactions
2. Event-driven eventual consistency with dead-letter queues
3. Strict 100ms circuit breakers on all external RPCs

The result? Our 99.99% uptime target was hit for 4 consecutive quarters.

#SoftwareEngineering #Architecture #SystemDesign`;

      const newHook = "We reduced system outages by 87% after ditching synchronous microservices.";
      const updatedDraft = applyHookToDraft(originalDraft, newHook);

      expect(updatedDraft.startsWith(newHook)).toBe(true);
      const expectedRest = originalDraft.slice(originalDraft.indexOf("\n\n") + 2);
      expect(updatedDraft).toBe(`${newHook}\n\n${expectedRest}`);
      expect(updatedDraft).toContain("Here are the 3 architectural rules we enforced");
      expect(updatedDraft).toContain("#SoftwareEngineering #Architecture #SystemDesign");
    });

    test("handles drafts with only single linebreaks gracefully", () => {
      const singleLineDraft = "First line hook\nSecond line explanation\nThird line conclusion";
      const updated = applyHookToDraft(singleLineDraft, "Brand new punchy hook");
      expect(updated).toBe("Brand new punchy hook\n\nSecond line explanation\nThird line conclusion");
    });

    test("handles single-line drafts with no linebreaks cleanly without orphan breaks", () => {
      const updated = applyHookToDraft("Old standalone hook line.", "New punchy single line.");
      expect(updated).toBe("New punchy single line.");
    });
  });

  describe("2. Linear History Truncation (Branching vs Forward Discard)", () => {
    test("applying a hook on the latest version appends sequentially", () => {
      const v1: DraftVersion = {
        id: "v1",
        versionNumber: 1,
        draft: "Initial draft hook.\n\nBody text.",
        label: "v1",
        changeNote: "Initial Draft",
        timestamp: 1000,
      };

      const { nextVersions, nextActiveIndex } = appendDraftVersion(
        [v1],
        0,
        "Second draft hook.\n\nBody text.",
        "Swapped Hook via Hook Lab"
      );

      expect(nextVersions).toHaveLength(2);
      expect(nextVersions[1].versionNumber).toBe(2);
      expect(nextVersions[1].changeNote).toBe("Swapped Hook via Hook Lab");
      expect(nextActiveIndex).toBe(1);
    });

    test("navigating back to v2 from v4 and appending discards forward history (v3, v4) cleanly", () => {
      const history: DraftVersion[] = [
        { id: "v1", versionNumber: 1, draft: "v1 text", label: "v1", changeNote: "Initial Draft", timestamp: 1000 },
        { id: "v2", versionNumber: 2, draft: "v2 text with initial refinement", label: "v2", changeNote: "Refined Draft", timestamp: 2000 },
        { id: "v3", versionNumber: 3, draft: "v3 text with hook A", label: "v3", changeNote: "Swapped Hook via Hook Lab", timestamp: 3000 },
        { id: "v4", versionNumber: 4, draft: "v4 text with tone change", label: "v4", changeNote: "Changed tone", timestamp: 4000 },
      ];

      const { nextVersions, nextActiveIndex } = appendDraftVersion(
        history,
        1,
        "v2 text with contrarian hook",
        "Swapped Hook via Hook Lab"
      );

      expect(nextVersions).toHaveLength(3);
      expect(nextVersions[0].id).toBe("v1");
      expect(nextVersions[1].id).toBe("v2");
      expect(nextVersions[2].versionNumber).toBe(3);
      expect(nextVersions[2].draft).toBe("v2 text with contrarian hook");
      expect(nextActiveIndex).toBe(2);
    });

    test("does not add duplicate version if text is identical to current active version", () => {
      const v1: DraftVersion = {
        id: "v1",
        versionNumber: 1,
        draft: "Identical post text",
        label: "v1",
        changeNote: "Initial Draft",
        timestamp: 1000,
      };

      const { nextVersions, nextActiveIndex } = appendDraftVersion(
        [v1],
        0,
        "  Identical post text  \n",
        "Redundant edit"
      );

      expect(nextVersions).toHaveLength(1);
      expect(nextActiveIndex).toBe(0);
    });
  });

  describe("3. Initial 4-Draft Setup (v1 + all 3 Hooks without .slice(0,2) truncation)", () => {
    test("initializes v1 + v2, v3, v4 for all 3 hooks and navigates without overwriting v3", () => {
      const hook1 = "We reduced microservice latency by 45% with one adjustment.";
      const hook2 = "Most industry advice on microservices is completely wrong.";
      const hook3 = "Last week an edge case stalled our core microservices.";
      const body = "Here is the architectural teardown:\n1. Async events\n2. Circuit breakers";
      const initialDraft = `Why your architecture fails under peak load.\n\n${body}`;

      const hooks: HookOption[] = [
        { type: "metric", hook: hook1, rationale: "Data-driven proof" },
        { type: "contrarian", hook: hook2, rationale: "Challenges assumptions" },
        { type: "incident", hook: hook3, rationale: "Real-world incident breakdown" },
      ];

      const initResult = buildInitialDraftVersions(initialDraft, hooks, "Initial Draft", 1000);
      let versions = initResult.versions;
      let activeIdx = initResult.activeIndex;

      expect(versions).toHaveLength(4);
      expect(activeIdx).toBe(0);
      expect(versions[0].label).toBe("v1");
      expect(versions[1].label).toBe("v2");
      expect(versions[2].label).toBe("v3");
      expect(versions[3].label).toBe("v4");
      expect(versions[3].draft.startsWith(hook3)).toBe(true);
      // Verify alternativeHooks is no longer duplicated into each DraftVersion
      expect(versions[0].alternativeHooks).toBeUndefined();

      let res = resolveHookSelection(versions, activeIdx, versions[activeIdx].draft, hook3, hooks);
      versions = res.nextVersions;
      activeIdx = res.nextActiveIndex;
      expect(versions).toHaveLength(4);
      expect(activeIdx).toBe(3);
      expect(versions[2].draft.startsWith(hook2)).toBe(true);

      const sequence = [hook3, hook1, hook2, hook3, hook2, hook1, hook3];
      for (const h of sequence) {
        res = resolveHookSelection(versions, activeIdx, versions[activeIdx].draft, h, hooks);
        versions = res.nextVersions;
        activeIdx = res.nextActiveIndex;
      }
      expect(versions).toHaveLength(4);
      expect(activeIdx).toBe(3);
    });
  });
});
