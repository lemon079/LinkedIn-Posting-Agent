"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { useMedia } from "use-media";
import { saveUserSettings } from "@/lib/api";
import { toast } from "sonner";
import type { User } from "@supabase/supabase-js";
import { Loader2, Settings2, Cloud, X } from "lucide-react";
import { LinkedInAccountSection } from "./settings/LinkedInAccountSection";
import { AiProviderSection } from "./settings/AiProviderSection";

export interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  isAuthenticated?: boolean;
  provider: string;
  setProvider: (val: string) => void;
  apiKey: string;
  setApiKey: (val: string) => void;
  modelName: string;
  setModelName: (val: string) => void;
  ollamaBaseUrl: string;
  setOllamaBaseUrl: (val: string) => void;
  liToken: string;
  setLiToken: (val: string) => void;
  liUrn: string;
  setLiUrn: (val: string) => void;
  liTokenExpiresAt?: number;
  user: User | null;
  onSignOut?: () => void;
  onDisconnectLinkedIn?: () => void;
  onSave?: () => Promise<void>;
  token?: string | null;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  isOpen,
  onClose,
  isAuthenticated,
  provider,
  setProvider,
  apiKey,
  setApiKey,
  modelName,
  setModelName,
  ollamaBaseUrl,
  setOllamaBaseUrl,
  liToken,
  setLiToken,
  liUrn,
  setLiUrn,
  liTokenExpiresAt,
  user,
  onSignOut,
  onDisconnectLinkedIn,
  onSave,
  token,
}) => {
  const isDesktop = useMedia("(min-width: 768px)");
  const [isSaving, setIsSaving] = useState(false);

  const handleApplySettings = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (onSave) {
        await onSave();
      } else {
        const minDelay = new Promise((resolve) => setTimeout(resolve, 500));
        if (token) {
          await Promise.all([
            saveUserSettings(
              { provider, apiKey, modelName, ollamaBaseUrl, liToken, liUrn, liTokenExpiresAt },
              token
            ),
            minDelay,
          ]);
        } else {
          if (typeof window !== "undefined") {
            localStorage.setItem("llm_provider", provider);
            localStorage.setItem("llm_model", modelName);
            localStorage.setItem("ollama_base_url", ollamaBaseUrl);
            localStorage.removeItem("llm_api_key");
            if (liUrn) localStorage.setItem("li_urn", liUrn);
            if (liTokenExpiresAt) localStorage.setItem("li_token_expires_at", String(liTokenExpiresAt));
          }
          await minDelay;
        }
      }
      toast.success("Settings applied successfully!");
      onClose();
    } catch (err: unknown) {
      console.error("Failed to apply settings:", err);
      const msg = err instanceof Error ? err.message : "Failed to apply settings. Please try again.";
      toast.error(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDisconnect = () => {
    if (onDisconnectLinkedIn) {
      onDisconnectLinkedIn();
    } else {
      setLiToken("");
      setLiUrn("");
      if (typeof window !== "undefined") {
        localStorage.removeItem("li_token");
        localStorage.removeItem("li_urn");
        localStorage.removeItem("li_token_expires_at");
      }
    }
  };

  const renderContent = (isModal: boolean) => (
    <>
      <div className="px-4 py-3.5 sm:p-6 border-b border-border bg-surface-container-low flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="p-2 sm:p-2.5 rounded-xl bg-brand-blue/10 text-brand-blue shrink-0">
            <Settings2 className="size-4.5 sm:size-5" />
          </div>
          <div className="min-w-0">
            {isModal ? (
              <DialogTitle className="font-bold text-slate-900 text-sm sm:text-lg leading-tight truncate">
                Account & AI Settings
              </DialogTitle>
            ) : (
              <DrawerTitle className="font-bold text-slate-900 text-sm sm:text-lg leading-tight truncate">
                Account & AI Settings
              </DrawerTitle>
            )}
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 line-clamp-1 sm:line-clamp-none">
              Configure your LinkedIn integration, AI engine, and credentials.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {user && (
            <div className={isModal ? "mr-6" : ""}>
              <div className="flex items-center gap-1.5 px-2 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-xs">
                <Cloud className="size-3 sm:size-3.5 text-emerald-600 shrink-0" />
                <span className="hidden sm:inline">Cloud Sync</span>
              </div>
            </div>
          )}

          {!isModal && (
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Close settings"
            >
              <X className="size-4.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 sm:p-6 space-y-5 sm:space-y-6 custom-scrollbar text-slate-900 select-text">
        <LinkedInAccountSection
          liToken={liToken}
          liUrn={liUrn}
          liTokenExpiresAt={liTokenExpiresAt}
          user={user}
          onSignOut={onSignOut}
          onDisconnect={handleDisconnect}
        />

        <AiProviderSection
          isOpen={isOpen}
          provider={provider}
          setProvider={setProvider}
          apiKey={apiKey}
          setApiKey={setApiKey}
          modelName={modelName}
          setModelName={setModelName}
          ollamaBaseUrl={ollamaBaseUrl}
          setOllamaBaseUrl={setOllamaBaseUrl}
          user={user}
        />
      </div>

      <div className="p-3.5 sm:p-5 border-t border-border bg-surface-container-low/50 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
        <p className="text-[11px] sm:text-xs text-slate-500 text-center sm:text-left truncate sm:whitespace-normal">
          {user
            ? "Settings synchronized to your cloud profile."
            : "Sign in to synchronize settings to your cloud profile."}
        </p>
        <Button
          onClick={handleApplySettings}
          disabled={isSaving}
          className="w-full sm:w-auto bg-brand-blue hover:bg-brand-blue-hover active:bg-brand-blue-hover text-white font-semibold px-6 py-2.5 rounded-xl transition duration-200 shadow-md cursor-pointer text-xs sm:text-sm shrink-0 flex items-center justify-center gap-2 disabled:opacity-75 disabled:cursor-not-allowed"
        >
          {isSaving ? (
            <>
              <Loader2 className="size-3.5 animate-spin text-white" />
              <span>Saving...</span>
            </>
          ) : (
            "Apply Settings"
          )}
        </Button>
      </div>
    </>
  );

  const isEffectivelyOpen = Boolean(isOpen && isAuthenticated !== false);

  if (isDesktop) {
    return (
      <Dialog open={isEffectivelyOpen} onOpenChange={(open) => !isSaving && !open && onClose()}>
        <DialogContent
          showCloseButton={!isSaving}
          className="w-full sm:max-w-2xl max-h-[85vh] sm:max-h-[85dvh] p-0 flex flex-col overflow-hidden bg-card border border-border shadow-2xl rounded-2xl text-foreground focus:outline-none"
        >
          {renderContent(true)}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer open={isEffectivelyOpen} onOpenChange={(open) => !isSaving && !open && onClose()}>
      <DrawerContent className="w-full h-[90dvh] max-h-[92dvh] mt-0 bg-card border-t border-border flex flex-col shadow-2xl text-foreground overflow-hidden rounded-t-2xl focus:outline-none">
        {renderContent(false)}
      </DrawerContent>
    </Drawer>
  );
};
