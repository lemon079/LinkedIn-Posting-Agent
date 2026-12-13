# Configuration Reference

Praxis loads and validates environment variables in `src/config/env.ts` (mirrored in `.env.example`).

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `GOOGLE_API_KEY` | Optional* | `""` | Google Gemini API key (`defaultProvider: "gemini"`, `defaultModel: "gemini-3.7-flash"`). |
| `OPENAI_API_KEY` | Optional* | `""` | OpenAI API key for `gpt-4o` and compatible models. |
| `ANTHROPIC_API_KEY` | Optional* | `""` | Anthropic API key for `claude-3-5-sonnet-latest` and compatible models. |
| `TAVILY_API_KEY` | Optional | `""` | Tavily Search API key used when `Ground with web search` is enabled. |
| `SUPABASE_URL` | Required | `""` | Supabase project URL (`https://<ref>.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Required | `""` | Supabase service role key for server-side publish ledger, OAuth user lookup, and storage operations. |
| `NEXT_PUBLIC_SUPABASE_URL` | Required | `""` | Public Supabase project URL for browser clients. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Required | `""` | Public Supabase anon/publishable key used to create user-scoped RLS clients. |
| `ENCRYPTION_KEY` | Required in prod** | `""` | 32-byte hex secret used for AES-256-GCM encryption of stored user credentials. |
| `ENCRYPTION_KEYS` | Optional** | `""` | Comma-separated key ring (`v2:newsecret,v1:oldsecret`) supporting zero-downtime key rotation. |
| `NEXT_PUBLIC_SITE_URL` | Recommended in prod | `""` | Canonical public app origin (e.g. `https://praxis.example.com`) trusted by OAuth redirects. |
| `UPSTASH_REDIS_REST_URL` | Optional | `""` | Optional free-tier Upstash Redis REST URL for distributed rate limiting (overrides Supabase RPC). |
| `UPSTASH_REDIS_REST_TOKEN` | Optional | `""` | Optional Upstash Redis REST bearer token paired with `UPSTASH_REDIS_REST_URL`. |
| `LINKEDIN_CLIENT_ID` | Optional | `""` | LinkedIn OAuth 2.0 application client ID. |
| `LINKEDIN_CLIENT_SECRET` | Optional | `""` | LinkedIn OAuth 2.0 application client secret. |
| `LINKEDIN_REDIRECT_URI` | Optional | `http://localhost:3000/api/auth/linkedin/callback` | Registered LinkedIn OAuth callback URI. |
| `LANGSMITH_TRACING` | Optional | `"false"` | Enables LangSmith tracing (`"true"` / `"false"`). Disabled automatically in `jest.setup.js`. |
| `LANGSMITH_ENDPOINT` | Optional | `""` | LangSmith ingest endpoint. |
| `LANGSMITH_API_KEY` | Optional | `""` | LangSmith API key. |
| `LANGSMITH_PROJECT` | Optional | `"Praxis"` | LangSmith project name. |
| `LOG_LEVEL` | Optional | `"info"` | Logger threshold (`debug`, `info`, `warn`, `error`). |
| `LOG_FORMAT` | Optional | `"pretty"` (dev) / `"json"` (prod) | Structured JSON in production; colorized output in development. |

\* At least one LLM provider key (server env or user-supplied BYOK) or local Ollama is required to generate drafts.
\** In production runtime (`NODE_ENV=production`, skipped during `next build`), at least one of `ENCRYPTION_KEY` or `ENCRYPTION_KEYS` is strictly required.

## Key Rotation (`ENCRYPTION_KEYS`)

1. Generate a new 32-byte key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Prepend it to `ENCRYPTION_KEYS="v2:<new_key>,v1:<old_key>"`.
3. New writes encrypt with `v2:` using cached `scryptSync`; existing `v1:` and legacy unprefixed SHA-256 ciphertexts continue to decrypt seamlessly.

## Database Schema & Migrations

Versioned SQL migrations live in `supabase/migrations/`:
- `20261213000001_initial_schema.sql`: `user_settings`, `user_post_history`, and initial tables with RLS.
- `20261213000002_hardening_and_idempotency.sql`: adds `publish_requests` idempotency ledger and private `temp-uploads` storage bucket (20 MB limit, MIME allowlist, owner-scoped RLS).
- `20261213000003_drop_agent_checkpoints.sql`: drops unused LangGraph checkpoint tables after moving to the stateless draft pipeline (Shape A).
