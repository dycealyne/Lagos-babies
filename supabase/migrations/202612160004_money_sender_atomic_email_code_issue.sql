-- Serialize device-scoped email-code issuance so parallel requests cannot bypass cooldown
-- or overwrite a code after another request has already sent it.
create or replace function public.issue_money_sender_device_email_code(
  p_user_id uuid,
  p_device_id uuid,
  p_code_hash text,
  p_expires_at timestamptz
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_verified_at timestamptz;
  v_last_sent_at timestamptz;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_expires_at is null or p_expires_at <= now()
     or p_expires_at > now() + interval '15 minutes' then
    raise exception 'Invalid email verification code parameters';
  end if;

  insert into public.money_sender_device_email_verifications(user_id, device_id)
  values (p_user_id, p_device_id)
  on conflict (user_id, device_id) do nothing;

  select verified_at, last_sent_at
    into v_verified_at, v_last_sent_at
    from public.money_sender_device_email_verifications
   where user_id = p_user_id and device_id = p_device_id
   for update;

  if v_verified_at is not null then
    return 'verified';
  end if;

  if v_last_sent_at is not null and v_last_sent_at > now() - interval '60 seconds' then
    return 'cooldown';
  end if;

  update public.money_sender_device_email_verifications
     set pending_code_hash = p_code_hash,
         pending_expires_at = p_expires_at,
         attempts = 0,
         last_sent_at = now()
   where user_id = p_user_id and device_id = p_device_id;

  return 'issued';
end;
$$;

revoke all on function public.issue_money_sender_device_email_code(uuid, uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.issue_money_sender_device_email_code(uuid, uuid, text, timestamptz)
  to service_role;
