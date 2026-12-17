-- Auto-Sprayer due-run queue and explicit player confirmation.
-- This scheduler NEVER sends money. A player must open the site and confirm
-- each due run through the existing interactive Bulk Distribution flow.
create extension if not exists pg_cron;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

alter table public.money_sender_schedule_runs
  add constraint money_sender_schedule_runs_id_user_unique unique (id, user_id),
  add column if not exists bulk_batch_id uuid references public.money_sender_bulk_batches(id) on delete set null;

create table if not exists public.money_sender_schedule_run_recipients (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  schedule_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  recipient_username text not null,
  recipient_player_id text not null,
  amount numeric(30,0) not null check (amount > 0),
  sort_order integer not null check (sort_order between 1 and 100),
  status text not null default 'pending'
    check (status in ('pending','queued','processing','succeeded','failed','unknown','cancelled')),
  bulk_recipient_id uuid references public.money_sender_bulk_recipients(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (run_id, user_id) references public.money_sender_schedule_runs(id, user_id) on delete cascade,
  foreign key (schedule_id, user_id) references public.money_sender_schedules(id, user_id) on delete cascade,
  unique (run_id, recipient_player_id),
  unique (run_id, sort_order)
);

create index if not exists money_sender_schedule_run_recipients_due_idx
  on public.money_sender_schedule_run_recipients(run_id, status, sort_order);
create index if not exists money_sender_schedule_run_recipients_user_idx
  on public.money_sender_schedule_run_recipients(user_id, created_at desc);

alter table public.money_sender_schedule_run_recipients enable row level security;
revoke all on public.money_sender_schedule_run_recipients from anon, authenticated;
grant all on public.money_sender_schedule_run_recipients to service_role;

create or replace function private.money_sender_prepare_due_schedule_runs(p_limit integer default 5)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.money_sender_schedules%rowtype;
  v_run_id uuid;
  v_run_number bigint;
  v_next_local timestamp;
  v_next timestamptz;
  v_created integer := 0;
begin
  for s in
    select sc.*
    from public.money_sender_schedules sc
    where sc.enabled = true
      and sc.status = 'active'
      and sc.next_run_at is not null
      and sc.next_run_at <= now()
      and not exists (
        select 1 from public.money_sender_schedule_runs rr
        where rr.schedule_id = sc.id
          and rr.status in ('queued','running','paused','unknown')
      )
    order by sc.next_run_at
    limit greatest(1, least(coalesce(p_limit,5),20))
    for update skip locked
  loop
    select coalesce(max(run_number),0)+1 into v_run_number
    from public.money_sender_schedule_runs
    where schedule_id = s.id;

    insert into public.money_sender_schedule_runs(
      schedule_id,user_id,run_number,scheduled_for,status,planned_total
    ) values (
      s.id,s.user_id,v_run_number,s.next_run_at,'queued',s.total_per_run
    ) returning id into v_run_id;

    insert into public.money_sender_schedule_run_recipients(
      run_id,schedule_id,user_id,recipient_username,recipient_player_id,amount,sort_order
    )
    select v_run_id,s.id,sr.user_id,sr.recipient_username,sr.recipient_player_id,sr.amount,sr.sort_order
    from public.money_sender_schedule_recipients sr
    where sr.schedule_id = s.id and sr.user_id = s.user_id
    order by sr.sort_order;

    v_next := null;
    if s.frequency = 'daily' then
      v_next_local := (s.next_run_at at time zone 'Africa/Lagos')::date + 1 + s.schedule_time;
      v_next := v_next_local at time zone 'Africa/Lagos';
    elsif s.frequency = 'weekly' then
      v_next_local := (s.next_run_at at time zone 'Africa/Lagos')::date + 7 + s.schedule_time;
      v_next := v_next_local at time zone 'Africa/Lagos';
    elsif s.frequency = 'monthly' then
      v_next_local := (
        date_trunc('month', s.next_run_at at time zone 'Africa/Lagos')::date
        + interval '1 month'
      )::date + (s.day_of_month - 1) + s.schedule_time;
      v_next := v_next_local at time zone 'Africa/Lagos';
    end if;

    -- If a player confirms a run late, skip missed calendar occurrences rather
    -- than building a backlog of old payment runs.
    while v_next is not null and v_next <= now() loop
      if s.frequency = 'daily' then
        v_next_local := (v_next at time zone 'Africa/Lagos')::date + 1 + s.schedule_time;
      elsif s.frequency = 'weekly' then
        v_next_local := (v_next at time zone 'Africa/Lagos')::date + 7 + s.schedule_time;
      elsif s.frequency = 'monthly' then
        v_next_local := (
          date_trunc('month', v_next at time zone 'Africa/Lagos')::date
          + interval '1 month'
        )::date + (s.day_of_month - 1) + s.schedule_time;
      end if;
      v_next := v_next_local at time zone 'Africa/Lagos';
    end loop;

    if s.end_at is not null and v_next is not null and v_next > s.end_at then
      v_next := null;
    end if;

    update public.money_sender_schedules
    set next_run_at = v_next, updated_at = now()
    where id = s.id and user_id = s.user_id;

    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;
revoke all on function private.money_sender_prepare_due_schedule_runs(integer) from public, anon, authenticated, service_role;

-- Runs are prepared every minute. They remain queued until the owner manually
-- reviews the total and confirms the payment batch in the website.
select cron.schedule(
  'money-sender-auto-sprayer-due-runs',
  '* * * * *',
  $$ select private.money_sender_prepare_due_schedule_runs(5); $$
);
