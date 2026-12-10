-- Lagos Babies: Supabase foundation
-- Run this migration in Supabase SQL Editor. Review policies before production launch.

create extension if not exists pgcrypto;

create table if not exists public.players (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'New Player' check (char_length(username) between 1 and 24),
  gender text not null default 'Prefer not to say',
  location text not null default '',
  avatar_url text not null default '',
  points bigint not null default 100 check (points >= 0),
  last_claim_date date,
  profile_complete boolean not null default false,
  role text not null default 'player' check (role in ('player','admin','owner')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.players(id) on delete cascade,
  text text not null check (char_length(trim(text)) between 1 and 500),
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  venue text not null default '',
  starts_at timestamptz,
  status text not null default 'draft' check (status in ('draft','published','cancelled')),
  created_by uuid not null references public.players(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_participants (
  event_id uuid not null references public.events(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (event_id, player_id)
);

create table if not exists public.admin_appointments (
  id uuid primary key default gen_random_uuid(),
  appointee_id uuid not null references public.players(id) on delete cascade,
  appointed_by uuid not null references public.players(id),
  status text not null default 'pending' check (status in ('pending','accepted','revoked')),
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_created_at_idx on public.chat_messages(created_at desc);
create index if not exists events_status_starts_at_idx on public.events(status, starts_at);
create index if not exists players_points_idx on public.players(points desc);

create or replace function public.is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.players
    where id = auth.uid() and role in ('admin','owner')
  );
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists players_touch_updated_at on public.players;
create trigger players_touch_updated_at before update on public.players
for each row execute function public.touch_updated_at();

drop trigger if exists events_touch_updated_at on public.events;
create trigger events_touch_updated_at before update on public.events
for each row execute function public.touch_updated_at();

create or replace function public.create_player_for_new_user()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.players(id, username)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data->>'name',''), split_part(coalesce(new.email,''),'@',1), 'New Player'), 24)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_lagos_babies on auth.users;
create trigger on_auth_user_created_lagos_babies
after insert on auth.users
for each row execute function public.create_player_for_new_user();

alter table public.players enable row level security;
alter table public.chat_messages enable row level security;
alter table public.events enable row level security;
alter table public.event_participants enable row level security;
alter table public.admin_appointments enable row level security;

drop policy if exists "players readable by community" on public.players;
create policy "players readable by community" on public.players for select to authenticated using (true);
drop policy if exists "players update own profile" on public.players;
create policy "players update own profile" on public.players for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "chat readable by signed in users" on public.chat_messages;
create policy "chat readable by signed in users" on public.chat_messages for select to authenticated using (true);
drop policy if exists "players send own chat" on public.chat_messages;
create policy "players send own chat" on public.chat_messages for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists "published events visible" on public.events;
create policy "published events visible" on public.events for select to authenticated
using (status = 'published' or public.is_admin());
drop policy if exists "admins manage events" on public.events;
create policy "admins manage events" on public.events for all to authenticated
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "participants visible to signed in users" on public.event_participants;
create policy "participants visible to signed in users" on public.event_participants for select to authenticated using (true);
drop policy if exists "players join events" on public.event_participants;
create policy "players join events" on public.event_participants for insert to authenticated
with check (player_id = auth.uid() and exists (
  select 1 from public.events e where e.id = event_id and e.status = 'published'
));
drop policy if exists "players leave own events" on public.event_participants;
create policy "players leave own events" on public.event_participants for delete to authenticated
using (player_id = auth.uid());

drop policy if exists "admins manage appointments" on public.admin_appointments;
create policy "admins manage appointments" on public.admin_appointments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

-- Users can update profile fields only. Points, role, IDs and claim dates are server-controlled.
revoke update on public.players from authenticated;
grant update (username, gender, location, avatar_url, profile_complete) on public.players to authenticated;

create or replace function public.claim_daily_points()
returns public.players language plpgsql security definer
set search_path = public
as $$
declare result public.players;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.players
     set points = points + 10, last_claim_date = (now() at time zone 'utc')::date
   where id = auth.uid()
     and (last_claim_date is null or last_claim_date < (now() at time zone 'utc')::date)
  returning * into result;
  if not found then
    select * into result from public.players where id = auth.uid();
  end if;
  return result;
end;
$$;

grant execute on function public.claim_daily_points() to authenticated;
grant select, insert on public.chat_messages to authenticated;
grant select on public.players, public.events, public.event_participants to authenticated;
grant insert, delete on public.event_participants to authenticated;
grant select, insert, update, delete on public.events to authenticated;
grant select, insert, update, delete on public.admin_appointments to authenticated;

-- Create a private avatars bucket. The client may upload/read only its own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists "users read own avatar" on storage.objects;
create policy "users read own avatar" on storage.objects for select to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "users upload own avatar" on storage.objects;
create policy "users upload own avatar" on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "users update own avatar" on storage.objects;
create policy "users update own avatar" on storage.objects for update to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- Enable realtime for community chat.
do $$
begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object then null;
end $$;
