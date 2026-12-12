-- Player suspension: allow authentication, but block access to app data and actions.
alter table public.players
  add column if not exists is_suspended boolean not null default false;

create or replace function public.is_active_player()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.players
    where id = auth.uid()
      and is_suspended = false
  );
$$;

create or replace function public.set_player_suspension(
  target_player_id uuid,
  suspend boolean
)
returns public.players
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role text;
  target_role text;
  updated_player public.players;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select role into actor_role
  from public.players
  where id = auth.uid()
    and is_suspended = false;

  if actor_role is null or actor_role not in ('admin', 'owner') then
    raise exception 'Only active administrators can manage player suspensions';
  end if;

  if target_player_id = auth.uid() then
    raise exception 'You cannot suspend your own account';
  end if;

  select role into target_role
  from public.players
  where id = target_player_id
  for update;

  if not found then
    raise exception 'Player not found';
  end if;

  if target_role = 'owner' then
    raise exception 'An owner account cannot be suspended here';
  end if;

  if actor_role = 'admin' and target_role <> 'player' then
    raise exception 'Administrators can only suspend ordinary players';
  end if;

  update public.players
  set is_suspended = suspend
  where id = target_player_id
  returning * into updated_player;

  return updated_player;
end;
$$;

revoke all on function public.set_player_suspension(uuid, boolean) from public;
grant execute on function public.set_player_suspension(uuid, boolean) to authenticated;

-- Suspended accounts remain able to authenticate, but cannot read or change app data.
drop policy if exists "players readable by community" on public.players;
create policy "players readable by community" on public.players
for select to authenticated using (public.is_active_player());

drop policy if exists "players update own profile" on public.players;
create policy "players update own profile" on public.players
for update to authenticated
using (id = auth.uid() and public.is_active_player())
with check (id = auth.uid() and public.is_active_player());

drop policy if exists "chat readable by signed in users" on public.chat_messages;
create policy "chat readable by signed in users" on public.chat_messages
for select to authenticated using (public.is_active_player());

drop policy if exists "players send own chat" on public.chat_messages;
create policy "players send own chat" on public.chat_messages
for insert to authenticated
with check (user_id = auth.uid() and public.is_active_player());

drop policy if exists "published events visible" on public.events;
create policy "published events visible" on public.events
for select to authenticated
using (public.is_active_player() and (status = 'published' or public.is_admin()));

drop policy if exists "admins manage events" on public.events;
create policy "admins manage events" on public.events
for all to authenticated
using (public.is_active_player() and public.is_admin())
with check (public.is_active_player() and public.is_admin());

drop policy if exists "participants visible to signed in users" on public.event_participants;
create policy "participants visible to signed in users" on public.event_participants
for select to authenticated using (public.is_active_player());

drop policy if exists "players join events" on public.event_participants;
create policy "players join events" on public.event_participants
for insert to authenticated
with check (
  player_id = auth.uid()
  and public.is_active_player()
  and exists (
    select 1 from public.events e
    where e.id = event_id and e.status = 'published'
  )
);

drop policy if exists "players leave own events" on public.event_participants;
create policy "players leave own events" on public.event_participants
for delete to authenticated
using (player_id = auth.uid() and public.is_active_player());

drop policy if exists "admins manage appointments" on public.admin_appointments;
create policy "admins manage appointments" on public.admin_appointments
for all to authenticated
using (public.is_active_player() and public.is_admin())
with check (public.is_active_player() and public.is_admin());

-- Also protect the daily-points RPC against suspended accounts.
create or replace function public.claim_daily_points()
returns public.players
language plpgsql
security definer
set search_path = public
as $$
declare
  result public.players;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_active_player() then
    raise exception 'Your account is suspended. Please contact the Lagos Babies team.';
  end if;

  update public.players
     set points = points + 10,
         last_claim_date = (now() at time zone 'utc')::date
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
