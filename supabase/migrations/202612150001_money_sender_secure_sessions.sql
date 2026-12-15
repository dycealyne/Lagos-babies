-- Secure server-side LagosLife Money Sender sessions and audit trail.
create table if not exists public.money_sender_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_cookie text,
  encrypted_challenge text,
  challenge_method text,
  challenge_to text,
  updated_at timestamptz not null default now(),
  expires_at timestamptz
);

create table if not exists public.money_sender_transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  recipient_username text not null,
  recipient_player_id text not null,
  amount numeric(30,0) not null check (amount > 0),
  status text not null check (status in ('pending','processing','succeeded','failed','unknown')),
  idempotency_key text not null unique,
  provider_response jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.money_sender_sessions enable row level security;
alter table public.money_sender_transfers enable row level security;

-- No direct client access. Only the Edge Function service-role client may access these tables.
revoke all on public.money_sender_sessions from anon, authenticated;
revoke all on public.money_sender_transfers from anon, authenticated;
grant all on public.money_sender_sessions to service_role;
grant all on public.money_sender_transfers to service_role;

create index if not exists money_sender_transfers_user_created_idx
  on public.money_sender_transfers(user_id, created_at desc);


-- Serialize real-money sends per connected LagosLife account. A lock is deliberately
-- not time-expired: an interrupted request must be reconciled before another send.
alter table public.money_sender_sessions
  add column if not exists send_lock_token uuid;

create or replace function public.acquire_money_sender_send_lock(p_user_id uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.money_sender_sessions
     set send_lock_token = p_token, updated_at = now()
   where user_id = p_user_id
     and send_lock_token is null;
  return found;
end;
$$;

create or replace function public.release_money_sender_send_lock(p_user_id uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.money_sender_sessions
     set send_lock_token = null, updated_at = now()
   where user_id = p_user_id
     and send_lock_token = p_token;
  return found;
end;
$$;

revoke all on function public.acquire_money_sender_send_lock(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_money_sender_send_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.acquire_money_sender_send_lock(uuid, uuid) to service_role;
grant execute on function public.release_money_sender_send_lock(uuid, uuid) to service_role;
