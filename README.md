# Praxis — Autonomous LinkedIn AI Agent & Studio

A domain-driven, stateful AI agent platform built with **Next.js 16**, **React 19**, **LangGraph**, and **Supabase** that drafts, grounds, self-critiques, refines, and publishes technical posts to LinkedIn with image and PDF support.

## Key Features

- **Unified LangGraph Pipeline**:
  - **6 Post Archetypes**: Incident Teardown (`teardown`), Contrarian Take (`contrarian`), Playbook / Framework (`framework`), Gotcha / Deep Dive (`breakdown`), Decision Matrix (`comparison`), and Hiring / Recruiting (`hiring`).
  - **5 Tones**: Conversational, Authoritative, Vulnerable, Provocative, and Reflective.
  - **Opt-In Web Search Grounding**: Controlled by the `Ground with web search` toggle and gated server-side to eligible archetypes (`contrarian`, `framework`, `comparison`) via Tavily (`TAVILY_API_KEY`).
  - **Hook Lab**: Extracts `[HOOKS]` JSON alternatives from model output and maps each into the draft version chain without fabricated defaults.
  - **Unified Conversational Refinement**: Follow-up edits enter the `StateGraph` at `refineDraft` and pass through `critiqueDraft`, `promoteBestDraft`, fail-closed `runGuardrails`, and `validatePost`.
  - **Fail-Closed Safety & Validation**: Enforces deterministic safety checks, LLM safety evaluation, and LinkedIn's 3,000-character limit.
- **Multi-Provider LLM Engine**:
  - Supports **Google Gemini** (`gemini-3.7-flash` default), **OpenAI** (`gpt-4o`), **Anthropic** (`claude-3-5-sonnet-latest`), and local **Ollama** models with single-model retry discipline (`maxRetries: 0` on provider SDKs, outer deadline-bounded retries).
- **Multi-Tenant Persistence & Security**:
  - Stateless LangGraph drafting pipeline (`validatePost -> END`) decoupled from LinkedIn publishing (`src/modules/linkedin/publishService.ts`).
  - Key-versioned AES-256-GCM encryption (`src/lib/security/crypto.ts`) with scrypt KDF and `ENCRYPTION_KEYS` rotation.
  - Idempotent LinkedIn publishing backed by in-flight locks and `public.publish_requests`.
  - Private `temp-uploads` Supabase Storage bucket with signed upload and time-limited signed read URLs.

## Architecture & Folder Structure

```text
src/
├── app/
│   ├── api/                 # Authenticated Next.js Route Handlers (/draft, /publish, /health-check, /feedback, /auth, /user, /media)
│   └── page.tsx             # Studio workspace (lazy-loads SettingsDialog via next/dynamic)
├── components/              # Client UI (AuthForm, LinkedInFeed, SettingsDialog, settings/, workspace/, assistant-ui/, layout/, ui/)
├── config/                  # Typed environment loader (env.ts) & canonical DDL reference (schema.sql)
├── hooks/                   # Decomposed React hooks (useAgent, useAgentSettings, useAgentMedia, useDraftVersions, useDraftStream)
├── lib/                     # Shared infrastructure (security/{crypto,safety,urlValidation,rateLimit,apiKeyResolver}, api/, supabase/, logger, constants, utils)
├── modules/                 # Server-side domain modules
│   ├── agent/               # Stateless LangGraph graph, state, errors, prompts, schemas, nodes, tools/webSearch, llm/{factory,health,timeout}
│   ├── auth/                # Session extraction, LinkedIn OAuth exchange & trusted origin helpers
│   ├── linkedin/            # LinkedIn UGC API client, publishService & token refresh
│   ├── media/               # Private Supabase Storage signed URL & owner-scoped deletion service
│   └── user/                # Atomic settings upsert & tenant-isolated post history
├── tests/                   # Jest unit, backend API, security, pipeline, and UI test suites
└── types/                   # Shared TypeScript interfaces & Supabase database types
supabase/
└── migrations/              # Versioned PostgreSQL migrations (0001 initial, 0002 hardening & publish idempotency, 0003 drop checkpoints)
```

## Prerequisites & Environment Setup

- **Node.js**: `>= 22.0.0` (declared in `package.json` `engines`)
- Copy `.env.example` to `.env` and populate required variables (see [docs/CONFIGURATION.md](docs/CONFIGURATION.md)).

## Database Migrations

Apply the versioned SQL migrations in order via the Supabase CLI (`supabase db push`) or Supabase SQL Editor:
1. `supabase/migrations/20261213000001_initial_schema.sql`
2. `supabase/migrations/20261213000002_hardening_and_idempotency.sql`
3. `supabase/migrations/20261213000003_drop_agent_checkpoints.sql`
4. `supabase/migrations/20261213000004_distributed_rate_limits.sql`

`src/config/schema.sql` mirrors the combined canonical DDL.

## Quick Start

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`.

## Testing & Verification

```bash
npx tsc --noEmit
npm run lint
npm test -- --ci --coverage
npm run build
npm audit --omit=dev --audit-level=high
```

## LangGraph Workflow

```mermaid
graph TD
    Start(["Start"]) --> Entry{"userFeedback & draft?"}
    Entry -->|No| Analyze["analyzeIntake"]
    Entry -->|Yes| Refine["refineDraft"]
    Analyze --> Ground["researchGrounding (gated on webSearchEnabled)"]
    Ground --> Generate["generateDraft"]
    Generate --> Critique["critiqueDraft"]
    Critique -->|refine & passes < 2| Refine
    Refine --> Critique
    Critique -->|pass or cap reached| Promote["promoteBestDraft"]
    Promote --> Guardrails["runGuardrails (fail-closed)"]
    Guardrails --> Validate["validatePost (1..3000 chars)"]
    Validate -->|valid| End(["End"])
    Validate -->|oversized & retries < 2| Refine
```

## Documentation

- [API Reference](docs/API.md)
- [Architecture Overview](docs/ARCHITECTURE.md)
- [Configuration Reference](docs/CONFIGURATION.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Testing Guide](docs/TESTING.md)
- [Getting Started](docs/GETTING-STARTED.md)
- [Development Guide](docs/DEVELOPMENT.md)
