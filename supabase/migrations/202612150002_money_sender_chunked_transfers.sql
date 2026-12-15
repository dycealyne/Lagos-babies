-- Durable, resumable Money Sender transfer jobs.
-- Each provider request remains capped at NGN 100B and has its own idempotency key.
create table if not exists public.money_sender_transfer_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recipient_username text not null,
  recipient_player_id text not null,
  total_amount numeric(30,0) not null check (total_amount > 0),
  chunk_count integer not null check (chunk_count > 0),
  confirmed_amount numeric(30,0) not null default 0 check (confirmed_amount >= 0),
  status text not null default 'running' check (status in ('running','completed','cancelled','failed','unknown')),
  cancel_requested boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.money_sender_transfer_chunks (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.money_sender_transfer_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  chunk_index integer not null check (chunk_index > 0),
  amount numeric(30,0) not null check (amount > 0 and amount <= 100000000000),
  status text not null default 'pending' check (status in ('pending','processing','succeeded','failed','unknown','cancelled')),
  idempotency_key text not null unique,
  provider_response jsonb,
  attempted_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(job_id, chunk_index)
);

alter table public.money_sender_transfer_jobs enable row level security;
alter table public.money_sender_transfer_chunks enable row level security;
revoke all on public.money_sender_transfer_jobs from anon, authenticated;
revoke all on public.money_sender_transfer_chunks from anon, authenticated;
grant all on public.money_sender_transfer_jobs to service_role;
grant all on public.money_sender_transfer_chunks to service_role;

create index if not exists money_sender_jobs_user_created_idx
  on public.money_sender_transfer_jobs(user_id, created_at desc);
create index if not exists money_sender_chunks_user_attempted_idx
  on public.money_sender_transfer_chunks(user_id, attempted_at desc);
create index if not exists money_sender_chunks_job_status_idx
  on public.money_sender_transfer_chunks(job_id, status, chunk_index);

-- Enforce one active or unresolved chunked job per player even under concurrent requests.
create unique index if not exists money_sender_one_active_job_per_user_idx
  on public.money_sender_transfer_jobs(user_id)
  where status in ('running','unknown');
