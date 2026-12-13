import type { State } from "../core/state";
import { MAX_LINKEDIN_POST_CHARS } from "@/lib/constants";
import { logger } from "@/lib/logger";

const log = logger.child({ module: "Graph:validatePost" });

export const validatePost = async (state: State): Promise<Partial<State>> => {
  const content = state.postContent || state.draft;
  if (content && content.trim().length > 0 && content.length <= MAX_LINKEDIN_POST_CHARS) {
    log.info("Post validation passed", { contentLengthChars: content.length });
    return {};
  }

  const retries = (state.retries ?? 0) + 1;

  if (!content || !content.trim()) {
    log.error("Post validation failed: empty post content cannot be refined", { retries });
    return {
      retries,
      error: "Validation failed: Empty post content.",
      failedNode: "validatePost",
      lastFailedNode: "validatePost",
    };
  }

  const reason = `Content exceeds ${MAX_LINKEDIN_POST_CHARS} characters limit (${content.length} characters)`;

  if (retries >= 2 || (state.refinementPasses ?? 0) >= 2) {
    log.error("Post validation failed: max retries or refinement passes reached", {
      retries,
      refinementPasses: state.refinementPasses ?? 0,
      reason,
      contentLengthChars: content.length,
    });
    return {
      retries,
      error: `Validation failed: max retries reached (${reason}).`,
      failedNode: "validatePost",
      lastFailedNode: "validatePost",
    };
  }

  log.warn("Post validation failed, retrying refinement", {
    retries,
    reason,
    contentLengthChars: content.length,
  });

  return {
    retries,
    critique: {
      score: 5,
      hookScore: 3,
      hookReason: "Preserve hook during trim",
      authenticityScore: 3,
      authenticityReason: "Natural cadence",
      domainGroundingScore: 3,
      domainGroundingReason: "Domain relevance and technical grounding",
      structureScore: 1,
      structureReason: reason,
      fabricationFlag: false,
      contrarianBaitFlag: false,
      strengths: ["Domain relevance and technical grounding"],
      weaknesses: [reason],
      instructions: `CRITICAL LENGTH FIX: The current draft is ${content.length} characters, which strictly violates LinkedIn's ${MAX_LINKEDIN_POST_CHARS}-character ceiling. You MUST aggressively condense, tighten, and cut fluff to bring the entire post down to between 1,300 and 2,200 characters while preserving key insights.`,
      verdict: "refine",
      reasons: [reason],
    },
    bestDraft: "",
    bestScore: 0,
  };
};
