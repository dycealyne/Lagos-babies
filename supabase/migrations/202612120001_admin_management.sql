-- Lagos Babies: owner-controlled admin appointments
-- Run this migration in Supabase SQL Editor.

create or replace function public.set_player_admin(
  target_player_id uuid,
  make_admin boolean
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
  where id = auth.uid();

  if actor_role is distinct from 'owner' then
    raise exception 'Only the owner can manage administrators';
  end if;

  if target_player_id = auth.uid() then
    raise exception 'The owner cannot change their own role here';
  end if;

  select role into target_role
  from public.players
  where id = target_player_id
  for update;

  if not found then
    raise exception 'Player not found';
  end if;

  if target_role = 'owner' then
    raise exception 'An owner account cannot be changed here';
  end if;

  update public.players
  set role = case when make_admin then 'admin' else 'player' end
  where id = target_player_id
  returning * into updated_player;

  if make_admin then
    insert into public.admin_appointments (appointee_id, appointed_by, status)
    values (target_player_id, auth.uid(), 'accepted');
  else
    update public.admin_appointments
    set status = 'revoked'
    where appointee_id = target_player_id
      and status in ('pending', 'accepted');
  end if;

  return updated_player;
end;
$$;

revoke all on function public.set_player_admin(uuid, boolean) from public;
grant execute on function public.set_player_admin(uuid, boolean) to authenticated;
