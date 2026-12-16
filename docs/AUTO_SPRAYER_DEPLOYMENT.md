# Auto-Sprayer implementation status

## Current stage: schedule drafts only

Auto-Sprayer currently supports saving a validated schedule draft for one-time, daily, weekly, or monthly distributions in the `Africa/Lagos` timezone (WAT). Each schedule supports 1–100 verified LagosLife usernames and one fixed amount per recipient. The interface displays the total planned amount per run.

The draft API:
- Requires an authenticated Lagos Babies user.
- Requires the current browser device's one-time email verification.
- Requires a valid, connected LagosLife session on that device.
- Re-resolves every recipient against LagosLife before saving.
- Rejects duplicate usernames, invalid dates, unsupported monthly dates (only days 1–28), and oversized batches.
- Stores the schedule with `status='draft'`, `enabled=false`, and `execution_mode='manual_hold'`.
- Stores recipient snapshots and a durable run ledger with unique schedule/run and idempotency constraints.
- Supports listing and cancelling draft schedules.

## Explicitly not enabled

No scheduler or worker is installed or activated. The current Supabase project does not have `pg_cron`, `pg_net`, or `pgmq` installed. The schedule tables are deliberately not enabled for automatic execution. Creating a draft cannot send a payment.

## Required before unattended recurring payments

1. Choose and provision a scheduler/worker mechanism with a private, rotatable service credential. Do not expose service-role keys or scheduler secrets to the browser.
2. Add atomic due-run claiming and an execution lease so concurrent workers cannot claim the same occurrence.
3. Re-check the user's device session, email-verification authorization, schedule state, recipient snapshot, account-wide transfer lock, and outstanding/unknown jobs at execution time.
4. Use a durable unique run number and per-recipient/per-chunk idempotency key. Never retry an uncertain provider outcome.
5. Process recipients sequentially and honour the provider cooldown. Stop the whole run on a provider 2FA challenge, transaction-PIN requirement, expired session, 429 cooldown that cannot safely be waited out, network timeout, redirect, conflict, or server error. Mark the run for attention rather than storing a PIN or bypassing verification.
6. Add owner-facing notifications, run receipts, pause/resume/cancel semantics, retention rules, and monitoring.
7. Test against a provider sandbox or non-monetary test account first. No real-money test should be used as a substitute for a sandbox.

## Important

The current code intentionally does not activate a draft, create a payment job, invoke `/api/send`, or run unattended transfers. Existing Single Transfer and Bulk Distribution flows are unchanged.
