# Auto-Sprayer implementation and deployment

## Current implementation

Auto-Sprayer supports one-time, daily, weekly, and monthly schedules in the `Africa/Lagos` timezone (WAT). Each schedule supports 1–100 LagosLife usernames and one fixed amount per recipient. The UI calculates the per-run total and validates the schedule before saving.

A saved schedule starts as a draft. The owner must explicitly activate it. Supabase Cron checks due schedules every minute and creates a durable run with a snapshot of the recipients and amounts. Missed recurring occurrences are skipped rather than queued as a backlog.

## Payment confirmation and safety boundary

**A due run never sends money by itself.** It remains queued until the player opens Money Sender, reviews the recipient list and total, and presses **Review & confirm payments**. That action uses the existing Bulk Distribution flow, which sends sequentially and keeps LagosLife PIN and security-code challenges interactive.

- No LagosLife password, transaction PIN, or one-time security code is stored by Auto-Sprayer.
- No provider 2FA, PIN, cooldown, or other security challenge is bypassed.
- If a transfer pauses, fails, or has an uncertain result, the existing durable transfer receipts remain authoritative. Do not retry an unknown result until the LagosLife wallet/history has been checked.
- A player can pause, resume, or cancel a schedule. A queued run is cancelled with the schedule; a run already being processed must first be resolved through its transfer receipt.
- Completed one-time schedules close automatically when their run is confirmed.
- Existing Single Transfer and Bulk Distribution behavior remains the payment engine.

This is deliberately a **scheduled, manually confirmed payment workflow**, not unattended automatic money movement. The provider's current API contract does not give us a verified way to safely complete every scheduled payment when LagosLife demands a PIN or fresh 2FA. Storing or bypassing those factors would be unsafe.

## Database objects

Migration `202612160006_money_sender_auto_sprayer_schedule_drafts.sql` creates:
- `money_sender_schedules`
- `money_sender_schedule_recipients`
- `money_sender_schedule_runs`

Migration `202612160007_money_sender_auto_sprayer_execution.sql` adds:
- `money_sender_schedule_run_recipients` as the durable per-recipient run snapshot
- a private `money_sender_prepare_due_schedule_runs` function
- a `pg_cron` job that prepares due runs once per minute

All Auto-Sprayer tables have RLS enabled; direct access is revoked from `anon` and `authenticated`. Only the service role and the cron-owned function can operate the ledger.

## Deployment order

1. Review and merge the Auto-Sprayer pull request only when ready for the production site.
2. Apply migrations `202612160006` and `202612160007` to the Supabase project.
3. Verify the `money_sender_auto_sprayer_due_runs` cron job exists and inspect `cron.job_run_details`.
4. Deploy the updated `money-sender` Edge Function.
5. Confirm that a draft can be created, activated, paused, resumed, and cancelled.
6. Test the due-run queue with a non-payment test schedule or by invoking the SQL preparation function against a controlled test row. Do not use real transfers as a test.
7. Confirm the due run appears in the UI and that no transfer is created until the player explicitly confirms it.

## Operational notes

- Cron runs once per minute; due times therefore have up to roughly one minute of queueing delay.
- Only one due occurrence is created per schedule while an earlier run remains unresolved.
- Late confirmations do not cause a burst of missed recurring runs; older occurrences are skipped.
- Each confirmed run uses the existing bulk payment engine, provider cooldown, account-wide lock, receipts, pause/resume, and uncertainty protections.
- No real-money test was performed as part of this implementation.
