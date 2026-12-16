-- Support paginated cancellation of queued recipients without scanning all batch rows.
create index if not exists money_sender_bulk_recipients_user_status_created_idx
  on public.money_sender_bulk_recipients(user_id, status, created_at);
