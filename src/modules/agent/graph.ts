import { StateGraph, START, END } from "@langchain/langgraph";
import { MAX_LINKEDIN_POST_CHARS } from "@/lib/constants";
import { AgentState, type State } from "./core/state";
import {
  analyzeIntake,
  researchGrounding,
  generateDraft,
  critiqueDraft,
  refineDraft,
  promoteBestDraft,
  runGuardrails,
  validatePost,
  handleAgentError,
} from "./nodes";

const routeEntry = (state: State) => {
  if (state.userFeedback && state.userFeedback.trim() && state.draft && state.draft.trim()) {
    return "refineDraft";
  }
  return "analyzeIntake";
};

const routeIntake = (state: State) => {
  if (state.error || !state.intake) return "handleAgentError";
  return "researchGrounding";
};

const routeGrounding = (state: State) => {
  if (state.error) return "handleAgentError";
  return "generateDraft";
};

const routeDraft = (state: State) => {
  if (state.error || !state.draft) return "handleAgentError";
  return "critiqueDraft";
};

const routeCritique = (state: State) => {
  if (state.error) return "handleAgentError";
  const verdict = state.critique?.verdict;
  const score = state.critique?.score ?? 10;
  const count = state.critiqueCount ?? 0;
  const refinementPasses = state.refinementPasses ?? 0;

  if (verdict === "refine" && count < 2 && refinementPasses < 2) {
    return "refineDraft";
  }

  if (!verdict && score < 7 && count < 2 && refinementPasses < 2) {
    return "refineDraft";
  }

  return "promoteBestDraft";
};

const routeGuardrails = (state: State) => {
  if (state.error) return "handleAgentError";
  return "validatePost";
};

const routeValidation = (state: State) => {
  if (state.error) return "handleAgentError";
  if (
    state.postContent &&
    state.postContent.length > 0 &&
    state.postContent.length <= MAX_LINKEDIN_POST_CHARS
  ) {
    return END;
  }
  return "retry";
};

const routeErrorRecovery = (state: State) => {
  if (state.error) return END;
  if (state.draft) {
    if ((state.critiqueCount ?? 0) === 0) {
      return "critiqueDraft";
    }
    return "promoteBestDraft";
  }
  if (state.intake) return "researchGrounding";
  return END;
};

const builder = new StateGraph(AgentState)
  .addNode("analyzeIntake", analyzeIntake)
  .addNode("researchGrounding", researchGrounding)
  .addNode("generateDraft", generateDraft)
  .addNode("critiqueDraft", critiqueDraft)
  .addNode("refineDraft", refineDraft)
  .addNode("promoteBestDraft", promoteBestDraft)
  .addNode("runGuardrails", runGuardrails)
  .addNode("validatePost", validatePost)
  .addNode("handleAgentError", handleAgentError)

  .addConditionalEdges(START, routeEntry, {
    analyzeIntake: "analyzeIntake",
    refineDraft: "refineDraft",
  })
  .addConditionalEdges("analyzeIntake", routeIntake, {
    researchGrounding: "researchGrounding",
    handleAgentError: "handleAgentError",
  })
  .addConditionalEdges("researchGrounding", routeGrounding, {
    generateDraft: "generateDraft",
    handleAgentError: "handleAgentError",
  })
  .addConditionalEdges("generateDraft", routeDraft, {
    critiqueDraft: "critiqueDraft",
    handleAgentError: "handleAgentError",
  })
  .addConditionalEdges("critiqueDraft", routeCritique, {
    promoteBestDraft: "promoteBestDraft",
    refineDraft: "refineDraft",
    handleAgentError: "handleAgentError",
  })
  .addEdge("refineDraft", "critiqueDraft")
  .addEdge("promoteBestDraft", "runGuardrails")
  .addConditionalEdges("runGuardrails", routeGuardrails, {
    validatePost: "validatePost",
    handleAgentError: "handleAgentError",
  })
  .addConditionalEdges("validatePost", routeValidation, {
    [END]: END,
    retry: "refineDraft",
    handleAgentError: "handleAgentError",
  })
  .addConditionalEdges("handleAgentError", routeErrorRecovery, {
    critiqueDraft: "critiqueDraft",
    promoteBestDraft: "promoteBestDraft",
    researchGrounding: "researchGrounding",
    generateDraft: "generateDraft",
    [END]: END,
  });

export const agent = builder.compile();
