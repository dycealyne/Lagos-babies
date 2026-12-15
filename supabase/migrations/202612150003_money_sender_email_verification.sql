-- First-time Money Sender email verification.
-- Verification is permanent per Lagos Babies auth user, independent of provider sessions.
create table if not exists public.money_sender_email_verifications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  verified_at timestamptz,
  pending_code_hash text,
  pending_expires_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0 and attempts <= 5),
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.money_sender_email_verifications enable row level security;
revoke all on public.money_sender_email_verifications from anon, authenticated;
grant all on public.money_sender_email_verifications to service_role;
create index if not exists money_sender_email_verifications_expiry_idx
  on public.money_sender_email_verifications(pending_expires_at)
  where verified_at is null;
