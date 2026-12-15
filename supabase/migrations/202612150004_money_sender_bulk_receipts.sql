-- Grouped bulk disbursement receipts. A single amount_each applies to every recipient.
create table if not exists public.money_sender_bulk_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount_each numeric(30,0) not null check (amount_each > 0),
  recipient_count integer not null check (recipient_count > 0),
  total_amount numeric(30,0) not null check (total_amount > 0),
  status text not null default 'queued' check (status in ('queued','running','completed','partial','cancelled','failed','unknown')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.money_sender_bulk_recipients (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.money_sender_bulk_batches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  recipient_username text not null,
  recipient_player_id text not null,
  amount numeric(30,0) not null check (amount > 0),
  status text not null default 'queued' check (status in ('queued','running','completed','cancelled','failed','unknown')),
  confirmed_amount numeric(30,0) not null default 0,
  transfer_job_id uuid references public.money_sender_transfer_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(batch_id, recipient_player_id)
);
alter table public.money_sender_bulk_batches enable row level security;
alter table public.money_sender_bulk_recipients enable row level security;
revoke all on public.money_sender_bulk_batches from anon, authenticated;
revoke all on public.money_sender_bulk_recipients from anon, authenticated;
grant all on public.money_sender_bulk_batches to service_role;
grant all on public.money_sender_bulk_recipients to service_role;
alter table public.money_sender_transfer_jobs
  add column if not exists bulk_batch_id uuid references public.money_sender_bulk_batches(id) on delete set null,
  add column if not exists bulk_recipient_id uuid references public.money_sender_bulk_recipients(id) on delete set null;
create index if not exists money_sender_bulk_batches_user_created_idx
  on public.money_sender_bulk_batches(user_id,created_at desc);
create index if not exists money_sender_bulk_recipients_batch_idx
  on public.money_sender_bulk_recipients(batch_id,created_at);
