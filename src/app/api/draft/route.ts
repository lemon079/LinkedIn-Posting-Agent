import { NextResponse } from "next/server";
import crypto from "crypto";
import { agent } from "@/modules/agent";
import { config } from "@/config/env";
import { getRequestAuth } from "@/modules/auth";
import { resolveAgentCredentials } from "@/modules/user";
import { redactSecrets } from "@/lib/utils";
import { logger } from "@/lib/logger";
import {
  DRAFT_PIPELINE_DEADLINE_MS,
  MAX_TOPIC_CHARS,
  MAX_CONTEXT_CHARS,
  MAX_CURRENT_DRAFT_CHARS,
  MAX_FOLLOW_UP_CHARS,
} from "@/lib/constants";
import type { StreamEvent, DraftRequest } from "@/types";
import { classifyIntent } from "@/modules/agent/core/intent";
import { classifyAgentError } from "@/modules/agent/core/errors";
import type { State } from "@/modules/agent/core/state";
import { checkRateLimitAsync, getClientIp } from "@/lib/security/rateLimit";

export const maxDuration = 60;

const NODE_TITLES: Record<string, string> = {
  analyzeIntake: "Analyzing Your Input",
  generateDraft: "Writing First Draft",
  critiqueDraft: "Self-Critiquing Draft",
  refineDraft: "Refining Based on Feedback",
};

const STREAMABLE_NODES = new Set(Object.keys(NODE_TITLES));

