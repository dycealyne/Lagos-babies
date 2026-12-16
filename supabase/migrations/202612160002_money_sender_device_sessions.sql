-- Device-scoped Money Sender sessions and email authorization.
-- Existing account-wide provider sessions are intentionally NOT copied: every device
-- must authenticate with LagosLife again. The legacy table remains available for audit.
create table if not exists public.money_sender_device_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  encrypted_cookie text,
  encrypted_challenge text,
  challenge_method text,
  challenge_to text,
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (user_id, device_id)
);

create table if not exists public.money_sender_device_email_verifications (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  verified_at timestamptz,
  pending_code_hash text,
  pending_expires_at timestamptz,
  attempts integer not null default 0,
  last_sent_at timestamptz,
  primary key (user_id, device_id)
);

-- A separate account-level lock prevents two devices from sending concurrently.
create table if not exists public.money_sender_account_locks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lock_token uuid,
  lock_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.money_sender_device_sessions enable row level security;
alter table public.money_sender_device_email_verifications enable row level security;
alter table public.money_sender_account_locks enable row level security;

revoke all on public.money_sender_device_sessions from anon, authenticated;
revoke all on public.money_sender_device_email_verifications from anon, authenticated;
revoke all on public.money_sender_account_locks from anon, authenticated;
grant all on public.money_sender_device_sessions to service_role;
grant all on public.money_sender_device_email_verifications to service_role;
grant all on public.money_sender_account_locks to service_role;

create or replace function public.acquire_money_sender_send_lock(p_user_id uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.money_sender_account_locks(user_id, lock_token, updated_at)
  values (p_user_id, null, now())
  on conflict (user_id) do nothing;

  -- A crashed or timed-out Edge Function must not leave the account locked forever.
  -- The lease is short and is refreshed only by acquiring a new lock after expiry.
  update public.money_sender_account_locks
     set lock_token = p_token, lock_expires_at = now() + interval '3 minutes', updated_at = now()
   where user_id = p_user_id
     and (lock_token is null or lock_expires_at is null or lock_expires_at < now());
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
  update public.money_sender_account_locks
     set lock_token = null, lock_expires_at = null, updated_at = now()
   where user_id = p_user_id and lock_token = p_token;
  return found;
end;
$$;

revoke all on function public.acquire_money_sender_send_lock(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_money_sender_send_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.acquire_money_sender_send_lock(uuid, uuid) to service_role;
grant execute on function public.release_money_sender_send_lock(uuid, uuid) to service_role;
