# Deployment Guide

## Runtime Requirements

- **Node.js**: `>= 22.0.0` (enforced via `package.json` `engines`).
- **Next.js**: `16.5.x` App Router with `serverExternalPackages` configured for LangChain provider SDKs and CSP security headers in `next.config.ts`.
- **Serverless Function Timeout**: Both `/api/draft` and `/api/publish` export `maxDuration = 60`.

## Deployment Checklist

1. **Apply Database Migrations**:
   Run all migrations in `supabase/migrations/` in chronological order against your target Supabase project (`20261213000001_initial_schema.sql`, `20261213000002_hardening_and_idempotency.sql`, `20261213000003_drop_agent_checkpoints.sql`, and `20261213000004_distributed_rate_limits.sql`).
2. **Provision Environment Variables**:
   Configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `ENCRYPTION_KEY` (or `ENCRYPTION_KEYS`), `NEXT_PUBLIC_SITE_URL`, `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI`, and LLM provider keys (`GOOGLE_API_KEY`, optional `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `TAVILY_API_KEY`).
3. **Verify Readiness**:
   Check `GET /api/health-check` after deployment. It returns HTTP `200` with `{ ok: true, status: "healthy", checks: { supabase: "ok" }, latencyMs }` when healthy or HTTP `503` if Supabase is degraded.

## CI/CD Pipeline

`.github/workflows/ci.yml` runs with minimal `permissions: { contents: read }` and deterministic `npm ci` on Node.js 22:
1. `lint-and-typecheck`: `npm run lint` and `npx tsc --noEmit`.
2. `unit-tests`: `npm run tests -- --ci --coverage` (dummy `ENCRYPTION_KEY` scoped strictly to this job).
3. `security-audit`: `npm audit --omit=dev --audit-level=high`.
4. `build`: `npm run build` (runs after lint, tests, and audit pass).

## Rollback & Maintenance

- **Application Rollback**: Use Vercel Instant Rollback or `git revert HEAD` to restore the previous production artifact.
- **Observability**: Production logs emit structured JSON with automatic secret redaction (`src/lib/utils.ts`). When `LANGSMITH_TRACING=true`, `/api/draft` tags traces with `domain`, `provider`, and `model`.
