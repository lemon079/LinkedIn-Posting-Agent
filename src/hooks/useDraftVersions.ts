import { useState, useCallback } from "react";
import type { DraftVersion, HookOption } from "@/types";

export const MAX_DRAFTS = 10;

export function splitHookAndBody(rawDraft: string): { hook: string; body: string } {
  const trimmed = rawDraft.trim();
  const doubleBreakIdx = trimmed.indexOf("\n\n");
  if (doubleBreakIdx !== -1) {
    return {
      hook: trimmed.slice(0, doubleBreakIdx).trim(),
      body: trimmed.slice(doubleBreakIdx + 2).trimStart(),
    };
  }
  const singleBreakIdx = trimmed.indexOf("\n");
  if (singleBreakIdx !== -1) {
    return {
      hook: trimmed.slice(0, singleBreakIdx).trim(),
      body: trimmed.slice(singleBreakIdx + 1).trimStart(),
    };
  }
  return { hook: trimmed, body: "" };
}

export function applyHookToDraft(current: string, newHook: string): string {
  const trimmedNewHook = newHook.trim();
  const { body } = splitHookAndBody(current);
  return body ? `${trimmedNewHook}\n\n${body}` : trimmedNewHook;
}

export function buildInitialDraftVersions(
  rawDraft: string,
  hooks: HookOption[],
  initialChangeNote?: string,
  now = Date.now()
): { versions: DraftVersion[]; activeIndex: number } {
  const trimmed = rawDraft.trim();
  if (!trimmed) {
    return { versions: [], activeIndex: 0 };
  }

  const { hook: initialHook, body } = splitHookAndBody(trimmed);

  const initialVersion: DraftVersion = {
    id: `v1-${now}`,
    versionNumber: 1,
    draft: rawDraft,
    label: "v1",
    changeNote: initialChangeNote || "Initial Draft",
    timestamp: now,
    hookText: initialHook,
  };

  const validHooks = Array.isArray(hooks) ? hooks.filter((h) => h?.hook?.trim()) : [];
  const hookVersions: DraftVersion[] = validHooks.map((h, idx) => {
    const trimmedHook = h.hook.trim();
    const hookDraft = body ? `${trimmedHook}\n\n${body}` : trimmedHook;
    const num = idx + 2;
    return {
      id: `v${num}-${now + idx + 1}`,
      versionNumber: num,
      draft: hookDraft,
      label: `v${num}`,
      changeNote: `Hook: ${h.type}`,
      timestamp: now + idx + 1,
      hookText: trimmedHook,
    };
  });

  return {
    versions: [initialVersion, ...hookVersions].slice(0, MAX_DRAFTS),
    activeIndex: 0,
  };
}

export function appendDraftVersion(
  prev: DraftVersion[],
  activeVersionIndex: number,
  text: string,
  changeNote?: string,
  hookText?: string,
  now = Date.now()
): { nextVersions: DraftVersion[]; nextActiveIndex: number } {
  const trimmedText = text.trim();
  const trimmedHook = hookText?.trim();

  if (
    activeVersionIndex >= 0 &&
    activeVersionIndex < prev.length &&
    prev[activeVersionIndex].draft.trim() === trimmedText
  ) {
    return { nextVersions: prev, nextActiveIndex: activeVersionIndex };
  }

  if (trimmedHook) {
    const existingHookIdx = prev.findIndex(
      (v) => (v.hookText && v.hookText === trimmedHook) || v.draft.trim().startsWith(trimmedHook)
    );
    if (existingHookIdx !== -1) {
      return { nextVersions: prev, nextActiveIndex: existingHookIdx };
    }
  }

  const existingTextIdx = prev.findIndex((v) => v.draft.trim() === trimmedText);
  if (existingTextIdx !== -1) {
    return { nextVersions: prev, nextActiveIndex: existingTextIdx };
  }

  const validIndex =
    activeVersionIndex >= 0 && activeVersionIndex < prev.length
      ? activeVersionIndex
      : prev.length - 1;
  let baseHistory = prev.slice(0, validIndex + 1);

  if (baseHistory.length >= MAX_DRAFTS) {
    baseHistory = baseHistory.slice(0, MAX_DRAFTS - 1);
  }

  const nextVersionNumber = baseHistory.length + 1;
  const newVersion: DraftVersion = {
    id: `v${nextVersionNumber}-${now}`,
    versionNumber: nextVersionNumber,
    draft: text,
    label: `v${nextVersionNumber}`,
    changeNote: changeNote || (nextVersionNumber === 1 ? "Initial Draft" : "Refined Draft"),
    timestamp: now,
    hookText: trimmedHook,
  };

  const nextVersions = [...baseHistory, newVersion];
  return { nextVersions, nextActiveIndex: nextVersions.length - 1 };
}

export function resolveHookSelection(
  versions: DraftVersion[],
  activeVersionIndex: number,
  currentDraft: string,
  newHook: string,
  availableHooks: HookOption[] = []
): { updatedDraft: string; nextVersions: DraftVersion[]; nextActiveIndex: number } {
  const trimmedNewHook = newHook.trim();

  const existingIndex = versions.findIndex(
    (v) =>
      (v.hookText && v.hookText === trimmedNewHook) ||
      v.draft.trim().startsWith(trimmedNewHook)
  );

  if (existingIndex !== -1) {
    return {
      updatedDraft: versions[existingIndex].draft,
      nextVersions: versions,
      nextActiveIndex: existingIndex,
    };
  }

  const updatedDraft = applyHookToDraft(currentDraft, trimmedNewHook);
  const hookObj = availableHooks.find((h) => h.hook.trim() === trimmedNewHook);
  const hookLabel = hookObj ? `Hook: ${hookObj.type}` : "Swapped Hook via Hook Lab";
  const { nextVersions, nextActiveIndex } = appendDraftVersion(
    versions,
    activeVersionIndex,
    updatedDraft,
    hookLabel,
    trimmedNewHook
  );

  return { updatedDraft, nextVersions, nextActiveIndex };
}

export function useDraftVersions() {
  const [draftVersions, setDraftVersions] = useState<DraftVersion[]>([]);
  const [activeVersionIndex, setActiveVersionIndex] = useState<number>(0);

  const initVersions = useCallback(
    (rawDraft: string, hooks: HookOption[], initialChangeNote?: string): string | null => {
      const { versions, activeIndex } = buildInitialDraftVersions(rawDraft, hooks, initialChangeNote);
      if (versions.length === 0) return null;
      setDraftVersions(versions);
      setActiveVersionIndex(activeIndex);
      return rawDraft;
    },
    []
  );

  const addVersion = useCallback(
    (text: string, changeNote?: string, hookText?: string) => {
      const { nextVersions, nextActiveIndex } = appendDraftVersion(
        draftVersions,
        activeVersionIndex,
        text,
        changeNote,
        hookText
      );
      setDraftVersions(nextVersions);
      setActiveVersionIndex(nextActiveIndex);
    },
    [draftVersions, activeVersionIndex]
  );

  const resetVersions = useCallback(() => {
    setDraftVersions([]);
    setActiveVersionIndex(0);
  }, []);

  return {
    draftVersions,
    setDraftVersions,
    activeVersionIndex,
    setActiveVersionIndex,
    initVersions,
    addVersion,
    resetVersions,
  };
}
