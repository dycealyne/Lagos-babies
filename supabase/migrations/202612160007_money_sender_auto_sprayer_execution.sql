-- Auto-Sprayer execution ledger, atomic claims, and private scheduler.
-- Payments remain disabled until a player explicitly activates a schedule.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table public.money_sender_schedule_runs
  add constraint money_sender_schedule_runs_id_user_unique unique (id, user_id);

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
    check (status in ('pending','processing','succeeded','failed','needs_attention','unknown','cancelled')),
  transfer_id uuid references public.money_sender_transfers(id) on delete set null,
  provider_response jsonb,
  started_at timestamptz,
  completed_at timestamptz,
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

-- A scheduler token is generated inside Postgres and stored only in Vault.
do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'money_sender_scheduler_token'
  ) then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'money_sender_scheduler_token',
      'Private token used only by the Auto-Sprayer pg_cron worker'
    );
  end if;
end
$$;

create or replace function public.money_sender_scheduler_authorized(p_token text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select coalesce(
    p_token is not null
    and length(p_token) >= 48
    and exists (
      select 1 from vault.decrypted_secrets
      where name = 'money_sender_scheduler_token'
        and decrypted_secret = p_token
    ),
    false
  );
$$;
revoke all on function public.money_sender_scheduler_authorized(text) from public, anon, authenticated;
grant execute on function public.money_sender_scheduler_authorized(text) to service_role;

create or replace function public.money_sender_claim_due_schedule_runs(p_limit integer default 1)
returns table(run_id uuid, schedule_id uuid, user_id uuid, device_id uuid)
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
    for update skip locked
    limit greatest(1, least(coalesce(p_limit,1),3))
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

    if s.end_at is not null and v_next is not null and v_next > s.end_at then
      v_next := null;
    end if;

    update public.money_sender_schedules
    set next_run_at = v_next, updated_at = now()
    where id = s.id and user_id = s.user_id;

    run_id := v_run_id;
    schedule_id := s.id;
    user_id := s.user_id;
    device_id := s.device_id;
    return next;
  end loop;
end;
$$;
revoke all on function public.money_sender_claim_due_schedule_runs(integer) from public, anon, authenticated;
grant execute on function public.money_sender_claim_due_schedule_runs(integer) to service_role;

create or replace function public.money_sender_claim_next_schedule_recipient(p_run_id uuid)
returns setof public.money_sender_schedule_run_recipients
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_row public.money_sender_schedule_run_recipients%rowtype;
begin
  select r.id into v_id
  from public.money_sender_schedule_run_recipients r
  join public.money_sender_schedule_runs run on run.id = r.run_id and run.user_id = r.user_id
  join public.money_sender_schedules s on s.id = r.schedule_id and s.user_id = r.user_id
  where r.run_id = p_run_id
    and r.status = 'pending'
    and run.status in ('queued','running')
    and s.enabled = true
    and s.status = 'active'
  order by r.sort_order
  for update of r skip locked
  limit 1;

  if v_id is null then
    return;
  end if;

  update public.money_sender_schedule_run_recipients
  set status = 'processing', started_at = now(), updated_at = now()
  where id = v_id
  returning * into v_row;

  update public.money_sender_schedule_runs
  set status = 'running', started_at = coalesce(started_at,now()), updated_at = now()
  where id = p_run_id and status = 'queued';

  return next v_row;
end;
$$;
revoke all on function public.money_sender_claim_next_schedule_recipient(uuid) from public, anon, authenticated;
grant execute on function public.money_sender_claim_next_schedule_recipient(uuid) to service_role;

-- The cron tick runs once per minute. One recipient is processed per tick so
-- the existing LagosLife account cooldown is never bypassed.
select cron.schedule(
  'money-sender-auto-sprayer-worker',
  '* * * * *',
  $cron$
    select net.http_post(
      url := 'https://uqljpfnodppupbbixqnf.supabase.co/functions/v1/money-sender-scheduler',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-money-sender-scheduler',
        (select decrypted_secret from vault.decrypted_secrets where name = 'money_sender_scheduler_token')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $cron$
);
