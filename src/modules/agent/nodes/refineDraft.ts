import { HumanMessage } from "@langchain/core/messages";
import { createLLM } from "../llm/factory";
import type { State } from "../core/state";
import { DOMAINS } from "../core/domains";
import { getRefinePrompt, getConversationalRefinePrompt } from "../core/prompts";
import { getRecentHooks, addHook } from "@/modules/user/history";
import {
  invokeWithTimeout,
  REFINE_TIMEOUT_MS,
  getRemainingTimeoutMs,
  isDeadlineExceeded,
} from "../llm/timeout";
import { OLLAMA_GENERATION_TIMEOUT_MS } from "@/lib/constants";
import { logger } from "@/lib/logger";
import type { LangChainMessageBlock } from "@/types";
import type { RunnableConfig } from "@langchain/core/runnables";

const log = logger.child({ module: "Graph:refineDraft" });
const REFINE_MAX_OUTPUT_TOKENS = 1200;

const getLLMOpts = (state: State, config?: RunnableConfig) => ({
  provider: state.llmProvider || undefined,
  apiKey: (config?.configurable?.apiKey as string) || undefined,
  model: state.llmModel || undefined,
  ollamaBaseUrl: state.ollamaBaseUrl || undefined,
  maxReasoningTokens: 512,
  maxTokens: REFINE_MAX_OUTPUT_TOKENS,
});

export async function refineDraft(state: State, config?: RunnableConfig): Promise<Partial<State>> {
  if (state.error) return {};

  if ((state.refinementPasses ?? 0) >= 2) {
    log.info("Refinement pass limit reached (2), returning best draft without further edits");
    return { postContent: state.bestDraft || state.draft };
  }

  const startTime = Date.now();
  const currentDraft = state.draft || "";
  if (!currentDraft) return {};

  const domainKey = state.activeDomain || state.intake?.domain || "general";
  const domainConfig = DOMAINS[domainKey] || DOMAINS.general;
  const recentHooks = await getRecentHooks(state.userId, domainKey);

  let prompt = "";
  const isConversational = Boolean(state.userFeedback && state.userFeedback.trim().length > 0);

  if (isConversational) {
    const feedback = state.userFeedback!.trim();
    const asksToChangeHook = /\b(?:hook|opening|first\s+line|first\s+sentence|opener)\b/i.test(feedback);
    const preservedHook = asksToChangeHook ? undefined : currentDraft.split(/\n\s*\n/)[0]?.trim();

    log.info("Refining draft based on direct user conversation", {
      domain: domainKey,
      feedbackLengthChars: feedback.length,
      preservedHook: Boolean(preservedHook),
      currentDraftLengthChars: currentDraft.length,
    });

    prompt = getConversationalRefinePrompt({
      domainConfig,
      draft: currentDraft,
      userInstruction: feedback,
      context: state.context,
      recentHooks,
      preservedHook,
    });
  } else {
    const critiqueInstructions = state.critique?.instructions || "";
    log.info("Refining draft based on critique instructions", {
      domain: domainKey,
      hasInstructions: Boolean(critiqueInstructions),
      currentDraftLengthChars: currentDraft.length,
    });
    prompt = getRefinePrompt(domainConfig, currentDraft, critiqueInstructions, recentHooks);
  }

  try {
    if (isDeadlineExceeded(state.deadlineTimestamp)) {
      throw new Error("Pipeline latency deadline exceeded before refinement");
    }

    const llm = createLLM(getLLMOpts(state, config));
    const baseRefineTimeout = state.llmProvider === "ollama" ? OLLAMA_GENERATION_TIMEOUT_MS : REFINE_TIMEOUT_MS;
    const timeoutMs = getRemainingTimeoutMs(state.deadlineTimestamp, baseRefineTimeout);
    const controller = new AbortController();

    const onParentAbort = () => {
      if (!controller.signal.aborted) controller.abort();
    };
    if (config?.signal) {
      if (config.signal.aborted) {
        throw new Error("Refinement aborted by caller");
      }
      config.signal.addEventListener("abort", onParentAbort, { once: true });
    }

    let res: Awaited<ReturnType<typeof llm.invoke>>;
    try {
      res = await invokeWithTimeout(
        llm.invoke([new HumanMessage(prompt)], { signal: controller.signal }),
        timeoutMs,
        controller
      );
    } finally {
      if (config?.signal) {
        config.signal.removeEventListener("abort", onParentAbort);
      }
    }

    const output =
      typeof res.content === "string"
        ? res.content
        : Array.isArray(res.content)
          ? res.content
              .map((b: LangChainMessageBlock | string) =>
                typeof b === "object" && b !== null && "text" in b
                  ? String(b.text || "")
                  : String(b)
              )
              .join("\n")
          : "";

    const noteMatch =
      output.match(/\[NOTE\]([\s\S]*?)\[\/\s*NOTE\s*\]/i) ||
      output.match(/\[NOTE\]:?\s*([^\n\r]+)/i);
    const changeNote = noteMatch
      ? noteMatch[1].trim()
      : isConversational
        ? `Refined draft based on: "${state.userFeedback?.slice(0, 60)}"`
        : "Addressed critique review notes";

    const draftMatch =
      output.match(/\[DRAFT\]([\s\S]*?)\[\/\s*DRAFT\s*\]/i) || output.match(/\[DRAFT\]([\s\S]*)/i);
    let refinedDraft = draftMatch ? draftMatch[1].trim() : output;
    refinedDraft = refinedDraft
      .replace(/\[\/?NOTE\][\s\S]*?\[\/\s*NOTE\s*\]/gi, "")
      .replace(/\[NOTE\]:?[^\n\r]*/gi, "")
      .replace(/\[\/?DRAFT\]/gi, "")
      .replace(/\[\/?DRAFT\s*\n*\]/gi, "")
      .replace(/\[\/?HASHTAGS?\]:?/gi, "")
      .replace(/\[\/?FIRST_COMMENT\]:?/gi, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const finalDraft = refinedDraft || currentDraft;

    const hook = finalDraft.split("\n")[0]?.trim();
    if (hook && hook.length > 10) {
      await addHook(hook, state.userId, domainKey);
    }

    const durationMs = Date.now() - startTime;
    const currentPasses = (state.refinementPasses || 0) + 1;

    log.info("Draft refined successfully", {
      refinedDraftLengthChars: finalDraft.length,
      refinementPasses: currentPasses,
      changeNote,
      durationMs,
    });

    return {
      draft: finalDraft,
      postContent: finalDraft,
      changeNote,
      refinementPasses: currentPasses,
      userFeedback: null,
    };
  } catch (error: unknown) {
    const durationMs = Date.now() - startTime;
    const msg = error instanceof Error ? error.message : "Unknown error";
    log.warn("Refinement failed, keeping current draft", { error: msg, durationMs });
    if (isConversational) {
      return {
        refinementPasses: (state.refinementPasses || 0) + 1,
        userFeedback: null,
      };
    }
    return {};
  }
}
