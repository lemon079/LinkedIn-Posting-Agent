# Architecture Overview

## System Overview

Praxis is a LinkedIn content studio built on **Next.js 16 (App Router)**, **React 19**, **LangGraph (`@langchain/langgraph`)**, and **Supabase (PostgreSQL & Storage)**. Draft generation runs as a stateless LangGraph pipeline ending at `validatePost -> END`, while LinkedIn publishing runs through a dedicated idempotent server service (`src/modules/linkedin/publishService.ts`) backed by the `publish_requests` ledger.

## Component Architecture

```mermaid
graph TD
    UI["Studio Workspace (src/app/page.tsx)"] --> Hooks["Hooks (useAgent, useDraftVersions, useDraftStream, useAgentSettings, useAgentMedia)"]
    Hooks --> DraftAPI["POST /api/draft (SSE + AbortController)"]
    Hooks --> PublishAPI["POST /api/publish (Idempotent Publish)"]
    Hooks --> MediaAPI["GET /api/media/upload/sign"]
    Hooks --> SettingsAPI["GET/POST /api/user/settings"]

    DraftAPI --> Entry{"userFeedback & draft?"}
    Entry -->|No| Intake["analyzeIntake"]
    Entry -->|Yes| Refine["refineDraft"]
    Intake --> Ground["researchGrounding (webSearchEnabled)"]
    Ground --> Draft["generateDraft (+ [HOOKS] parser)"]
    Draft --> Critique["critiqueDraft"]
    Critique -->|refine & passes < 2| Refine
    Refine --> Critique
    Critique -->|pass or capped| Promote["promoteBestDraft"]
    Promote --> Guard["runGuardrails (fail-closed)"]
    Guard --> Validate["validatePost (1..3000 chars)"]
    Validate --> End(["END (root on_chain_end output)"])

    PublishAPI --> Ledger["publish_requests (Idempotency Ledger)"]
    PublishAPI --> PublishSvc["publishDraft (src/modules/linkedin/publishService.ts)"]
    PublishSvc --> LinkedIn["LinkedIn UGC API"]
    PublishSvc --> Storage["deleteStorageFile (temp-uploads)"]
    PublishSvc --> History["user_post_history"]
    SettingsAPI <--> Crypto["AES-256-GCM Keyring (src/lib/security/crypto.ts)"]
```

## Key Abstractions

| Abstraction | Location | Responsibility |
|---|---|---|
| `AgentState` | `src/modules/agent/core/state.ts` | Stateless LangGraph state annotation for draft generation and refinement (no credentials or publish-only fields). |
| `publishDraft` | `src/modules/linkedin/publishService.ts` | Dedicated LinkedIn publishing service handling UGC API submission, owner-scoped temp media cleanup, and post history recording. |
| `createBaseLLM` / `withStructuredOutput` | `src/modules/agent/llm/factory.ts` | Multi-provider LLM factory (`gemini`, `openai`, `anthropic`, `ollama`) with SDK `maxRetries: 0` and typed structured output. |
| `invokeWithRetryAndTimeout` | `src/modules/agent/llm/timeout.ts` | Outer retry and deadline controller honoring `AbortSignal` and `DRAFT_PIPELINE_DEADLINE_MS` without retrying quota exhaustion. |
| `researchGrounding` & `webSearchTool` | `src/modules/agent/nodes/researchGrounding.ts`, `src/modules/agent/tools/webSearch.ts` | Tavily web search gated on `state.webSearchEnabled` and archetype eligibility (`contrarian`, `framework`, `comparison`). |
| `encrypt` / `decrypt` / `safeDecrypt` | `src/lib/security/crypto.ts` | Key-versioned (`vN:...`) AES-256-GCM encryption with cached scrypt KDF, `ENCRYPTION_KEYS` rotation, and fail-closed decryption. |
| `validateSafeUrl` / `validateSafeUrlWithDns` | `src/lib/security/urlValidation.ts` | SSRF protection blocking private IPv4, IPv4-mapped IPv6, NAT64, ULA, link-local, CGNAT, and DNS-resolved private IPs. |
| `AgentErrorDetails` / `classifyAgentError` | `src/modules/agent/core/errors.ts` | Canonical typed error classifier shared across retry logic (`timeout.ts`), `errorHandler.ts`, and `/api/draft` SSE error events. |
| `checkLocalSafetyRules` | `src/lib/security/safety.ts` | Pure deterministic safety checks shared by `runGuardrails` and `/api/publish` without coupling `/api/publish` to `src/modules/agent/`. |
| `useAgent` | `src/hooks/useAgent.ts` | Thin orchestrator composing `useAgentSettings`, `useAgentMedia`, `useDraftVersions`, and `useDraftStream`. |

## Module Layering

- `src/components/`: Pure client UI components (`AuthForm`, `LinkedInFeed`, `SettingsDialog` + `settings/`, `workspace/`, `assistant-ui/`, `layout/`, `ui/`). `SettingsDialog` is dynamically loaded via `next/dynamic(..., { ssr: false })`.
- `src/hooks/`: Client state and transport hooks (`useAgent`, `useAgentSettings`, `useAgentMedia`, `useDraftVersions`, `useDraftStream`).
- `src/lib/`: Cross-cutting utilities shared across layers (`security/{crypto,safety,urlValidation,rateLimit,apiKeyResolver}`, `api/`, `supabase/`, `logger.ts`, `constants.ts`, `utils.ts`).
- `src/modules/`: Server-only domain modules (`agent/`, `auth/`, `linkedin/`, `media/`, `user/`). `agent/` has zero dependency on `linkedin/`, `media/`, or Postgres checkpoints, `/api/publish` has zero dependency on `agent/`, and there are no circular imports between `auth` and `user`.
