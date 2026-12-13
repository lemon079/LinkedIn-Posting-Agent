import { useState, useRef, useCallback, useEffect } from "react";
import axios from "axios";
import { getApiBaseUrl } from "@/lib/api/config";
import type { DraftRequest, StreamEvent } from "@/types";

export function parseSseChunkLines(
  previousBuffer: string,
  decodedChunk: string,
  isFinalFlush = false
): { events: StreamEvent[]; remainingBuffer: string } {
  const combined = previousBuffer + decodedChunk;
  const lines = combined.split(/\r?\n/);
  const remainingBuffer = isFinalFlush ? "" : lines.pop() || "";
  const events: StreamEvent[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("data:")) continue;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr || jsonStr === "[DONE]") continue;
    try {
      events.push(JSON.parse(jsonStr) as StreamEvent);
    } catch (err) {
      console.warn("Skipping unparseable SSE chunk:", jsonStr, err);
    }
  }

  return { events, remainingBuffer };
}

export interface WebSearchUiState {
  results: Array<{ title: string; domain: string }>;
  isSearching: boolean;
  query: string;
  skippedReason: string | null;
}

export interface StreamHandlers {
  onEvent: (event: StreamEvent) => void;
  onUnauthorized?: () => void;
}

export function useDraftStream() {
  const abortControllerRef = useRef<AbortController | null>(null);
  const [webSearch, setWebSearch] = useState<WebSearchUiState>({
    results: [],
    isSearching: false,
    query: "",
    skippedReason: null,
  });

  const abortStream = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const resetWebSearch = useCallback(() => {
    setWebSearch({
      results: [],
      isSearching: false,
      query: "",
      skippedReason: null,
    });
  }, []);

  useEffect(() => {
    return () => {
      abortStream();
    };
  }, [abortStream]);

  const executeStream = useCallback(
    async (
      payload: DraftRequest,
      headers: Record<string, string>,
      handlers: StreamHandlers
    ): Promise<void> => {
      abortStream();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      let stream: ReadableStream<Uint8Array>;
      try {
        const response = await axios.post<ReadableStream<Uint8Array>>(
          `${getApiBaseUrl()}/api/draft`,
          payload,
          {
            headers,
            adapter: "fetch",
            responseType: "stream",
            signal: controller.signal,
          }
        );

        if (!response.data) {
          throw new Error("No response body received from stream");
        }
        stream = response.data;
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        const axiosErr = err as { response?: { status?: number; data?: unknown } };
        if (axiosErr.response?.status === 401) {
          handlers.onUnauthorized?.();
          return;
        }
        const errorMsg =
          typeof axiosErr.response?.data === "string"
            ? axiosErr.response.data
            : err instanceof Error
              ? err.message
              : "Failed to generate draft. Please check your credentials and try again.";
        throw new Error(errorMsg);
      }

      const reader = stream.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const processEvents = (events: StreamEvent[]) => {
        for (const event of events) {
          if (event.type === "tool_call" && event.toolName === "web_search") {
            if (event.status === "running") {
              setWebSearch((prev) => ({
                ...prev,
                isSearching: true,
                query: event.args?.query || prev.query,
                skippedReason: event.args?.skippedReason ?? prev.skippedReason,
              }));
            } else if (event.status === "complete") {
              setWebSearch((prev) => ({
                results:
                  event.result?.results && event.result.results.length > 0
                    ? event.result.results
                    : prev.results,
                isSearching: false,
                query: event.args?.query || prev.query,
                skippedReason: event.result?.skippedReason ?? event.args?.skippedReason ?? null,
              }));
            }
          } else if (event.type === "final") {
            setWebSearch((prev) => ({
              results:
                event.webSearchResults && event.webSearchResults.length > 0
                  ? event.webSearchResults
                  : prev.results,
              isSearching: false,
              query: event.webSearchQueries?.[0] || prev.query,
              skippedReason:
                event.webSearchSkippedReason !== undefined
                  ? event.webSearchSkippedReason
                  : prev.skippedReason,
            }));
          }

          handlers.onEvent(event);
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) break;

          if (done) {
            const tail = decoder.decode();
            const flushed = parseSseChunkLines(buffer, tail, true);
            processEvents(flushed.events);
            break;
          }

          const decoded = decoder.decode(value, { stream: true });
          const parsed = parseSseChunkLines(buffer, decoded, false);
          buffer = parsed.remainingBuffer;
          processEvents(parsed.events);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Lock already released
        }
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [abortStream]
  );

  return {
    webSearch,
    resetWebSearch,
    executeStream,
    abortStream,
  };
}
