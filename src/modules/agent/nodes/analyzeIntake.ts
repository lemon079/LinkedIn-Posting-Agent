import { HumanMessage } from "@langchain/core/messages";
import { createCriticLLM, withStructuredOutput } from "../llm/factory";
import {
  IntakeAnalysis,
  DOMAIN_OPTIONS,
  ARCHETYPE_OPTIONS,
  TONE_OPTIONS,
  resolveIntakeOnLLMFailure,
} from "../core/schemas";
import type { State } from "../core/state";
import { inferDomain, inferAngle } from "../core/domains";
import { getIntakePrompt } from "../core/prompts";
import { invokeWithRetryAndTimeout, INTAKE_TIMEOUT_MS } from "../llm/timeout";
import { OLLAMA_INTAKE_TIMEOUT_MS } from "@/lib/constants";
import { logger } from "@/lib/logger";
import type { RunnableConfig } from "@langchain/core/runnables";

const log = logger.child({ module: "Graph:analyzeIntake" });
const INTAKE_MAX_OUTPUT_TOKENS = 400;

function sanitizeDomain(val: string | null | undefined, fallback: IntakeAnalysis["domain"]): IntakeAnalysis["domain"] {
  if (val && (DOMAIN_OPTIONS as readonly string[]).includes(val)) {
    return val as IntakeAnalysis["domain"];
  }
  return fallback;
}

function sanitizeArchetype(val: string | null | undefined, fallback: IntakeAnalysis["archetype"]): IntakeAnalysis["archetype"] {
  if (val && (ARCHETYPE_OPTIONS as readonly string[]).includes(val)) {
    return val as IntakeAnalysis["archetype"];
  }
  return fallback;
}

function sanitizeTone(val: string | null | undefined, fallback: IntakeAnalysis["tone"]): IntakeAnalysis["tone"] {
  if (val && (TONE_OPTIONS as readonly string[]).includes(val)) {
    return val as IntakeAnalysis["tone"];
  }
  return fallback;
}

const getLLMOpts = (state: State, config?: RunnableConfig) => ({
  provider: state.llmProvider || undefined,
  apiKey: (config?.configurable?.apiKey as string) || undefined,
  model: state.llmModel || undefined,
  ollamaBaseUrl: state.ollamaBaseUrl || undefined,
  temperature: 0.1,
  maxReasoningTokens: 0,
  maxTokens: INTAKE_MAX_OUTPUT_TOKENS,
});

