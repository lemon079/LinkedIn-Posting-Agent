-- ==============================================================================
-- Praxis Database Schema (Canonical Reference)
-- Apply versioned migrations under supabase/migrations/ in production.
-- ==============================================================================

-- 1. Table: user_settings
create table if not exists public.user_settings (
  user_id uuid references auth.users(id) on delete cascade primary key,
  llm_provider text default 'gemini',
  encrypted_api_key text,
  llm_model text,
  ollama_base_url text default 'http://localhost:11434',
  encrypted_tavily_key text,
  encrypted_linkedin_token text,
  encrypted_linkedin_refresh_token text,
  linkedin_token_expires_at bigint,
  linkedin_urn text,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.user_settings enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'user_settings' and policyname = 'Users can modify their own settings'
  ) then
    create policy "Users can modify their own settings"
      on public.user_settings
      for all
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end $$;

-- 2. Table: user_post_history
create table if not exists public.user_post_history (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  hook text not null,
  topic text,
  domain text,
  critique_score numeric,
  published_at timestamp with time zone,
  linkedin_post_urn text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.user_post_history enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'user_post_history' and policyname = 'Users can modify their own post history'
  ) then
    create policy "Users can modify their own post history"
      on public.user_post_history
      for all
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end $$;

create index if not exists idx_user_post_history_user_domain_created
  on public.user_post_history (user_id, domain, created_at desc);

-- 3. Table: publish_requests (Idempotency Ledger)
create table if not exists public.publish_requests (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  thread_id text not null,
  idempotency_key text not null,
  status text not null check (status in ('in_progress', 'published', 'failed')),
  post_url text,
  error_message text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique (user_id, thread_id),
  unique (user_id, idempotency_key)
);

alter table public.publish_requests enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'publish_requests' and policyname = 'Users can manage their own publish requests'
  ) then
    create policy "Users can manage their own publish requests"
      on public.publish_requests
      for all
      using (auth.uid() = user_id)
      with check (auth.uid() = user_id);
  end if;
end $$;

create index if not exists idx_publish_requests_user_status
  on public.publish_requests (user_id, status, created_at desc);

-- 4. Table: rate_limits (Distributed Fixed-Window Rate Limiter via Atomic RPC)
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

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

-- 5. Storage: Private temp-uploads Bucket with MIME and Size Restrictions
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'temp-uploads',
  'temp-uploads',
  false,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'Users can manage own temp-uploads'
  ) then
    create policy "Users can manage own temp-uploads"
      on storage.objects
      for all
      using (
        bucket_id = 'temp-uploads'
        and (storage.foldername(name))[1] = 'temp'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
      with check (
        bucket_id = 'temp-uploads'
        and (storage.foldername(name))[1] = 'temp'
        and (storage.foldername(name))[2] = auth.uid()::text
      );
  end if;
end $$;
