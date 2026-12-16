# Money Sender deployment notes

Money Sender is optional. Lagos Babies points and normal community features do not depend on it.

## Current safety boundaries

- Single Transfer and Bulk Distribution are available after deployment and live provider verification.
- Bulk Distribution supports 1–100 usernames and processes one recipient at a time.
- Email verification is one-time per Lagos Babies user and browser profile. A different browser/device needs its own verification.
- LagosLife sessions are encrypted server-side and scoped to the browser/device ID. The ID is browser storage, not proof of a physical device.
- Uncertain provider outcomes are never automatically resent. Check the LagosLife wallet/ledger before resolving an unknown transfer.
- Auto-Sprayer is intentionally a placeholder. It does not create schedules or send money. Do not advertise recurring transfers as available until a durable scheduler, idempotency, and provider re-authentication are implemented and tested.

## Required Edge Function secrets

Configure these in Supabase Dashboard → Edge Functions → Secrets (or with the Supabase CLI):

- `MONEY_SENDER_ENCRYPTION_KEY`: base64-encoded 32-byte random key. Generate one with `openssl rand -base64 32`. Keep it private and stable; changing it invalidates the ability to decrypt existing saved provider sessions.
- `RESEND_API_KEY`: Resend API key used to deliver first-transfer email codes.
- `APP_ORIGIN`: `https://www.lagos-babies.com.ng` (optional; this is the default allowed browser origin).

The Supabase Edge Function also requires the standard `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` runtime environment values. Never expose the service-role key or encryption key in frontend code.

## Database migrations

Apply every pending migration in chronological order before deploying the Edge Function:

1. `202612150001_money_sender_secure_sessions.sql`
2. `202612150002_money_sender_chunked_transfers.sql`
3. `202612150003_money_sender_email_verification.sql`
4. `202612150004_money_sender_bulk_receipts.sql`
5. `202612160001_money_sender_paused_job_safety.sql`
6. `202612160002_money_sender_device_sessions.sql`
7. `202612160003_money_sender_atomic_email_verification.sql`
8. `202612160004_money_sender_atomic_email_code_issue.sql`
9. `202612160005_money_sender_bulk_recipient_status_index.sql`

These migrations create service-role-only tables and RPCs. Existing account-wide provider sessions are not migrated into device-scoped sessions; users must connect their LagosLife account again on each browser/device after this migration.

## Deploy sequence

1. Back up the Supabase project and confirm the target project reference.
2. Apply all pending migrations.
3. Configure the Edge Function secrets.
4. Deploy `supabase/functions/money-sender`.
5. Deploy the matching frontend branch to a non-production preview first.
6. Run the live test checklist below using a dedicated test account and low-value test transfers only.

Do not merge or deploy this branch to production until the owner approves the preview and the live tests pass.

## Live test checklist

- Connect with valid LagosLife credentials; verify invalid credentials are rejected.
- Complete LagosLife login 2FA and, separately, step-up 2FA during a transfer.
- Confirm the saved session survives a browser refresh and that disconnect removes only the current browser/device session.
- Request and verify the Lagos Babies email code; confirm the 60-second resend cooldown and five-attempt limit.
- Verify an unverified device cannot start Single Transfer or Bulk Distribution.
- Test recipient lookup, a single low-value transfer, and a two-recipient low-value bulk batch.
- Refresh during a transfer and verify the durable status is restored without duplicate sending.
- Test pause, resume, cancel, and cancel-all only with safe test transfers.
- Simulate provider timeout/uncertain outcome only in a controlled test environment; confirm the job is marked unknown and cannot be automatically resent.
- Confirm receipts show each recipient's confirmed amount and final status.
- Confirm Auto-Sprayer remains disabled and creates no schedule.

## What CI verifies

The repository workflow currently runs the frontend production build and Deno type-check for the Edge Function. These are static checks, not provider integration tests, database migration tests, or proof that real transfers succeed.
