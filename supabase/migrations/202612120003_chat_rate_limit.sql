-- Lagos Babies: database-enforced chat rate limiting
-- Allows at most 5 messages per player in any rolling 10-second window.
-- The per-player advisory lock makes the check safe against simultaneous requests.

create index if not exists chat_messages_user_created_at_idx
  on public.chat_messages (user_id, created_at desc);

create or replace function public.enforce_chat_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  recent_message_count integer;
begin
  if auth.uid() is null or new.user_id <> auth.uid() then
    raise exception 'You can only send chat messages from your own account.'
      using errcode = '42501';
  end if;

  -- Do not allow clients to backdate messages to evade the rate limit.
  new.created_at := now();

  -- Serialize message inserts for this player to prevent concurrent bypasses.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));

  select count(*)
    into recent_message_count
    from public.chat_messages
   where user_id = new.user_id
     and created_at > now() - interval '10 seconds';

  if recent_message_count >= 5 then
    raise exception 'You are sending messages too quickly. Please wait a few seconds.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists chat_messages_rate_limit on public.chat_messages;
create trigger chat_messages_rate_limit
before insert on public.chat_messages
for each row
execute function public.enforce_chat_rate_limit();

-- Trigger functions are invoked by the table trigger, not by client RPC calls.
revoke all on function public.enforce_chat_rate_limit() from public, anon, authenticated;
