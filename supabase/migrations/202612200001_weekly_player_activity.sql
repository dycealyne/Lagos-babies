-- Weekly player activity and giveaway leaderboard
create table if not exists public.player_activity (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  activity_type text not null check (activity_type in ('visit','chat','event')),
  occurred_at timestamptz not null default now()
);
create index if not exists player_activity_week_player_idx on public.player_activity (occurred_at desc, player_id);
alter table public.player_activity enable row level security;
revoke all on public.player_activity from anon, authenticated;
grant select on public.player_activity to authenticated;

create or replace function public.record_player_visit()
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.player_activity where player_id = auth.uid() and activity_type = 'visit'
    and occurred_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') then
    insert into public.player_activity(player_id, activity_type) values (auth.uid(), 'visit');
  end if;
end;
$$;
revoke all on function public.record_player_visit() from public, anon;
grant execute on function public.record_player_visit() to authenticated;

create or replace function public.track_chat_activity()
returns trigger language plpgsql security definer set search_path = public
as $$
begin insert into public.player_activity(player_id, activity_type) values (new.user_id, 'chat'); return new; end;
$$;
drop trigger if exists chat_activity_track on public.chat_messages;
create trigger chat_activity_track after insert on public.chat_messages for each row execute function public.track_chat_activity();

create or replace function public.track_event_activity()
returns trigger language plpgsql security definer set search_path = public
as $$
begin insert into public.player_activity(player_id, activity_type) values (new.player_id, 'event'); return new; end;
$$;
drop trigger if exists event_activity_track on public.event_participants;
create trigger event_activity_track after insert on public.event_participants for each row execute function public.track_event_activity();

create or replace function public.weekly_player_activity()
returns table (player_id uuid, username text, avatar_url text, score bigint, active_days bigint, chat_count bigint, event_count bigint, first_place boolean)
language sql stable security definer set search_path = public
as $$
  with weekly as (
    select pa.player_id,
      count(distinct (pa.occurred_at at time zone 'utc')::date) filter (where pa.activity_type = 'visit') as visits,
      count(*) filter (where pa.activity_type = 'chat') as chats,
      count(*) filter (where pa.activity_type = 'event') as events
    from public.player_activity pa
    where pa.occurred_at >= date_trunc('week', now() at time zone 'utc') at time zone 'utc'
      and pa.occurred_at < (date_trunc('week', now() at time zone 'utc') + interval '1 week') at time zone 'utc'
    group by pa.player_id
  ), ranked as (
    select p.id, p.username, p.avatar_url,
      (coalesce(w.visits,0)*10 + coalesce(w.chats,0) + coalesce(w.events,0)*5)::bigint as score,
      coalesce(w.visits,0)::bigint as active_days, coalesce(w.chats,0)::bigint as chat_count,
      coalesce(w.events,0)::bigint as event_count,
      row_number() over (order by (coalesce(w.visits,0)*10 + coalesce(w.chats,0)*1 + coalesce(w.events,0)*5) desc, coalesce(w.visits,0) desc, p.username asc) as place
    from weekly w join public.players p on p.id = w.player_id
  )
  select r.id, r.username, r.avatar_url, r.score, r.active_days, r.chat_count, r.event_count, r.place = 1 from ranked r order by r.place;
$$;
revoke all on function public.weekly_player_activity() from public, anon;
grant execute on function public.weekly_player_activity() to authenticated;
