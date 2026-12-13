import { useState, useEffect, useCallback } from "react";
import { publishPost } from "@/lib/api";
import { cleanErrorMessage } from "@/lib/utils";
import type { CustomKeys, HookOption, StreamEvent } from "@/types";
import { useAgentSettings } from "./useAgentSettings";
import { useAgentMedia } from "./useAgentMedia";
import {
  useDraftVersions,
  resolveHookSelection,
} from "./useDraftVersions";
import { useDraftStream } from "./useDraftStream";

function clearDraftStorage(threadId: string | null) {
  if (typeof window === "undefined") return;
  localStorage.removeItem("praxis_draft_text");
  localStorage.removeItem("praxis_thread_id");
  localStorage.removeItem("praxis_reasoning_steps");
  localStorage.removeItem("praxis_alternative_hooks");
  localStorage.removeItem("praxis_draft_versions");
  localStorage.removeItem("praxis_active_version_index");
  if (threadId) {
    localStorage.removeItem(`praxis_alternative_hooks_${threadId}`);
    localStorage.removeItem(`praxis_draft_versions_${threadId}`);
    localStorage.removeItem(`praxis_active_version_index_${threadId}`);
  }
}

export function useAgent() {
  const [customTopic, setCustomTopic] = useState("");
  const [context, setContext] = useState("");
  const [domain, setDomain] = useState("auto");
  const [archetype, setArchetype] = useState("auto");
  const [tone, setTone] = useState("conversational");
  const [draftText, setDraftText] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [postUrl, setPostUrl] = useState<string | null>(null);
  const [reasoningSteps, setReasoningSteps] = useState<Array<{ title: string; output: string }>>([]);
  const [alternativeHooks, setAlternativeHooks] = useState<HookOption[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [critiqueScore, setCritiqueScore] = useState<number | null>(null);
  const [critiqueVerdict, setCritiqueVerdict] = useState<string | null>(null);
  const [status, setStatus] = useState({ gen: false, pub: false, err: null as string | null });

  const settings = useAgentSettings();
  const media = useAgentMedia(settings.token);
  const versions = useDraftVersions();
  const stream = useDraftStream();

  // Hydrate workspace state from localStorage on client mount
  useEffect(() => {
    if (typeof window === "undefined") return;

    queueMicrotask(() => {
      const savedTopic = localStorage.getItem("praxis_custom_topic");
      if (savedTopic) setCustomTopic(savedTopic);

      const savedContext = localStorage.getItem("praxis_context");
      if (savedContext) setContext(savedContext);

      const savedDomain = localStorage.getItem("praxis_domain");
      if (savedDomain) setDomain(savedDomain);

      const savedArchetype = localStorage.getItem("praxis_archetype");
      if (savedArchetype) setArchetype(savedArchetype);

      const savedTone = localStorage.getItem("praxis_tone");
      if (savedTone) setTone(savedTone);

      const savedSearch = localStorage.getItem("praxis_web_search_enabled");
      if (savedSearch) setWebSearchEnabled(savedSearch === "true");

      const savedDraft = localStorage.getItem("praxis_draft_text");
      if (savedDraft) setDraftText(savedDraft);

      const savedThread = localStorage.getItem("praxis_thread_id");
      if (savedThread) setThreadId(savedThread);

      const savedSteps = localStorage.getItem("praxis_reasoning_steps");
      if (savedSteps) {
        try {
          setReasoningSteps(JSON.parse(savedSteps));
        } catch {
          localStorage.removeItem("praxis_reasoning_steps");
        }
      }

      const savedHooks = localStorage.getItem("praxis_alternative_hooks");
      if (savedHooks) {
        try {
          setAlternativeHooks(JSON.parse(savedHooks));
        } catch {
          localStorage.removeItem("praxis_alternative_hooks");
        }
      }

      const savedVersions = localStorage.getItem("praxis_draft_versions");
      if (savedVersions) {
        try {
          const parsed = JSON.parse(savedVersions);
          if (Array.isArray(parsed) && parsed.length > 0) {
            versions.setDraftVersions(parsed);
            const savedIdx = localStorage.getItem("praxis_active_version_index");
            const parsedIdx = savedIdx !== null ? parseInt(savedIdx, 10) : parsed.length - 1;
            const validIdx =
              !isNaN(parsedIdx) && parsedIdx >= 0 && parsedIdx < parsed.length
                ? parsedIdx
                : parsed.length - 1;
            versions.setActiveVersionIndex(validIdx);
            if (parsed[validIdx]?.draft) {
              setDraftText(parsed[validIdx].draft);
            }
          }
        } catch {
          localStorage.removeItem("praxis_draft_versions");
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slice 1: Debounced persistence for prompt inputs & controls
  useEffect(() => {
    if (typeof window === "undefined" || !settings.isHydrated.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("praxis_custom_topic", customTopic);
        localStorage.setItem("praxis_context", context);
        localStorage.setItem("praxis_domain", domain);
        localStorage.setItem("praxis_archetype", archetype);
        localStorage.setItem("praxis_tone", tone);
        localStorage.setItem("praxis_web_search_enabled", String(webSearchEnabled));
      } catch (err) {
        console.warn("Failed to persist composer parameters:", err);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [customTopic, context, domain, archetype, tone, webSearchEnabled, settings.isHydrated]);

  // Slice 2: Debounced persistence for generated draft, versions, and hooks
  useEffect(() => {
    if (typeof window === "undefined" || !settings.isHydrated.current) return;
    const timer = setTimeout(() => {
      try {
        if (draftText) localStorage.setItem("praxis_draft_text", draftText);
        else localStorage.removeItem("praxis_draft_text");

        if (threadId) localStorage.setItem("praxis_thread_id", threadId);
        else localStorage.removeItem("praxis_thread_id");

        if (reasoningSteps.length > 0) {
          localStorage.setItem("praxis_reasoning_steps", JSON.stringify(reasoningSteps));
        } else {
          localStorage.removeItem("praxis_reasoning_steps");
        }

        if (alternativeHooks.length > 0) {
          localStorage.setItem("praxis_alternative_hooks", JSON.stringify(alternativeHooks));
        } else {
          localStorage.removeItem("praxis_alternative_hooks");
        }

        if (versions.draftVersions.length > 0) {
          localStorage.setItem("praxis_draft_versions", JSON.stringify(versions.draftVersions));
          localStorage.setItem("praxis_active_version_index", String(versions.activeVersionIndex));
        } else {
          localStorage.removeItem("praxis_draft_versions");
          localStorage.removeItem("praxis_active_version_index");
        }
      } catch (err) {
        console.warn("Failed to persist draft workspace:", err);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [
    draftText,
    threadId,
    reasoningSteps,
    alternativeHooks,
    versions.draftVersions,
    versions.activeVersionIndex,
    settings.isHydrated,
  ]);

  const buildRequestHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (settings.token) headers["Authorization"] = `Bearer ${settings.token}`;
    if (settings.provider) headers["x-llm-provider"] = settings.provider;
    if (settings.apiKey) headers["x-llm-api-key"] = settings.apiKey;
    if (settings.modelName) headers["x-llm-model"] = settings.modelName;
    if (settings.ollamaBaseUrl) headers["x-ollama-base-url"] = settings.ollamaBaseUrl;
    return headers;
  }, [settings.token, settings.provider, settings.apiKey, settings.modelName, settings.ollamaBaseUrl]);

  const handleStreamEvent = useCallback(
    (event: StreamEvent, isRefineRun: boolean) => {
      if (event.type === "thread") {
        setThreadId(event.threadId);
      } else if (event.type === "node_start") {
        if (event.node === "generateDraft" || event.node === "refineDraft") {
          setStreamingText("");
          if (!isRefineRun) setDraftText(null);
        }
        setReasoningSteps((prev) => {
          if (prev.some((s) => s.title === event.title)) return prev;
          return [...prev, { title: event.title, output: "" }];
        });
      } else if (event.type === "token" || event.type === "thinking") {
        if (event.type === "token") {
          const isDraftToken =
            event.node === "Writing First Draft" ||
            event.node === "Refining Based on Feedback" ||
            event.node === "Refining Draft" ||
            event.node === "Polishing Refinement" ||
            event.node === "generateDraft" ||
            event.node === "refineDraft";

          if (isDraftToken) {
            setStreamingText((prev) => (prev ? prev + event.text : event.text));
          }
        }
        setReasoningSteps((prev) => {
          const stepIdx = prev.findIndex((s) => s.title === event.node);
          if (stepIdx === -1) {
            return [...prev, { title: event.node, output: event.text }];
          }
          const next = [...prev];
          next[stepIdx] = {
            ...next[stepIdx],
            output: next[stepIdx].output + event.text,
          };
          return next;
        });
      } else if (event.type === "final") {
        if (event.runId) setRunId(event.runId);
        if (event.critique?.score !== undefined) setCritiqueScore(event.critique.score);
        if (event.critique?.verdict) setCritiqueVerdict(event.critique.verdict);

        const effectiveDraft = event.draft;
        const hooksToUse =
          event.alternativeHooks && event.alternativeHooks.length > 0
            ? event.alternativeHooks
            : isRefineRun
              ? alternativeHooks
              : [];

        if (hooksToUse.length > 0) {
          setAlternativeHooks(hooksToUse);
        } else if (!isRefineRun) {
          setAlternativeHooks([]);
        }

        setStreamingText(effectiveDraft);
        setDraftText(effectiveDraft);
        if (event.reasoningSteps && event.reasoningSteps.length > 0) {
          setReasoningSteps(event.reasoningSteps);
        }

        if (isRefineRun || (event.changeNote && !event.changeNote.toLowerCase().includes("initial"))) {
          versions.addVersion(effectiveDraft, event.changeNote || "Refined Draft");
        } else {
          versions.initVersions(effectiveDraft, hooksToUse, event.changeNote);
        }
      } else if (event.type === "alternative_hooks") {
        setAlternativeHooks(event.hooks);
      } else if (event.type === "error") {
        throw new Error(event.message || "Draft generation failed");
      }
    },
    [alternativeHooks, versions]
  );

  const handleGenerate = async (customInstruction?: string) => {
    setStatus({ gen: true, pub: false, err: null });
    setDraftText(null);
    setStreamingText("");
    setPostUrl(null);
    setReasoningSteps([]);
    setAlternativeHooks([]);
    setCritiqueScore(null);
    setCritiqueVerdict(null);
    versions.resetVersions();
    stream.resetWebSearch();
    setRunId(null);
    clearDraftStorage(threadId);

    try {
      await stream.executeStream(
        {
          topic: customTopic || undefined,
          context: context
            ? `${context}${customInstruction ? `\n\nInstructions: ${customInstruction}` : ""}`
            : customInstruction || undefined,
          domain: domain === "auto" ? undefined : domain,
          archetype: archetype === "auto" ? undefined : archetype,
          tone: tone || undefined,
          webSearchEnabled,
        },
        buildRequestHeaders(),
        {
          onEvent: (event) => handleStreamEvent(event, false),
          onUnauthorized: () => {
            settings.setToken(null);
            settings.setUser(null);
            setStatus((p) => ({ ...p, err: "Your session has expired. Please sign in again." }));
          },
        }
      );
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : "Unknown error";
      setStatus((p) => ({ ...p, err: cleanErrorMessage(rawMsg) }));
    } finally {
      setStatus((p) => ({ ...p, gen: false }));
    }
  };

  const handleRefine = async (instruction: string) => {
    const trimmedInstruction = instruction.trim();
    const activeDraft = draftText || streamingText;
    if (!trimmedInstruction || !activeDraft) {
      return handleGenerate(trimmedInstruction);
    }

    setStatus({ gen: true, pub: false, err: null });
    setStreamingText("");
    setPostUrl(null);
    setReasoningSteps([]);

    try {
      await stream.executeStream(
        {
          topic: customTopic || undefined,
          context: context || undefined,
          domain: domain === "auto" ? undefined : domain,
          archetype: archetype === "auto" ? undefined : archetype,
          tone: tone || undefined,
          currentDraft: activeDraft,
          threadId: threadId || undefined,
          followUpMessage: trimmedInstruction,
          webSearchEnabled,
        },
        buildRequestHeaders(),
        {
          onEvent: (event) => handleStreamEvent(event, true),
          onUnauthorized: () => {
            settings.setToken(null);
            settings.setUser(null);
            setStatus((p) => ({ ...p, err: "Your session has expired. Please sign in again." }));
          },
        }
      );
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : "Unknown error";
      setStatus((p) => ({ ...p, err: cleanErrorMessage(rawMsg) }));
    } finally {
      setStatus((p) => ({ ...p, gen: false }));
    }
  };

  const handleUndo = useCallback(() => {
    if (versions.activeVersionIndex > 0 && versions.draftVersions[versions.activeVersionIndex - 1]) {
      const nextIdx = versions.activeVersionIndex - 1;
      versions.setActiveVersionIndex(nextIdx);
      setDraftText(versions.draftVersions[nextIdx].draft);
    }
  }, [versions]);

  const handleRedo = useCallback(() => {
    if (
      versions.activeVersionIndex < versions.draftVersions.length - 1 &&
      versions.draftVersions[versions.activeVersionIndex + 1]
    ) {
      const nextIdx = versions.activeVersionIndex + 1;
      versions.setActiveVersionIndex(nextIdx);
      setDraftText(versions.draftVersions[nextIdx].draft);
    }
  }, [versions]);

  const handleSelectVersion = useCallback(
    (index: number) => {
      if (index >= 0 && index < versions.draftVersions.length && versions.draftVersions[index]) {
        versions.setActiveVersionIndex(index);
        setDraftText(versions.draftVersions[index].draft);
      }
    },
    [versions]
  );

  const handlePublish = async (contentToPublish?: string) => {
    const finalContent =
      contentToPublish !== undefined ? contentToPublish : draftText || streamingText;
    if (!finalContent) {
      setStatus((p) => ({ ...p, err: "No draft content to publish." }));
      return;
    }
    if (!threadId) {
      setStatus((p) => ({ ...p, err: "No active thread ID. Please generate a draft first." }));
      return;
    }

    setStatus({ gen: false, pub: true, err: null });

    try {
      const keysPayload: CustomKeys = settings.token
        ? {
            token: settings.token,
            liToken: settings.liToken || undefined,
            liUrn: settings.liUrn || undefined,
          }
        : {
            liToken: settings.liToken || undefined,
            liUrn: settings.liUrn || undefined,
          };

      const res = await publishPost(threadId, finalContent, keysPayload, media.selectedFiles, {
        topic: customTopic || undefined,
        domain: domain !== "auto" ? domain : undefined,
        critiqueScore,
      });

      if (res.error) {
        setStatus((p) => ({ ...p, err: res.error || "Publishing failed." }));
      } else if (res.postUrl) {
        setPostUrl(res.postUrl);
        setDraftText(null);
        setStreamingText(null);
        setReasoningSteps([]);
        setAlternativeHooks([]);
        setCritiqueScore(null);
        setCritiqueVerdict(null);
        versions.resetVersions();
        stream.resetWebSearch();
        setRunId(null);
        media.clearFiles();
        clearDraftStorage(threadId);
        setThreadId(null);
      }
    } catch (err: unknown) {
      const apiErr = err as { status?: number; response?: { status?: number } };
      if ((apiErr.status ?? apiErr.response?.status) === 401) {
        settings.setToken(null);
        settings.setUser(null);
        setStatus((p) => ({ ...p, err: "Your session has expired. Please sign in again." }));
        return;
      }
      const rawMsg = err instanceof Error ? err.message : "Failed to publish post.";
      setStatus((p) => ({ ...p, err: cleanErrorMessage(rawMsg) }));
    } finally {
      setStatus((p) => ({ ...p, pub: false }));
    }
  };

  const handleUploadFile = (file: File) => {
    setStatus((p) => ({ ...p, err: null }));
    media.handleUploadFile(file, (msg) => {
      setStatus((p) => ({ ...p, err: msg }));
    });
  };

  const handleClearDraft = () => {
    stream.abortStream();
    setDraftText(null);
    setStreamingText(null);
    setThreadId(null);
    setReasoningSteps([]);
    setAlternativeHooks([]);
    setCritiqueScore(null);
    setCritiqueVerdict(null);
    versions.resetVersions();
    stream.resetWebSearch();
    setRunId(null);
    media.clearFiles();
    clearDraftStorage(threadId);
  };

  const handleNewPost = () => {
    stream.abortStream();
    setPostUrl(null);
    setDraftText(null);
    setStreamingText(null);
    setThreadId(null);
    setReasoningSteps([]);
    setAlternativeHooks([]);
    setCritiqueScore(null);
    setCritiqueVerdict(null);
    versions.resetVersions();
    stream.resetWebSearch();
    setRunId(null);
    media.clearFiles();
    setCustomTopic("");
    setContext("");
    clearDraftStorage(threadId);
    if (typeof window !== "undefined") {
      localStorage.removeItem("praxis_custom_topic");
      localStorage.removeItem("praxis_context");
    }
  };

  const handleApplyHook = (newHook: string) => {
    const current = draftText || streamingText;
    if (!current) return;

    const { updatedDraft, nextVersions, nextActiveIndex } = resolveHookSelection(
      versions.draftVersions,
      versions.activeVersionIndex,
      current,
      newHook,
      alternativeHooks
    );

    versions.setDraftVersions(nextVersions);
    versions.setActiveVersionIndex(nextActiveIndex);
    setDraftText(updatedDraft);
    if (streamingText !== null) {
      setStreamingText(null);
    }
  };

  const handleDismissError = () => {
    setStatus((p) => ({ ...p, err: null }));
  };

  return {
    customTopic,
    context,
    domain,
    archetype,
    tone,
    draftText,
    streamingText,
    threadId,
    postUrl,
    isGenerating: status.gen,
    isPublishing: status.pub,
    error: status.err,
    provider: settings.provider,
    apiKey: settings.apiKey,
    modelName: settings.modelName,
    ollamaBaseUrl: settings.ollamaBaseUrl,
    liToken: settings.liToken,
    liUrn: settings.liUrn,
    liTokenExpiresAt: settings.liTokenExpiresAt,
    isSettingsOpen: settings.isSettingsOpen,
    user: settings.user,
    token: settings.token,
    isHydrating: settings.isHydrating,
    isAuthenticated: settings.isAuthenticated,
    selectedFiles: media.selectedFiles,
    isUploading: media.isUploading,
    reasoningSteps,
    alternativeHooks,
    draftVersions: versions.draftVersions,
    activeVersionIndex: versions.activeVersionIndex,
    webSearchResults: stream.webSearch.results,
    isSearchingWeb: stream.webSearch.isSearching,
    webSearchQuery: stream.webSearch.query,
    webSearchSkippedReason: stream.webSearch.skippedReason,
    critiqueScore,
    critiqueVerdict,
    runId,
    setAlternativeHooks,
    handleApplyHook,
    addDraftVersion: versions.addVersion,
    initDraftVersions: versions.initVersions,
    handleUndo,
    handleRedo,
    handleSelectVersion,
    setCustomTopic,
    setContext,
    setDomain,
    setArchetype,
    setTone,
    webSearchEnabled,
    setWebSearchEnabled,
    setDraftText,
    setStreamingText,
    setProvider: settings.setProvider,
    setApiKey: settings.setApiKey,
    setModelName: settings.setModelName,
    setOllamaBaseUrl: settings.setOllamaBaseUrl,
    setLiToken: settings.setLiToken,
    setLiUrn: settings.setLiUrn,
    setIsSettingsOpen: settings.setIsSettingsOpen,
    setSelectedFiles: media.setSelectedFiles,
    setReasoningSteps,
    handleGenerate,
    handleRefine,
    handlePublish,
    handleUploadFile,
    handleClearDraft,
    handleNewPost,
    handleDismissError,
    handleSaveSettings: settings.handleSaveSettings,
    handleSignOut: settings.handleSignOut,
    handleDisconnectLinkedIn: settings.handleDisconnectLinkedIn,
  };
}
