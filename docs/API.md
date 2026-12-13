# API Reference

Praxis exposes authenticated Next.js App Router Route Handlers and Server-Sent Events (SSE) streams under `src/app/api/`.

## Authentication

1. **Session Cookie & Bearer JWT**:
   Protected endpoints call `getRequestAuth(request)`, which reads the `HttpOnly` `praxis_session` cookie (preferred) or `Authorization: Bearer <token>` header and verifies it via Supabase Auth.
2. **LinkedIn OAuth 2.0 (3-Legged)**:
   - `GET /api/auth/linkedin` resolves a trusted origin from `NEXT_PUBLIC_SITE_URL` / `LINKEDIN_REDIRECT_URI`, stores a 24-byte random CSRF nonce in an `HttpOnly`, `SameSite=Lax` cookie (`li_oauth_state`), and redirects to LinkedIn.
   - `GET /api/auth/linkedin/callback` verifies the CSRF nonce with `crypto.timingSafeEqual`, exchanges the code for tokens, checks `email_verified !== false` and existing `linkedin_urn` ownership, encrypts credentials at rest via AES-256-GCM (`src/lib/security/crypto.ts`), exchanges the Supabase OTP server-side, and sets the `HttpOnly` `praxis_session` cookie. URL-fragment `actionLink` fallbacks are disabled.
3. **Session Introspection**:
   - `GET /api/auth/session` returns `{ authenticated, user, linkedInConnected, settings }` and never returns raw JWT tokens in JSON.
   - `DELETE /api/auth/session` clears the `praxis_session` cookie.

## Endpoints Overview

| Method | Path | Description | Auth Required |
|---|---|---|---|
| `POST` | `/api/draft` | Streams LangGraph draft generation and conversational refinement via SSE. | Yes (`401` if unauthenticated) |
| `POST` | `/api/publish` | Validates guardrails/ownership/idempotency and publishes to LinkedIn UGC API. | Yes (`401` if unauthenticated) |
| `GET` | `/api/health-check` | Readiness probe returning `{ ok, status, checks: { supabase }, latencyMs, timestamp }`. | No |
| `POST` | `/api/health-check` | Tests provider credentials and discovers available models for Gemini, OpenAI, Anthropic, or Ollama. | Yes (`401` if unauthenticated) |
| `POST` | `/api/feedback` | Records user thumbs-up/down ratings to LangSmith runs. | Yes (`401` if unauthenticated) |
| `GET` | `/api/auth/linkedin` | Initiates LinkedIn OAuth 2.0 flow with CSRF state cookie. | No |
| `GET` | `/api/auth/linkedin/callback` | Completes OAuth exchange and sets `HttpOnly` `praxis_session` cookie. | No (CSRF state required) |
| `GET` / `DELETE` | `/api/auth/session` | Checks or clears the current `HttpOnly` session cookie. | Optional |
| `GET` | `/api/media/upload/sign` | Issues private Supabase Storage signed upload and time-limited signed read URLs. | Yes (`401` if unauthenticated) |
| `GET` / `POST` | `/api/user/settings` | Reads masked user settings or atomically upserts encrypted settings. | Yes (`401` if unauthenticated) |
| `DELETE` | `/api/user/settings/linkedin` | Clears stored LinkedIn OAuth tokens and URN for the signed-in user. | Yes (`401` if unauthenticated) |

## Request & Response Contracts

### `POST /api/draft` (SSE Streaming)

Request body (`DraftRequest`):
```json
{
  "topic": "Migrating from synchronous REST to Kafka in production",
  "context": "Reduced p99 latency and eliminated downstream cascading timeouts.",
  "domain": "engineering",
  "archetype": "teardown",
  "tone": "conversational",
  "webSearchEnabled": false,
  "threadId": "optional-thread-uuid",
  "currentDraft": "optional-existing-draft-for-refinement",
  "followUpMessage": "optional-refinement-instruction"
}
```

- Supported domains: `engineering`, `hr`, `sales`, `marketing`, `general` (or omit for auto-detection).
- Supported archetypes: `auto`, `teardown`, `contrarian`, `framework`, `breakdown`, `comparison`, `hiring`.
- Supported tones: `conversational`, `authoritative`, `vulnerable`, `provocative`, `reflective`.
- Input limits: `topic` <= 500 chars, `context` <= 10,000 chars, `currentDraft` <= 5,000 chars, `followUpMessage` <= 2,000 chars.
- Streams `text/event-stream` JSON events: `thread`, `node_start`, `token`, `thinking`, `tool_call`, `node_end`, `change_note`, `chat_message`, `final` (includes `draft`, `threadId`, `runId`, `critique`, `alternativeHooks`, `webSearchResults`, `webSearchQueries`, `webSearchSkippedReason`), and `error`.

### `POST /api/publish`

Request body (`PublishRequest`):
```json
{
  "threadId": "123e4567-e89b-12d3-a456-426614174000",
  "draft": "Approved post text (1 to 3,000 characters).",
  "idempotencyKey": "optional-idempotency-key",
  "topic": "optional-topic-for-post-history",
  "domain": "engineering",
  "critiqueScore": 8,
  "files": [
    {
      "name": "diagram.png",
      "type": "image/png",
      "storagePath": "temp/<user_id>/<uuid>-diagram.png",
      "readUrl": "https://<project>.supabase.co/storage/v1/object/sign/temp-uploads/..."
    }
  ]
}
```

- Enforces local safety rules, 3,000-character limit, tenant ownership on `storagePath` (`403` on mismatch), and forbids mixing images and PDFs (`400`).
- Enforces idempotency via in-flight locks and `public.publish_requests`, returning `{ "postUrl": "...", "alreadyPublished": true }` on replays and `409` while another request for the same key is in progress.
- Executes `publishDraft` (`src/modules/linkedin/publishService.ts`) directly with no LangGraph checkpoint resume dependency.

### `POST /api/feedback`

```json
{
  "runId": "langsmith-run-uuid",
  "score": 1,
  "value": "positive",
  "comment": "Optional note up to 1,000 chars"
}
```

## Rate Limits

Distributed rate limits enforced in `src/lib/security/rateLimit.ts` (`checkRateLimitAsync`: optional free-tier Upstash Redis REST pipeline when configured, default atomic Supabase Postgres `public.check_rate_limit` RPC, automatic fallback to bounded O(1) in-memory LRU store):

| Route | Window | Limit | Key |
|---|---|---|---|
| `POST /api/draft` | 60s | 20 / user (40 / IP) | `user.id` + IP |
| `POST /api/publish` | 60s | 10 / user (20 / IP) | `user.id` + IP |
| `POST /api/health-check` | 60s | 30 / user (60 / IP) | `user.id` + IP |
| `POST /api/feedback` | 60s | 30 / user (60 / IP) | `user.id` + IP |
| `GET /api/media/upload/sign` | 60s | 30 / user (60 / IP) | `user.id` + IP |
| `GET / POST /api/user/settings` | 60s | 60 GET / 30 POST | `user.id` |
| `DELETE /api/user/settings/linkedin` | 60s | 15 / user | `user.id` |
