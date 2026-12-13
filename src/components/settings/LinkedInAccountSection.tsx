"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { AuthForm } from "@/components/AuthForm";
import type { User } from "@supabase/supabase-js";
import { CheckCircle2, Link2, LogOut, Unlink } from "lucide-react";

export interface LinkedInAccountSectionProps {
  liToken: string;
  liUrn: string;
  liTokenExpiresAt?: number;
  user: User | null;
  onSignOut?: () => void;
  onDisconnect: () => void;
}

export const LinkedInAccountSection: React.FC<LinkedInAccountSectionProps> = ({
  liToken,
  liUrn,
  liTokenExpiresAt,
  user,
  onSignOut,
  onDisconnect,
}) => {
  const [currentTime] = useState(() => Date.now());
  const daysUntilRenewal = liTokenExpiresAt
    ? Math.max(0, Math.round((liTokenExpiresAt - currentTime) / (1000 * 60 * 60 * 24)))
    : 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 pb-1.5 border-b border-border">
        <Link2 className="size-4 text-brand-blue" />
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          LinkedIn & Account Connection
        </h3>
      </div>

      {liToken && liUrn ? (
        <div className="bg-emerald-50/80 border border-emerald-200 text-emerald-900 p-3 sm:p-4 rounded-xl space-y-3 animate-fade-in-up">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="p-2 rounded-lg bg-emerald-100/80 text-emerald-700 shrink-0">
                <CheckCircle2 className="size-4 sm:size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="font-bold text-xs sm:text-sm text-emerald-950">LinkedIn Connected</p>
                  {user && (
                    <span className="text-[10px] sm:text-[11px] font-semibold bg-emerald-200/60 text-emerald-800 px-2 py-0.5 rounded-full">
                      Cloud Synced
                    </span>
                  )}
                </div>
                <p
                  className="text-xs text-emerald-700 font-mono mt-0.5 truncate max-w-full"
                  title={user?.email ? `${user.email} (${liUrn})` : liUrn}
                >
                  {user?.email ? `${user.email} (${liUrn})` : liUrn}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 self-end sm:self-auto">
              {user && onSignOut && (
                <Button
                  type="button"
                  onClick={onSignOut}
                  className="bg-white hover:bg-slate-50 border border-border text-slate-700 hover:text-rose-600 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs transition duration-150 cursor-pointer"
                >
                  <LogOut className="size-3.5" />
                  <span>Sign Out</span>
                </Button>
              )}
              <Button
                type="button"
                onClick={onDisconnect}
                className="bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 hover:text-rose-800 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs transition duration-150 cursor-pointer"
              >
                <Unlink className="size-3.5" />
                <span>Disconnect</span>
              </Button>
            </div>
          </div>

          <div className="pt-2 border-t border-emerald-200/60 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] sm:text-xs text-emerald-700 wrap-break-word">
            <span>
              {liTokenExpiresAt
                ? `Auto-refresh configured (${daysUntilRenewal} days until scheduled renewal)`
                : "Active session ready for one-click publishing"}
            </span>
            {user && (
              <span className="text-[10px] sm:text-[11px] text-emerald-800/80">AES-256 Cloud Backup Active</span>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-surface-container-low border border-border p-3.5 sm:p-4 rounded-xl space-y-3 animate-fade-in-up">
          <div className="text-center sm:text-left">
            <p className="font-bold text-sm text-slate-800">Connect with LinkedIn</p>
            <p className="text-xs text-slate-500 mt-0.5">
              Sign in to enable 1-click publishing to your feed and automatic profile sync.
            </p>
          </div>
          <AuthForm onSuccess={() => {}} />
        </div>
      )}
    </div>
  );
};
