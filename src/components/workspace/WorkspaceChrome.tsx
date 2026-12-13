"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle2, ExternalLink, Plus, Sparkles, Loader2 } from "lucide-react";

export const SHOWCASE_TOPIC = "Why we migrated from synchronous REST to event-driven Kafka in production";
export const SHOWCASE_CONTEXT =
  "Reduced p99 latency by 68% and handled a 10x traffic spike without node degradation. Key lessons on idempotent workers and dead-letter queues.";
export const SHOWCASE_DRAFT = `We were facing 1.8s p99 latency on our core order-processing service.

Every traffic spike triggered cascading timeouts across three downstream microservices.

Here is the exact architecture change that reduced p99 latency by 68%:

1. Decoupled write-heavy endpoints using Apache Kafka message streaming.
2. Implemented strict consumer idempotency using Redis SETNX deduplication keys.
3. Isolated poison messages into dedicated Dead Letter Queues (DLQ) with automated replay policies.

The result?
- 68% decrease in p99 latency
- Zero dropped events during our last 10x traffic spike
- 40% reduction in database connection pool contention

Architectural lesson: Never let synchronous REST dependencies dictate your system's availability boundaries.

What strategies has your team used to decouple high-throughput microservices?`;

export const SHOWCASE_STEPS = [
  {
    title: "Analyzing Architecture Context",
    output: "Identified high-impact technical takeaway on event-driven decoupling.",
  },
  {
    title: "Calibrating Engineering Voice",
    output: "Configured direct, senior-engineer technical authority with metrics.",
  },
  {
    title: "Drafting Post & Hook Optimization",
    output: "Generated hook and structured takeaway points for maximum readability.",
  },
];

export const PublishSuccessBanner: React.FC<{
  postUrl: string;
  onNewPost: () => void;
}> = ({ postUrl, onNewPost }) => (
  <div className="bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 p-4 rounded-2xl shadow-level-1 animate-fade-in-up flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
    <div className="flex items-center gap-3">
      <div className="size-9 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
        <CheckCircle2 className="size-5" />
      </div>
      <div>
        <p className="font-bold text-sm text-emerald-900 dark:text-emerald-100">
          Post successfully published to LinkedIn!
        </p>
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          Your post is now live and public on your feed.
        </p>
      </div>
    </div>

    <div className="flex items-center gap-2 self-end sm:self-center">
      <a
        href={postUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition"
      >
        <span>View Post</span>
        <ExternalLink className="size-3.5" />
      </a>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onNewPost}
        className="h-8 px-3 text-xs font-semibold gap-1.5 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/50 dark:hover:bg-emerald-900/40 cursor-pointer"
      >
        <Plus className="size-3.5" />
        <span>New Post</span>
      </Button>
    </div>
  </div>
);

export const GuestAuthOverlay: React.FC<{
  isRedirectingToLogin: boolean;
  onSignIn: () => void;
}> = ({ isRedirectingToLogin, onSignIn }) => (
  <div className="fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2.5px] flex items-center justify-center p-3.5 sm:p-4 animate-fade-in">
    <div className="bg-white/95 dark:bg-slate-900/95 border border-white/20 dark:border-slate-800 shadow-2xl rounded-2xl sm:rounded-3xl p-5 sm:p-8 max-w-lg w-full text-center space-y-4 sm:space-y-5 animate-fade-in-up max-h-[90dvh] overflow-y-auto">
      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 text-xs font-semibold">
        <Sparkles className="size-3.5" />
        <span>Live Agentic Workspace Preview</span>
      </div>
      <div className="space-y-2">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Connect with LinkedIn to Start Creating
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Praxis AI ghostwrites authentic technical posts in your engineering voice and publishes directly to your network.
        </p>
      </div>

      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 text-left space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="size-4 text-emerald-500 shrink-0" />
          <span>Calibrates tone & style from your authentic LinkedIn profile</span>
        </div>
        <div className="flex items-center gap-2">
          <CheckCircle2 className="size-4 text-emerald-500 shrink-0" />
          <span>Autonomous multi-agent drafting, critique & guardrail loops</span>
        </div>
        <div className="flex items-center gap-2">
          <CheckCircle2 className="size-4 text-emerald-500 shrink-0" />
          <span>1-click direct publishing to your public LinkedIn feed</span>
        </div>
      </div>

      <Button
        type="button"
        size="lg"
        disabled={isRedirectingToLogin}
        onClick={onSignIn}
        className="w-full h-11 bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold rounded-xl text-sm gap-2 shadow-md cursor-pointer transition flex items-center justify-center"
      >
        {isRedirectingToLogin ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            <span>Connecting to LinkedIn...</span>
          </>
        ) : (
          <>
            <svg className="size-4 fill-current" viewBox="0 0 24 24">
              <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
            </svg>
            <span>Sign in with LinkedIn to Unlock</span>
          </>
        )}
      </Button>

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Direct OAuth 2.0 connection. Your credentials are fully protected and never shared.
      </p>
    </div>
  </div>
);
