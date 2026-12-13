import { ChatGoogle } from "@langchain/google";
import { ChatOpenAI } from "@langchain/openai";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOllama } from "@langchain/ollama";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { Runnable } from "@langchain/core/runnables";
import type { LLMOptions } from "../types";
import { DEFAULT_OLLAMA_URL } from "@/lib/constants";
import { logger } from "@/lib/logger";
import {
  resolveApiKey,
  MissingApiKeyError,
  isMaskedOrInvalidKey as isMaskedOrInvalid,
  normalizeKeyProvider as normalizeProvider,
} from "@/lib/security/apiKeyResolver";
import { validateSafeUrl } from "@/lib/security/urlValidation";

const log = logger.child({ module: "LLM:Factory" });
const ANTHROPIC_MIN_THINKING_BUDGET = 1024;

export { resolveApiKey, MissingApiKeyError, isMaskedOrInvalid, normalizeProvider };

export const createBaseLLM = (opts: LLMOptions = {}) => {
  const llmProvider = normalizeProvider(opts.provider);
  const reasoningOff = opts.maxReasoningTokens === 0;
  const normalizedModel = opts.model ? opts.model.trim() : undefined;
  const temperature =
    opts.temperature !== undefined ? opts.temperature : reasoningOff ? 0.2 : 0.9;

  switch (llmProvider) {
    case "ollama": {
      const rawUrl = opts.ollamaBaseUrl || DEFAULT_OLLAMA_URL;
      const validation = validateSafeUrl(rawUrl);
      if (!validation.isValid) {
        log.error("SSRF validation failed for Ollama base URL", { error: validation.error });
        throw new Error(`Invalid Ollama base URL: ${validation.error || "Blocked URL"}`);
      }
      return new ChatOllama({
        model: normalizedModel,
        baseUrl: validation.sanitizedUrl || rawUrl,
        temperature,
        ...(opts.maxTokens ? { numPredict: Math.max(opts.maxTokens * 4, 4096) } : {}),
      });
    }

    case "openai": {
      const llmKey = resolveApiKey("openai", { explicitKey: opts.apiKey });
      return new ChatOpenAI({
        model: normalizedModel || "gpt-4o",
        temperature,
        apiKey: llmKey,
        maxRetries: 0,
        ...(opts.maxTokens ? { maxTokens: opts.maxTokens } : {}),
        ...(reasoningOff ? { reasoning: { effort: "low" as const } } : {}),
      });
    }

    case "anthropic": {
      const llmKey = resolveApiKey("anthropic", { explicitKey: opts.apiKey });
      const thinking =
        opts.maxReasoningTokens && opts.maxReasoningTokens >= ANTHROPIC_MIN_THINKING_BUDGET
          ? { type: "enabled" as const, budget_tokens: opts.maxReasoningTokens }
          : undefined;
      return new ChatAnthropic({
        model: normalizedModel || "claude-3-5-sonnet-latest",
        temperature,
        apiKey: llmKey,
        maxRetries: 0,
        ...(opts.maxTokens ? { maxTokens: opts.maxTokens } : {}),
        ...(thinking ? { thinking } : {}),
      });
    }

    case "gemini":
    default: {
      const llmKey = resolveApiKey("gemini", { explicitKey: opts.apiKey });
      const googleThinking =
        opts.maxReasoningTokens !== undefined && opts.maxReasoningTokens > 0
          ? { maxReasoningTokens: opts.maxReasoningTokens }
          : opts.maxReasoningTokens === 0
            ? { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } }
            : {};

      return new ChatGoogle({
        model: normalizedModel || "gemini-3.7-flash",
        temperature,
        maxRetries: 0,
        apiKey: llmKey,
        ...(opts.maxTokens ? { maxOutputTokens: opts.maxTokens } : {}),
        ...googleThinking,
      });
    }
  }
};

export const createLLM = (opts: LLMOptions = {}) => {
  return createBaseLLM(opts);
};

export const createCriticLLM = (opts: LLMOptions = {}) => {
  const provider = normalizeProvider(opts.provider);
  const userModel = opts.model || (provider === "gemini" ? "gemini-3.7-flash" : "");

  return createBaseLLM({
    ...opts,
    provider,
    model: userModel,
    maxReasoningTokens: 0,
    temperature: opts.temperature !== undefined ? opts.temperature : 0.7,
  });
};

interface ResponseWithMetadata {
  response_metadata?: {
    model_name?: string;
    model?: string;
    modelName?: string;
  };
}

export function detectServingProvider(
  response: unknown,
  primaryProvider?: string
): {
  servingProvider: "primary";
  provider: string;
  model?: string;
} {
  const norm = normalizeProvider(primaryProvider);
  if (response && typeof response === "object" && "response_metadata" in response) {
    const meta = (response as ResponseWithMetadata).response_metadata || {};
    const rawModel = meta.model_name || meta.model || meta.modelName || "";
    return {
      servingProvider: "primary",
      provider: norm,
      model: rawModel || undefined,
    };
  }

  return {
    servingProvider: "primary",
    provider: norm,
  };
}

interface StructuredOutputCapable {
  withStructuredOutput: (
    schema: unknown,
    options?: Record<string, unknown>
  ) => Runnable<unknown, unknown>;
}

function hasWithStructuredOutput(model: unknown): model is StructuredOutputCapable {
  return (
    typeof model === "object" &&
    model !== null &&
    "withStructuredOutput" in model &&
    typeof (model as { withStructuredOutput?: unknown }).withStructuredOutput === "function"
  );
}

export function withStructuredOutput<T = Record<string, unknown>, Schema = unknown>(
  model: BaseChatModel | Runnable<unknown, unknown>,
  schema: Schema,
  options?: Parameters<BaseChatModel["withStructuredOutput"]>[1]
): Runnable<unknown, T> {
  if (hasWithStructuredOutput(model)) {
    return model.withStructuredOutput(
      schema,
      options as Record<string, unknown> | undefined
    ) as Runnable<unknown, T>;
  }

  return model as unknown as Runnable<unknown, T>;
}
