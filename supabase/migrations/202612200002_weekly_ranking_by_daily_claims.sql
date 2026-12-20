-- Weekly giveaway ranking: count only days with both a login and a successful daily claim.
alter table public.player_activity
  drop constraint if exists player_activity_activity_type_check;
alter table public.player_activity
  add constraint player_activity_activity_type_check
  check (activity_type in ('visit','claim','chat','event'));

create or replace function public.track_daily_claim_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.last_claim_date is distinct from old.last_claim_date
     and new.last_claim_date = (now() at time zone 'utc')::date then
    insert into public.player_activity(player_id, activity_type)
    values (new.id, 'claim');
  end if;
  return new;
end;
$$;

drop trigger if exists players_track_daily_claim_activity on public.players;
create trigger players_track_daily_claim_activity
after update of last_claim_date on public.players
for each row execute function public.track_daily_claim_activity();

create or replace function public.weekly_player_activity()
returns table (
  player_id uuid,
  username text,
  avatar_url text,
  score bigint,
  active_days bigint,
  chat_count bigint,
  event_count bigint,
  first_place boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with weekly as (
    select
      pa.player_id,
      count(distinct (pa.occurred_at at time zone 'utc')::date)
        filter (where pa.activity_type = 'visit') as visits,
      count(distinct (claim_row.occurred_at at time zone 'utc')::date)
        filter (where claim_row.id is not null) as completed_days,
      count(*) filter (where pa.activity_type = 'chat') as chats,
      count(*) filter (where pa.activity_type = 'event') as events
    from public.player_activity pa
    left join public.player_activity claim_row
      on claim_row.player_id = pa.player_id
      and claim_row.activity_type = 'claim'
      and (claim_row.occurred_at at time zone 'utc')::date = (pa.occurred_at at time zone 'utc')::date
      and exists (
        select 1
        from public.player_activity visit_row
        where visit_row.player_id = pa.player_id
          and visit_row.activity_type = 'visit'
          and (visit_row.occurred_at at time zone 'utc')::date = (claim_row.occurred_at at time zone 'utc')::date
      )
    where pa.occurred_at >= date_trunc('week', now() at time zone 'utc') at time zone 'utc'
      and pa.occurred_at < (date_trunc('week', now() at time zone 'utc') + interval '1 week') at time zone 'utc'
    group by pa.player_id
  ), ranked as (
    select
      p.id,
      p.username,
      p.avatar_url,
      coalesce(w.completed_days, 0)::bigint as score,
      coalesce(w.completed_days, 0)::bigint as active_days,
      coalesce(w.chats, 0)::bigint as chat_count,
      coalesce(w.events, 0)::bigint as event_count,
      rank() over (order by coalesce(w.completed_days, 0) desc) as place
    from public.players p
    left join weekly w on w.player_id = p.id
    where coalesce(w.completed_days, 0) > 0
  )
  select
    r.id,
    r.username,
    r.avatar_url,
    r.score,
    r.active_days,
    r.chat_count,
    r.event_count,
    r.place = 1
  from ranked r
  order by r.score desc, r.username asc;
$$;

revoke all on function public.weekly_player_activity() from public, anon;
grant execute on function public.weekly_player_activity() to authenticated;
