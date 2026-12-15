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
