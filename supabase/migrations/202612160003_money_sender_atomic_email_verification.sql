-- Serialize email verification attempts so concurrent guesses cannot bypass the limit.
create or replace function public.verify_money_sender_device_email_code(
  p_user_id uuid,
  p_device_id uuid,
  p_supplied_hash text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.money_sender_device_email_verifications%rowtype;
begin
  select * into v_row
    from public.money_sender_device_email_verifications
   where user_id = p_user_id and device_id = p_device_id
   for update;

  if not found then return 'missing'; end if;
  if v_row.verified_at is not null then return 'verified'; end if;
  if v_row.pending_code_hash is null
     or v_row.pending_expires_at is null
     or v_row.pending_expires_at < now() then
    return 'expired';
  end if;
  if v_row.attempts >= 5 then return 'locked'; end if;

  if v_row.pending_code_hash <> p_supplied_hash then
    update public.money_sender_device_email_verifications
       set attempts = attempts + 1
     where user_id = p_user_id and device_id = p_device_id;
    return 'invalid';
  end if;

  update public.money_sender_device_email_verifications
     set verified_at = now(),
         pending_code_hash = null,
         pending_expires_at = null,
         attempts = 0
   where user_id = p_user_id and device_id = p_device_id;

  return 'verified';
end;
$$;

revoke all on function public.verify_money_sender_device_email_code(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.verify_money_sender_device_email_code(uuid, uuid, text) to service_role;
