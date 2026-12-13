"use client";

import React, { useState, useCallback } from "react";
import dynamic from "next/dynamic";
import { useAgent } from "@/hooks/useAgent";
import { Header } from "@/components/layout/Header";
import { AssistantComposer } from "@/components/assistant-ui/composer";
import { AssistantThread } from "@/components/assistant-ui/thread";
import {
  SHOWCASE_TOPIC,
  SHOWCASE_CONTEXT,
  SHOWCASE_DRAFT,
  SHOWCASE_STEPS,
  PublishSuccessBanner,
  GuestAuthOverlay,
} from "@/components/workspace/WorkspaceChrome";
import { FileText, Sparkles, Loader2, Sliders } from "lucide-react";
import { cn } from "@/lib/utils";

const SettingsDialog = dynamic(
  () => import("@/components/SettingsDialog").then((m) => m.SettingsDialog),
  { ssr: false }
);

export default function Home() {
  const agent = useAgent();
  const [isRedirectingToLogin, setIsRedirectingToLogin] = useState(false);
  const [mobileTab, setMobileTab] = useState<"controls" | "draft">("controls");

  const handleInitiateLinkedInLogin = useCallback(() => {
    setIsRedirectingToLogin(true);
    // Full navigation is required because /api/auth/linkedin issues a 307 to external linkedin.com OAuth
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/api/auth/linkedin");
  }, []);

  const isGuest = !agent.isAuthenticated;
  const effectiveTopic = isGuest && !agent.customTopic ? SHOWCASE_TOPIC : agent.customTopic;
  const effectiveContext = isGuest && !agent.context ? SHOWCASE_CONTEXT : agent.context;
  const effectiveDraft = isGuest && !agent.draftText ? SHOWCASE_DRAFT : agent.draftText;
  const effectiveSteps = isGuest && agent.reasoningSteps.length === 0 ? SHOWCASE_STEPS : agent.reasoningSteps;

  const linkedInUser = agent.user
    ? {
        name:
          (agent.user.user_metadata?.full_name as string) ||
          (agent.user.user_metadata?.name as string) ||
          (agent.user.email ? agent.user.email.split("@")[0] : undefined),
        email: agent.user.email,
        avatarUrl:
          (agent.user.user_metadata?.avatar_url as string) ||
          (agent.user.user_metadata?.picture as string),
        headline: (agent.user.user_metadata?.headline as string) || "Preview • Posting as yourself",
      }
    : null;

  const onGenerateClick = (instruction?: string | React.MouseEvent<HTMLElement>) => {
    if (isGuest) {
      handleInitiateLinkedInLogin();
      return;
    }
    const customPrompt = typeof instruction === "string" ? instruction : undefined;
    agent.handleGenerate(customPrompt);
    setMobileTab("draft");
  };

  const onRefineClick = (instruction: string) => {
    if (isGuest) {
      handleInitiateLinkedInLogin();
      return;
    }
    if (agent.handleRefine) {
      agent.handleRefine(instruction);
    } else {
      agent.handleGenerate(instruction);
    }
    setMobileTab("draft");
  };

  const onNewPostClick = () => {
    agent.handleNewPost();
    setMobileTab("controls");
  };

  const onPublishClick = () => {
    if (isGuest) {
      handleInitiateLinkedInLogin();
    } else {
      agent.handlePublish();
    }
  };

  if (agent.isHydrating) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center space-y-3">
        <Loader2 className="size-8 text-brand-blue animate-spin" />
        <p className="text-xs font-semibold text-slate-500">Initializing workspace...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col antialiased selection:bg-brand-blue/20">
      <Header
        onOpenSettings={() => {
          if (isGuest) {
            handleInitiateLinkedInLogin();
            return;
          }
          if (!agent.isGenerating) agent.setIsSettingsOpen(true);
        }}
        onSignIn={handleInitiateLinkedInLogin}
        isAuthenticated={agent.isAuthenticated}
        disabled={agent.isGenerating}
        user={agent.user}
        liToken={agent.liToken}
      />

      <main className="flex-1 px-3.5 py-4 sm:px-5 sm:py-6 max-w-7xl w-full mx-auto">
        <div className="flex lg:hidden items-center justify-center p-1 bg-muted/60 dark:bg-slate-900/60 rounded-xl border border-border/80 mb-4 w-full select-none shadow-2xs">
          <button
            type="button"
            onClick={() => setMobileTab("controls")}
            className={cn(
              "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer",
              mobileTab === "controls"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Sliders className="size-3.5" />
            <span>Controls</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("draft")}
            className={cn(
              "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer relative",
              mobileTab === "draft"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Sparkles className="size-3.5 text-brand-blue" />
            <span>LinkedIn Canvas</span>
            {agent.isGenerating && (
              <span className="relative flex size-2 ml-1">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand-blue opacity-75" />
                <span className="relative inline-flex rounded-full size-2 bg-brand-blue" />
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-col lg:flex-row gap-5 items-start">
          <aside className={cn("w-full lg:w-[40%] xl:w-[38%] shrink-0", mobileTab === "controls" ? "block" : "hidden lg:block")}>
            <AssistantComposer
              customTopic={effectiveTopic}
              context={effectiveContext}
              domain={agent.domain}
              archetype={agent.archetype}
              tone={agent.tone}
              webSearchEnabled={agent.webSearchEnabled}
              setWebSearchEnabled={agent.setWebSearchEnabled}
              isGenerating={agent.isGenerating}
              setCustomTopic={agent.setCustomTopic}
              setContext={agent.setContext}
              setDomain={agent.setDomain}
              setArchetype={agent.setArchetype}
              setTone={agent.setTone}
              onGenerate={onGenerateClick}
              hasDraft={Boolean(effectiveDraft || agent.streamingText)}
              reasoningSteps={effectiveSteps}
              critiqueScore={agent.critiqueScore}
              critiqueVerdict={agent.critiqueVerdict}
              onRefine={onRefineClick}
              onNewPost={onNewPostClick}
            />
          </aside>

          <section className={cn("w-full lg:w-[60%] xl:w-[62%] min-w-0 space-y-5", mobileTab === "draft" ? "block" : "hidden lg:block")}>
            {agent.postUrl && (
              <PublishSuccessBanner postUrl={agent.postUrl} onNewPost={onNewPostClick} />
            )}

            {agent.isGenerating || agent.streamingText !== null || effectiveDraft !== null || Boolean(agent.error) ? (
              <div className="space-y-4 animate-fade-in-up">
                <AssistantThread
                  draftText={effectiveDraft}
                  streamingText={agent.streamingText}
                  isGenerating={agent.isGenerating}
                  onStreamingComplete={() => {
                    agent.setDraftText(agent.streamingText);
                    agent.setStreamingText(null);
                  }}
                  isPublishing={agent.isPublishing}
                  selectedFiles={agent.selectedFiles}
                  setSelectedFiles={agent.setSelectedFiles}
                  isUploading={agent.isUploading}
                  onUploadFile={agent.isAuthenticated ? agent.handleUploadFile : handleInitiateLinkedInLogin}
                  onChange={agent.isAuthenticated ? agent.setDraftText : () => {}}
                  onPublish={onPublishClick}
                  onDiscard={agent.handleClearDraft}
                  onRetry={onGenerateClick}
                  onOpenSettings={agent.isAuthenticated ? () => agent.setIsSettingsOpen(true) : handleInitiateLinkedInLogin}
                  error={agent.error}
                  onDismissError={agent.handleDismissError}
                  reasoningSteps={effectiveSteps}
                  alternativeHooks={agent.alternativeHooks}
                  onApplyHook={agent.handleApplyHook}
                  draftVersions={agent.draftVersions}
                  activeVersionIndex={agent.activeVersionIndex}
                  onUndo={agent.handleUndo}
                  onRedo={agent.handleRedo}
                  onSelectVersion={agent.handleSelectVersion}
                  webSearchResults={agent.webSearchResults}
                  isSearchingWeb={agent.isSearchingWeb}
                  webSearchQuery={agent.webSearchQuery}
                  webSearchSkippedReason={agent.webSearchSkippedReason}
                  user={linkedInUser}
                  runId={agent.runId}
                  onNewPost={onNewPostClick}
                />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-20 sm:py-24 border border-dashed border-border rounded-2xl text-muted-foreground space-y-3 bg-card shadow-level-1 animate-fade-in-up hover:border-outline transition duration-300">
                <FileText className="size-10 text-slate-300 animate-bounce duration-1000" />
                <p className="text-xs sm:text-sm font-medium text-slate-500 text-center px-4">
                  Configure parameters and generate a post draft.
                </p>
              </div>
            )}
          </section>
        </div>
      </main>

      {isGuest && (
        <GuestAuthOverlay
          isRedirectingToLogin={isRedirectingToLogin}
          onSignIn={handleInitiateLinkedInLogin}
        />
      )}

      {agent.isAuthenticated && (
        <SettingsDialog
          isOpen={agent.isSettingsOpen}
          onClose={() => agent.setIsSettingsOpen(false)}
          provider={agent.provider}
          setProvider={agent.setProvider}
          apiKey={agent.apiKey}
          setApiKey={agent.setApiKey}
          modelName={agent.modelName}
          setModelName={agent.setModelName}
          ollamaBaseUrl={agent.ollamaBaseUrl}
          setOllamaBaseUrl={agent.setOllamaBaseUrl}
          liToken={agent.liToken}
          setLiToken={agent.setLiToken}
          liUrn={agent.liUrn}
          setLiUrn={agent.setLiUrn}
          liTokenExpiresAt={agent.liTokenExpiresAt}
          user={agent.user}
          token={agent.token}
          onSave={agent.handleSaveSettings}
          onSignOut={agent.handleSignOut}
          onDisconnectLinkedIn={agent.handleDisconnectLinkedIn}
        />
      )}
    </div>
  );
}
