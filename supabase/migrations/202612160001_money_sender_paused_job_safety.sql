-- Keep paused transfers protected from overlapping sends.
-- A paused job still owns the player's transfer slot until it is resumed or cancelled.
alter table public.money_sender_transfer_jobs
  drop constraint if exists money_sender_transfer_jobs_status_check;

alter table public.money_sender_transfer_jobs
  add constraint money_sender_transfer_jobs_status_check
  check (status in ('running','paused','completed','cancelled','failed','unknown'));

drop index if exists public.money_sender_one_active_job_per_user_idx;

create unique index money_sender_one_active_job_per_user_idx
  on public.money_sender_transfer_jobs(user_id)
  where status in ('running','paused','unknown');
