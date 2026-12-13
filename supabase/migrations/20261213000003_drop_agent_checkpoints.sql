-- ==============================================================================
-- Migration: 20261213000003_drop_agent_checkpoints.sql
-- Removes LangGraph checkpoint tables after migrating to stateless draft
-- generation and dedicated LinkedIn publish service (Shape A architecture).
-- Note: publish_requests remains active for cross-instance publish idempotency.
-- ==============================================================================

drop function if exists public.cleanup_stale_checkpoints(integer);
drop table if exists public.agent_checkpoint_writes;
drop table if exists public.agent_checkpoints;
