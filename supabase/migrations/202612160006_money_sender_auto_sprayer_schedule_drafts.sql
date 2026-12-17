-- Auto-Sprayer schedule drafts and durable run ledger.
-- This migration stores reviewed schedules only. No scheduler is enabled here.
create table if not exists public.money_sender_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  unique (id, user_id),
  frequency text not null check (frequency in ('once','daily','weekly','monthly')),
  timezone text not null default 'Africa/Lagos' check (timezone = 'Africa/Lagos'),
  schedule_time time not null,
  day_of_week smallint check (day_of_week between 0 and 6),
  day_of_month smallint check (day_of_month between 1 and 28),
  start_at timestamptz not null,
  end_at timestamptz,
  next_run_at timestamptz,
  amount_each numeric(30,0) not null check (amount_each > 0),
  total_per_run numeric(30,0) not null check (total_per_run > 0),
  recipient_count integer not null check (recipient_count between 1 and 100),
  status text not null default 'draft' check (status in ('draft','active','paused','needs_attention','completed','cancelled')),
  enabled boolean not null default false,
  execution_mode text not null default 'manual_hold' check (execution_mode = 'manual_hold'),
  last_run_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at is null or end_at >= start_at),
  check ((frequency = 'weekly' and day_of_week is not null and day_of_month is null)
      or (frequency = 'monthly' and day_of_month is not null and day_of_week is null)
      or (frequency in ('once','daily') and day_of_week is null and day_of_month is null))
);

create table if not exists public.money_sender_schedule_recipients (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  foreign key (schedule_id, user_id) references public.money_sender_schedules(id, user_id) on delete cascade,
  recipient_username text not null,
  recipient_player_id text not null,
  amount numeric(30,0) not null check (amount > 0),
  sort_order integer not null check (sort_order between 1 and 100),
  created_at timestamptz not null default now(),
  unique (schedule_id, recipient_player_id),
  unique (schedule_id, sort_order)
);

create table if not exists public.money_sender_schedule_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  foreign key (schedule_id, user_id) references public.money_sender_schedules(id, user_id) on delete cascade,
  run_number bigint not null check (run_number > 0),
  scheduled_for timestamptz not null,
  idempotency_key uuid not null default gen_random_uuid(),
  status text not null default 'queued' check (status in ('queued','running','paused','completed','partial','failed','unknown','cancelled')),
  planned_total numeric(30,0) not null check (planned_total > 0),
  confirmed_total numeric(30,0) not null default 0 check (confirmed_total >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (schedule_id, run_number),
  unique (idempotency_key)
);

create index if not exists money_sender_schedules_user_status_idx
  on public.money_sender_schedules(user_id, status, created_at desc);
create index if not exists money_sender_schedules_due_idx
  on public.money_sender_schedules(enabled, status, next_run_at)
  where enabled = true and status = 'active';
create index if not exists money_sender_schedule_recipients_schedule_idx
  on public.money_sender_schedule_recipients(schedule_id, sort_order);
create index if not exists money_sender_schedule_runs_user_idx
  on public.money_sender_schedule_runs(user_id, created_at desc);
create index if not exists money_sender_schedule_runs_schedule_idx
  on public.money_sender_schedule_runs(schedule_id, run_number desc);

alter table public.money_sender_schedules enable row level security;
alter table public.money_sender_schedule_recipients enable row level security;
alter table public.money_sender_schedule_runs enable row level security;

revoke all on public.money_sender_schedules from anon, authenticated;
revoke all on public.money_sender_schedule_recipients from anon, authenticated;
revoke all on public.money_sender_schedule_runs from anon, authenticated;
grant all on public.money_sender_schedules to service_role;
grant all on public.money_sender_schedule_recipients to service_role;
grant all on public.money_sender_schedule_runs to service_role;
