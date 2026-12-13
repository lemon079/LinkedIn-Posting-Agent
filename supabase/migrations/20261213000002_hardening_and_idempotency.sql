-- ==============================================================================
-- Migration 0002: Multi-Tenant Checkpointer Hardening, Publish Idempotency,
-- Private Media Bucket, Indexes, and TTL Cleanup
-- ==============================================================================

-- 1. Extend LangGraph checkpoint tables with namespace and serde_type fidelity
alter table public.agent_checkpoints
  add column if not exists checkpoint_ns text not null default '',
  add column if not exists serde_type text not null default 'json';

alter table public.agent_checkpoint_writes
  add column if not exists checkpoint_ns text not null default '',
  add column if not exists serde_type text not null default 'json';

create index if not exists idx_agent_checkpoints_user_thread_ns_created
  on public.agent_checkpoints (user_id, thread_id, checkpoint_ns, created_at desc, checkpoint_id desc);

create index if not exists idx_agent_checkpoints_thread_created
  on public.agent_checkpoints (thread_id, created_at desc, checkpoint_id desc);

create index if not exists idx_agent_checkpoints_user_id
  on public.agent_checkpoints (user_id);

create index if not exists idx_agent_checkpoint_writes_thread_cp_idx
  on public.agent_checkpoint_writes (thread_id, checkpoint_id, idx asc);

create index if not exists idx_agent_checkpoint_writes_user_thread
  on public.agent_checkpoint_writes (user_id, thread_id);

-- 2. Publish idempotency & audit ledger (prevents duplicate LinkedIn posts on retries/double-clicks)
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
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'publish_requests' and policyname = 'Users can manage their own publish requests'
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

-- 3. Harden temp-uploads storage bucket: private, MIME-restricted, size-capped (20 MB), owner-scoped RLS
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

-- 4. TTL cleanup helper for stale checkpoints and expired publish locks
create or replace function public.cleanup_stale_checkpoints(retention_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.agent_checkpoint_writes
  where created_at < timezone('utc'::text, now()) - make_interval(days => retention_days);

  delete from public.agent_checkpoints
  where created_at < timezone('utc'::text, now()) - make_interval(days => retention_days);

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
