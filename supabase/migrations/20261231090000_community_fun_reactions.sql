create table if not exists public.community_fun_reactions (
  id uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.community_challenge_responses(id) on delete cascade,
  user_id uuid not null references public.players(id) on delete cascade,
  reaction text not null check (reaction in ('heart','fire','laugh','clap')),
  created_at timestamptz not null default now(),
  unique (response_id, user_id, reaction)
);
alter table public.community_fun_reactions enable row level security;
drop policy if exists "community fun reactions visible to signed in players" on public.community_fun_reactions;
create policy "community fun reactions visible to signed in players" on public.community_fun_reactions for select to authenticated using (true);
drop policy if exists "players add own community fun reactions" on public.community_fun_reactions;
create policy "players add own community fun reactions" on public.community_fun_reactions for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "players remove own community fun reactions" on public.community_fun_reactions;
create policy "players remove own community fun reactions" on public.community_fun_reactions for delete to authenticated using (user_id = (select auth.uid()));
grant select, insert, delete on public.community_fun_reactions to authenticated;
revoke all on public.community_fun_reactions from anon;
do $$ begin alter publication supabase_realtime add table public.community_fun_reactions; exception when duplicate_object then null; end $$;
