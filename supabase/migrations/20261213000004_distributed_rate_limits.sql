-- ==============================================================================
-- Migration: 20261213000004_distributed_rate_limits.sql
-- Adds free, zero-external-account distributed rate limiting backed by
-- Supabase Postgres using an atomic UPSERT RPC (public.check_rate_limit).
-- ==============================================================================

create table if not exists public.rate_limits (
  key text primary key,
  count integer not null default 1,
  reset_at timestamp with time zone not null
);

alter table public.rate_limits enable row level security;

create index if not exists idx_rate_limits_reset_at
  on public.rate_limits (reset_at);

create or replace function public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
returns table (
  allowed boolean,
  remaining integer,
  reset_ms integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamp with time zone := clock_timestamp();
  v_window interval := (p_window_ms || ' milliseconds')::interval;
  v_count integer;
  v_reset_at timestamp with time zone;
begin
  insert into public.rate_limits (key, count, reset_at)
  values (p_key, 1, v_now + v_window)
  on conflict (key) do update
  set
    count = case
      when public.rate_limits.reset_at <= v_now then 1
      else public.rate_limits.count + 1
    end,
    reset_at = case
      when public.rate_limits.reset_at <= v_now then v_now + v_window
      else public.rate_limits.reset_at
    end
  returning public.rate_limits.count, public.rate_limits.reset_at
  into v_count, v_reset_at;

  return query select
    (v_count <= p_limit) as allowed,
    greatest(0, p_limit - v_count) as remaining,
    greatest(0, ceil(extract(epoch from (v_reset_at - v_now)) * 1000)::integer) as reset_ms;
end;
$$;

create or replace function public.cleanup_expired_rate_limits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.rate_limits
  where reset_at < clock_timestamp();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

revoke all on function public.cleanup_expired_rate_limits() from public, anon, authenticated;
grant execute on function public.cleanup_expired_rate_limits() to service_role;
