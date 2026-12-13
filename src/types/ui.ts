import type React from "react";
import type { MediaFileMetadata } from "./media";
import type { DraftVersion } from "./agent";
import type { HookOption } from "./stream";

export type { HookOption };

/**
 * Props for topic composition in AssistantComposer.
 */
export interface BaseComposerProps {
  customTopic: string;
  context: string;
  domain?: string;
  archetype?: string;
  tone?: string;
  isGenerating: boolean;
  setCustomTopic: (val: string) => void;
  setContext: (val: string) => void;
  setDomain?: (val: string) => void;
  setArchetype?: (val: string) => void;
  setTone?: (val: string) => void;
  webSearchEnabled?: boolean;
  setWebSearchEnabled?: (val: boolean) => void;
  onGenerate: (instruction?: string | React.MouseEvent<HTMLElement>) => void;
  hasDraft?: boolean;
  reasoningSteps?: Array<{ title: string; output: string }>;
  critiqueScore?: number | null;
  critiqueVerdict?: string | null;
  onRefine?: (instruction: string) => void;
  onNewPost?: () => void;
}

/**
 * Props for thread draft editing in AssistantThread.
 */
export interface BaseThreadEditorProps {
  runId?: string | null;
  draftText: string | null;
  streamingText: string | null;
  isGenerating: boolean;
  onStreamingComplete?: () => void;
  isPublishing: boolean;
  selectedFiles: MediaFileMetadata[];
  setSelectedFiles: React.Dispatch<React.SetStateAction<MediaFileMetadata[]>>;
  isUploading: boolean;
  onUploadFile: (file: File) => void;
  onChange: (value: string) => void;
  onPublish: () => void;
  onDiscard?: () => void;
  onRetry?: () => void;
  onOpenSettings?: () => void;
  error?: string | Error | null;
  onDismissError?: () => void;
  reasoningSteps?: Array<{ title: string; output: string }>;
  alternativeHooks?: Array<{
    type: "metric" | "contrarian" | "incident" | "curiosity" | "question" | "hiring";
    hook: string;
    rationale: string;
  }>;
  onApplyHook?: (newHook: string) => void;
  draftVersions?: DraftVersion[];
  activeVersionIndex?: number;
  onUndo?: () => void;
  onRedo?: () => void;
  onSelectVersion?: (index: number) => void;
  webSearchResults?: Array<{ title: string; domain: string }>;
  isSearchingWeb?: boolean;
  webSearchQuery?: string;
  webSearchSkippedReason?: string | null;
  user?: {
    name?: string;
    email?: string;
    avatarUrl?: string;
    headline?: string;
  } | null;
  onNewPost?: () => void;
  onRefine?: (instruction: string) => void;
}
