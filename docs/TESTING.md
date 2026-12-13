# Testing & Quality Assurance

Praxis uses **Jest 30** with **ts-jest** split into two isolated projects in `jest.config.js`:

- **`backend-node`** (`testEnvironment: "node"`): matches `src/tests/**/*.test.ts` (excluding `streamError.test.ts`). Covers stateless LangGraph nodes, `publishDraft` service, `publish_requests` idempotency, API routes, OAuth/SSRF/crypto security, redaction, rate limiting, and pipeline budgets.
- **`frontend-ui`** (`testEnvironment: "jsdom"`): matches `src/tests/**/*.test.tsx` and `src/tests/streamError.test.ts`. Covers React 19 UI flows, `SettingsDialog`, `LinkedInFeed` mosaic indexing, `AssistantComposer`, `AssistantThread`, SSE stream error/EOF handling, and `WebSearch` rendering.

`jest.setup.js` injects a deterministic test `ENCRYPTION_KEY`, disables LangSmith tracing (`LANGSMITH_TRACING="false"`, `LANGCHAIN_TRACING_V2="false"`), and polyfills Web Stream/Encoding APIs for jsdom.

## Commands

```bash
# Type checking
npx tsc --noEmit

# Linting
npm run lint

# Full test suite (backend-node + frontend-ui)
npm test

# Full test suite with coverage report
npm test -- --ci --coverage

# Single project
npx jest --selectProjects backend-node
npx jest --selectProjects frontend-ui

# Production dependency vulnerability audit
npm audit --omit=dev --audit-level=high
```

## Offline Evaluation Runner

Run the dataset evaluation harness (`eval-dataset.json`) locally with `npm run eval:run`. The stateless graph never touches Supabase checkpoint tables during eval runs; the runner writes `checkpoint.json` atomically, retries previously errored cases on resume, and exits non-zero if any case fails.
