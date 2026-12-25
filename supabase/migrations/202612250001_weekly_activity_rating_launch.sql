-- Launch-day weekly activity rating: sign-ins, daily claims, and genuine in-site engagement.
-- Scores are calculated server-side and the criteria are not exposed in the public leaderboard.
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
        filter (where pa.activity_type = 'visit') as login_days,
      count(distinct (pa.occurred_at at time zone 'utc')::date)
        filter (where pa.activity_type = 'claim') as claim_days,
      count(distinct (pa.occurred_at at time zone 'utc')::date)
        filter (where pa.activity_type in ('chat','event')) as engagement_days,
      count(*) filter (where pa.activity_type = 'chat') as chats,
      count(*) filter (where pa.activity_type = 'event') as events,
      count(*) filter (where pa.activity_type in ('chat','event')) as engagement_total
    from public.player_activity pa
    where pa.occurred_at >= date_trunc('week', now() at time zone 'utc') at time zone 'utc'
      and pa.occurred_at < (date_trunc('week', now() at time zone 'utc') + interval '1 week') at time zone 'utc'
    group by pa.player_id
  ), ranked as (
    select
      p.id,
      p.username,
      p.avatar_url,
      (
        coalesce(w.login_days,0) * 10
        + coalesce(w.claim_days,0) * 15
        + coalesce(w.engagement_days,0) * 8
        + least(coalesce(w.engagement_total,0), 35) * 2
      )::bigint as score,
      coalesce(w.login_days,0)::bigint as active_days,
      coalesce(w.chats,0)::bigint as chat_count,
      coalesce(w.events,0)::bigint as event_count,
      row_number() over (
        order by (
          coalesce(w.login_days,0) * 10
          + coalesce(w.claim_days,0) * 15
          + coalesce(w.engagement_days,0) * 8
          + least(coalesce(w.engagement_total,0), 35) * 2
        ) desc,
        coalesce(w.login_days,0) desc,
        p.username asc
      ) as place
    from public.players p
    left join weekly w on w.player_id = p.id
    where coalesce(w.login_days,0) + coalesce(w.claim_days,0) + coalesce(w.engagement_total,0) > 0
  )
  select r.id, r.username, r.avatar_url, r.score, r.active_days, r.chat_count, r.event_count, r.place = 1
  from ranked r
  order by r.place;
$$;

revoke all on function public.weekly_player_activity() from public, anon;
grant execute on function public.weekly_player_activity() to authenticated;