export async function analyzeIntake(state: State, config?: RunnableConfig): Promise<Partial<State>> {
  if (state.error) {
    return {};
  }

  const startTime = Date.now();
  const topic = state.topic || "";
  const context = state.context || "";
  const userDomain = state.domain || "auto";
  const userArchetype = state.archetype || "auto";
  const userTone = state.tone || "auto";

  log.info("Starting intake analysis", {
    topic,
    userDomain,
    userArchetype,
    userTone,
  });

  const allExplicit =
    userDomain !== "auto" &&
    userArchetype !== "auto" &&
    userTone !== "auto";

  if (allExplicit) {
    const safeDomain = sanitizeDomain(userDomain, "general");
    const safeArchetype = sanitizeArchetype(userArchetype, "auto");
    const safeTone = sanitizeTone(userTone, "conversational");
    log.info("All intake parameters explicitly configured by user, bypassing classification LLM", {
      domain: safeDomain,
      archetype: safeArchetype,
      tone: safeTone,
    });
    const finalIntake: IntakeAnalysis = {
      topic,
      context,
      domain: safeDomain,
      angle: inferAngle(topic, context, safeDomain),
      archetype: safeArchetype,
      tone: safeTone,
    };
    return {
      intake: finalIntake,
      activeDomain: safeDomain,
      activeArchetype: safeArchetype,
      activeTone: safeTone,
    };
  }

  try {
    const llm = createCriticLLM(getLLMOpts(state, config));
    const structuredLLM = withStructuredOutput<IntakeAnalysis>(
      llm,
      IntakeAnalysis,
      state.llmProvider === "ollama" ? { method: "jsonMode" } : undefined
    );

    const prompt = getIntakePrompt(topic, context, userDomain);
    const intake = (await invokeWithRetryAndTimeout(
      (signal) => structuredLLM.invoke([new HumanMessage(prompt)], { signal }),
      {
        timeoutMs: state.llmProvider === "ollama" ? OLLAMA_INTAKE_TIMEOUT_MS : INTAKE_TIMEOUT_MS,
        maxRetries: 1,
        deadlineTimestamp: state.deadlineTimestamp,
        signal: config?.signal,
        onRetry: (attempt, err, delay) => {
          log.warn("Intake analysis retry scheduled", {
            attempt,
            error: err instanceof Error ? err.message : String(err),
            delayMs: Math.round(delay),
          });
        },
      }
    )) as IntakeAnalysis;

    const inferredDomain = sanitizeDomain(inferDomain(topic, context), "general");
    const resolvedDomain =
      userDomain && userDomain !== "auto"
        ? sanitizeDomain(userDomain, inferredDomain)
        : sanitizeDomain(intake.domain, inferredDomain);

    const combinedText = `${topic} ${context}`.toLowerCase();
    const isHiring = /\b(?:hiring|we'?re hiring|job opening|recruiting|open role|looking for a|join our team|talent)\b/i.test(combinedText);
    const isDefinitionalOrExplainer =
      /^(?:who|what|why|how|when)\s+(?:is|are|does|do|should)\b/i.test(topic.trim()) ||
      /\b(?:who is an?|what is an?|difference between|overview of|guide to|deep dive into|demystifying)\b/i.test(topic) ||
      !/(?:outage|incident|downtime|crashed|broke|latency spike|post-mortem|failure|bug|root cause)\b/i.test(combinedText);

    let resolvedArchetype: IntakeAnalysis["archetype"] =
      userArchetype && userArchetype !== "auto"
        ? sanitizeArchetype(userArchetype, "auto")
        : sanitizeArchetype(intake.archetype, "auto");

    if (!userArchetype || userArchetype === "auto") {
      if (isHiring) {
        resolvedArchetype = "hiring";
      } else if (resolvedArchetype === "teardown" && isDefinitionalOrExplainer) {
        log.info("Auto-Select corrected definitional topic from teardown to breakdown", {
          topic,
          originalArchetype: resolvedArchetype,
          correctedArchetype: "breakdown",
        });
        resolvedArchetype = "breakdown";
      } else if (resolvedArchetype === "auto") {
        resolvedArchetype = isDefinitionalOrExplainer ? "breakdown" : "framework";
      }
    }

    const resolvedTone =
      userTone && userTone !== "auto" && userTone.trim()
        ? sanitizeTone(userTone, "conversational")
        : sanitizeTone(intake.tone, "conversational");

    const finalIntake: IntakeAnalysis = {
      ...intake,
      domain: resolvedDomain,
      archetype: resolvedArchetype,
      tone: resolvedTone,
    };

    const durationMs = Date.now() - startTime;
    log.info("Intake analysis completed", {
      domain: resolvedDomain,
      archetype: resolvedArchetype,
      tone: resolvedTone,
      durationMs,
    });

    return {
      intake: finalIntake,
      activeDomain: resolvedDomain,
      activeArchetype: resolvedArchetype,
      activeTone: resolvedTone,
    };
  } catch (error: unknown) {
    const durationMs = Date.now() - startTime;
    const msg = error instanceof Error ? error.message : "Unknown error";
    log.warn("Structured intake output failed, checking fallback resolution", {
      error: msg,
      durationMs,
    });

    const fallbackResolution = resolveIntakeOnLLMFailure(userDomain, userArchetype, userTone || "auto");
    if ("needsUserInput" in fallbackResolution) {
      log.warn("Intake classification failed and inputs were 'auto'", {
        userDomain,
        userArchetype,
        userTone,
        error: msg,
      });
      return {
        error: "Intake analysis failed. Please specify your domain, format archetype, and tone to continue.",
        failedNode: "analyzeIntake",
      };
    }

    const fallbackDomain = sanitizeDomain(fallbackResolution.domain, "general");
    const fallbackArchetype = sanitizeArchetype(fallbackResolution.archetype, "auto");
    const fallbackTone = sanitizeTone(fallbackResolution.tone, "conversational");
    const fallbackAngle = inferAngle(topic, context, fallbackDomain);

    const fallbackIntake: IntakeAnalysis = {
      topic,
      context,
      domain: fallbackDomain,
      angle: fallbackAngle,
      archetype: fallbackArchetype,
      tone: fallbackTone,
    };

    return {
      intake: fallbackIntake,
      activeDomain: fallbackDomain,
      activeArchetype: fallbackArchetype,
      activeTone: fallbackTone,
    };
  }
}