export async function POST(request: Request) {
  const startTime = Date.now();
  const requestId = crypto.randomUUID();
  const log = logger.child({ module: "API-Draft", requestId });

  const clientIp = getClientIp(request);
  const ipRateCheck = await checkRateLimitAsync(`draft_ip_${clientIp}`, { limit: 40, windowMs: 60_000 });
  if (!ipRateCheck.allowed) {
    log.warn("IP rate limit exceeded for draft generation", { clientIp });
    return NextResponse.json(
      { error: "Too many draft generation requests. Please slow down and try again in a moment." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(ipRateCheck.resetMs / 1000)) } }
    );
  }

  log.info("Incoming draft generation request received");

  try {
    const { client, user, authError } = await getRequestAuth(request);
    if (authError) {
      log.warn("Rejecting request with expired or invalid auth token", { error: authError });
      return NextResponse.json({ error: "Session expired. Please sign in again." }, { status: 401 });
    }
    if (!user) {
      log.warn("Rejecting unauthenticated draft request");
      return NextResponse.json(
        { error: "LinkedIn authentication is required to generate drafts. Please sign in with LinkedIn." },
        { status: 401 }
      );
    }

    const userRateCheck = await checkRateLimitAsync(`draft_user_${user.id}`, { limit: 20, windowMs: 60_000 });
    if (!userRateCheck.allowed) {
      log.warn("User rate limit exceeded for draft generation", { userId: user.id });
      return NextResponse.json(
        { error: "Too many draft generation requests. Please slow down and try again in a moment." },
        { status: 429, headers: { "Retry-After": String(Math.ceil(userRateCheck.resetMs / 1000)) } }
      );
    }

    const body: DraftRequest = await request.json();
    const {
      customTopic,
      context: userContext,
      domain,
      archetype,
      tone,
      currentDraft,
      threadId: incomingThreadId,
      followUpMessage,
      messages,
      webSearchEnabled,
    } = body;

    let latestUserMessage = followUpMessage || "";
    if (!latestUserMessage && messages && messages.length > 0) {
      const last = messages[messages.length - 1];
      if (last.role === "user") {
        latestUserMessage = last.content;
      }
    }
    if (!latestUserMessage) {
      latestUserMessage = (customTopic && customTopic.trim()) || (body.topic && body.topic.trim()) || "";
    }

    const topic = (customTopic && customTopic.trim()) || (body.topic && body.topic.trim()) || latestUserMessage || "";

    if (topic.length > MAX_TOPIC_CHARS) {
      return NextResponse.json(
        { error: `Topic exceeds maximum allowed length of ${MAX_TOPIC_CHARS} characters.` },
        { status: 400 }
      );
    }
    if (userContext && userContext.length > MAX_CONTEXT_CHARS) {
      return NextResponse.json(
        { error: `Context exceeds maximum allowed length of ${MAX_CONTEXT_CHARS} characters.` },
        { status: 400 }
      );
    }
    if (currentDraft && currentDraft.length > MAX_CURRENT_DRAFT_CHARS) {
      return NextResponse.json(
        { error: `Current draft exceeds maximum allowed length of ${MAX_CURRENT_DRAFT_CHARS} characters.` },
        { status: 400 }
      );
    }
    if (followUpMessage && followUpMessage.length > MAX_FOLLOW_UP_CHARS) {
      return NextResponse.json(
        { error: `Refinement instruction exceeds maximum allowed length of ${MAX_FOLLOW_UP_CHARS} characters.` },
        { status: 400 }
      );
    }

    log.info("Request parameters resolved", {
      userId: user.id,
      topic,
      hasContext: Boolean(userContext),
      contextLengthChars: userContext?.length || 0,
      domain: domain || "auto",
      archetype: archetype || "auto",
      tone: tone || "conversational",
      hasCurrentDraft: Boolean(currentDraft),
      webSearchEnabled: Boolean(webSearchEnabled),
    });

    const classification = classifyIntent({
      message: latestUserMessage,
      currentDraft,
      topic,
      context: userContext,
    });

    log.info("Intent classified", {
      intent: classification.intent,
      scope: classification.targetScope,
      reason: classification.reason,
    });

    const creds = await resolveAgentCredentials(request, client, user.id);

    const provider = creds.provider || config.defaultProvider;
    const model = creds.model || config.defaultModel;
    const apiKey = creds.apiKey;
    const ollamaBaseUrl = creds.ollamaUrl;

    log.info("LLM credentials resolved", {
      userId: user.id,
      provider,
      model,
      hasApiKey: Boolean(apiKey),
    });

    const deadlineTimestamp = startTime + DRAFT_PIPELINE_DEADLINE_MS;
    const threadId = incomingThreadId || crypto.randomUUID();
    const runConfigurable = {
      userId: user.id,
      apiKey: apiKey || undefined,
    };

    const isRefinement = classification.intent === "refine" && Boolean(currentDraft);
    log.info("Starting agent streaming execution", { threadId, isRefinement });

    const abortController = new AbortController();
    const onRequestAbort = () => {
      if (!abortController.signal.aborted) {
        log.info("Client disconnected; aborting draft stream", { threadId });
        abortController.abort();
      }
    };
    if (request.signal) {
      if (request.signal.aborted) {
        abortController.abort();
      } else {
        request.signal.addEventListener("abort", onRequestAbort, { once: true });
      }
    }

    let isClosed = false;

    const responseStream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        const sendEvent = (eventData: StreamEvent) => {
          if (isClosed || abortController.signal.aborted) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(eventData)}\n\n`));
          } catch {
            isClosed = true;
          }
        };

        try {
          sendEvent({ type: "thread", threadId });

          // Case 1: Question or Missing Metric -> Conversational reply without modifying draft
          if (classification.intent === "question" || classification.intent === "missing_metric") {
            log.info("Answering user conversationally without modifying draft", {
              intent: classification.intent,
            });
            sendEvent({
              type: "chat_message",
              text: classification.conversationalReply || "",
            });
            sendEvent({
              type: "final",
              threadId,
              draft: currentDraft || "",
              intent: classification.intent,
            });
            return;
          }

          // Unified stateless LangGraph pipeline for both Case 2 (refinement) and Case 3 (initial draft)
          const initialState: State = {
            topic,
            context: userContext || "",
            domain: domain || null,
            archetype: archetype || null,
            tone: tone || null,
            activeArchetype: archetype || "auto",
            activeTone: tone || "conversational",
            userId: user.id,
            webSearchEnabled: Boolean(webSearchEnabled),
            llmProvider: provider || null,
            llmModel: model || null,
            ollamaBaseUrl: ollamaBaseUrl || null,
            deadlineTimestamp,
            activeDomain: domain || "general",
            intake: null,
            plan: "",
            searchContext: "",
            webSearchResults: [],
            webSearchQueries: [],
            webSearchSkippedReason: null,
            draft: isRefinement ? currentDraft! : "",
            alternativeHooks: [],
            userFeedback: isRefinement ? latestUserMessage : null,
            changeNote: null,
            refinementPasses: 0,
            critique: null,
            critiqueCount: 0,
            critiqueScores: [],
            bestDraft: isRefinement ? currentDraft! : "",
            bestScore: isRefinement ? 7 : 0,
            postContent: isRefinement ? currentDraft! : null,
            retries: 0,
            error: null,
            reasoningSteps: [],
            failedNode: null,
            lastFailedNode: null,
            errorRecoveryCount: 0,
            nodeRecoveryCounts: {},
            rawLlmResponse: null,
            servingProvider: null,
          };

          const eventStream = agent.streamEvents(initialState, {
            version: "v2",
            signal: abortController.signal,
            configurable: runConfigurable,
            runName: isRefinement ? "praxis-refine-pipeline" : "praxis-draft-pipeline",
            tags: [
              "praxis",
              "linkedin-agent",
              domain || "general",
              provider || "gemini",
              model || "default",
            ],
            metadata: {
              userId: user.id,
              threadId,
              topic: topic || "untitled",
              provider,
              model,
              intent: classification.intent,
            },
          });

          let currentStepTitle = "";
          let rootRunId: string | undefined;
          let finalState: Partial<State> | null = null;

          for await (const event of eventStream) {
            if (abortController.signal.aborted) break;

            if (!rootRunId && event.run_id) {
              rootRunId = event.run_id;
            }
            if (event.event === "on_chain_start") {
              const nodeName = event.name;
              if (STREAMABLE_NODES.has(nodeName)) {
                const title = NODE_TITLES[nodeName];
                currentStepTitle = title;
                sendEvent({ type: "node_start", node: nodeName, title });
              }
            } else if (event.event === "on_chat_model_stream" && currentStepTitle) {
              const content = event.data.chunk?.content;
              if (typeof content === "string" && content) {
                sendEvent({ type: "token", node: currentStepTitle, text: content });
              } else if (Array.isArray(content)) {
                for (const part of content) {
                  if (part.type === "text" && part.text) {
                    if (part.thought) {
                      sendEvent({ type: "thinking", node: "Model Thinking", text: part.text });
                    } else {
                      sendEvent({ type: "token", node: currentStepTitle, text: part.text });
                    }
                  }
                }
              }
            } else if (event.event === "on_tool_start") {
              const toolInput = (event.data?.input as { query?: string; skippedReason?: string }) || {};
              sendEvent({
                type: "tool_call",
                toolCallId: event.run_id || `search-${Date.now()}`,
                toolName: event.name || "web_search",
                status: "running",
                args: toolInput,
              });
            } else if (event.event === "on_tool_end") {
              const toolInput = (event.data?.input as { query?: string; skippedReason?: string }) || {};
              const toolOutput =
                (event.data?.output as { results?: Array<{ title: string; domain: string }>; skippedReason?: string }) || {
                  results: [],
                };
              sendEvent({
                type: "tool_call",
                toolCallId: event.run_id || `search-${Date.now()}`,
                toolName: event.name || "web_search",
                status: "complete",
                args: toolInput,
                result: toolOutput,
              });
            } else if (event.event === "on_chain_end") {
              if (rootRunId && event.run_id === rootRunId && event.data?.output) {
                finalState = event.data.output as Partial<State>;
              }
              const nodeName = event.name;
              if (STREAMABLE_NODES.has(nodeName)) {
                sendEvent({ type: "node_end", node: nodeName, title: currentStepTitle });
              }
            }
          }

          if (abortController.signal.aborted) {
            return;
          }

          const durationMs = Date.now() - startTime;

          if (!finalState) {
            log.error("Agent completed without producing final state", { durationMs });
            sendEvent({
              type: "error",
              message: "Agent completed without producing final state.",
              code: "UNKNOWN",
            });
          } else if (finalState.error) {
            log.error("Agent completed with error", { error: finalState.error, durationMs });
            const errorInfo =
              finalState.errorDetails ??
              classifyAgentError(finalState.error, finalState.failedNode || finalState.lastFailedNode);
            sendEvent({
              type: "error",
              message: redactSecrets(finalState.error),
              code: errorInfo.code,
              retryAfterSeconds: errorInfo.retryAfterSeconds,
              retryAfterMs: errorInfo.retryAfterMs,
              failedNode: errorInfo.failedNode || finalState.failedNode || finalState.lastFailedNode || undefined,
            });
          } else if (!finalState.postContent) {
            log.error("Agent completed without producing draft content", { durationMs });
            sendEvent({
              type: "error",
              message: "Agent completed without producing draft content.",
              code: "UNKNOWN",
            });
          } else {
            const finalChangeNote =
              finalState.changeNote ||
              (isRefinement ? classification.changeNote || "Refined draft based on feedback" : undefined);

            if (isRefinement && finalChangeNote) {
              sendEvent({ type: "change_note", note: finalChangeNote });
            }

            log.info("Agent completed successfully", {
              durationMs,
              draftLengthChars: finalState.postContent.length,
              finalScore: finalState.critique?.score,
              critiqueCount: finalState.critiqueCount,
              hooksCount: finalState.alternativeHooks?.length || 0,
            });

            sendEvent({
              type: "final",
              threadId,
              runId: rootRunId,
              draft: finalState.postContent,
              changeNote: finalChangeNote,
              intent: classification.intent,
              reasoningSteps: finalState.reasoningSteps,
              critique: finalState.critique,
              critiqueScores: finalState.critiqueScores,
              alternativeHooks: finalState.alternativeHooks || [],
              webSearchResults: finalState.webSearchResults || [],
              webSearchQueries: finalState.webSearchQueries || [],
              webSearchSkippedReason: finalState.webSearchSkippedReason || null,
            });
          }
        } catch (err: unknown) {
          if (abortController.signal.aborted) {
            return;
          }
          const durationMs = Date.now() - startTime;
          const msg = err instanceof Error ? err.message : "Unknown error";
          log.error("Stream execution error", { error: redactSecrets(msg), durationMs });
          const errorInfo = classifyAgentError(err);
          sendEvent({
            type: "error",
            message: redactSecrets(msg),
            code: errorInfo.code,
            retryAfterSeconds: errorInfo.retryAfterSeconds,
            retryAfterMs: errorInfo.retryAfterMs,
          });
        } finally {
          if (request.signal) {
            request.signal.removeEventListener("abort", onRequestAbort);
          }
          if (!isClosed) {
            isClosed = true;
            try {
              controller.close();
            } catch {
              // Stream already closed by client cancel
            }
          }
        }
      },
      cancel() {
        isClosed = true;
        if (!abortController.signal.aborted) {
          log.info("SSE stream cancelled by consumer; aborting graph execution", { threadId });
          abortController.abort();
        }
        if (request.signal) {
          request.signal.removeEventListener("abort", onRequestAbort);
        }
      },
    });

    return new Response(responseStream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err: unknown) {
    const durationMs = Date.now() - startTime;
    const msg = err instanceof Error ? err.message : "Unknown error";
    log.error("Draft API handler failed", { error: redactSecrets(msg), durationMs });
    return NextResponse.json({ error: redactSecrets(msg) }, { status: 500 });
  }
}
