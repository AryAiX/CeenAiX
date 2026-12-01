# NABIDH submissions per clinic — Runbook

Last updated: 2026-11-30
Owner: Platform engineering
Status: **Built behind an adapter, not live.** We have no NABIDH sandbox or production
credentials and no access to the NABIDH API documentation. Until both exist, every completed
visit stays in the queue with a "not configured" error. Nothing is ever marked sent without a real
response from NABIDH.

Product decision (QA-231, Slack #aryaix_ceenaix 2026-11-30, CHECKLIST CLN-07 / CLN-08): the
clinic is the submitting facility (DHA facility licence + its own NABIDH credentials). Only
patients with a verified Emirates ID are submitted; provisional patients are blocked until their
ID is verified. Each encounter has a tracked status and failures retry from a queue.

## How it works

| Piece | Where |
|---|---|
| Tables, triggers, worker / credential / alert / clinic RPCs | `supabase/migrations/20261203000001_clinic_nabidh_submissions.sql` |
| Worker (claims due submissions, builds FHIR, posts, records results) | `supabase/functions/nabidh-submit` |
| Credential intake (clinic admin or super admin → Supabase Vault) | `supabase/functions/nabidh-credentials` |
| FHIR R4 bundle builder (pure) | `supabase/functions/_shared/nabidh-fhir.ts` |
| NABIDH HTTP adapter (pure, OAuth2 client credentials) | `supabase/functions/_shared/nabidh-client.ts` |
| Clinic UI (Settings → NABIDH submissions) | `src/pages/clinic/ClinicNabidhSettings.tsx`, `src/hooks/use-clinic-nabidh.ts` |
| Database behaviour test | `supabase/tests/clinic_nabidh_submissions.sql` |

1. **Encounter close.** When an appointment at a clinic becomes `completed` and the clinic has
   NABIDH turned on (`facility_nabidh_settings.enabled`), a trigger adds one
   `nabidh_submissions` row: `queued` (due now), or `blocked` with
   `blocked_reason = 'unverified_emirates_id'` when the patient's Emirates ID is not verified
   (`user_profiles.emirates_id_verified_at` empty) or the patient is provisional. Visits completed
   while NABIDH was off are not added later.
2. **Verification.** When server-side code (UAE Pass flow, SECURITY DEFINER function, service role)
   sets `emirates_id_verified_at`, that patient's blocked rows go back to the queue. Patients cannot
   set this column or clear `is_provisional` themselves; changing the Emirates ID clears the
   verification.
3. **Worker.** `nabidh-submit` calls `nabidh_claim_due_submissions` (10-minute lease, skips clinics
   with NABIDH off, re-blocks patients no longer verified), loads each clinic's credentials from
   Vault, builds the bundle and posts it. Results go through `nabidh_record_submission_result`:

   | Adapter result | Meaning | Row afterwards |
   |---|---|---|
   | `accepted` | HTTP 200/201 from NABIDH | `accepted` |
   | `sent` | HTTP 202 (NABIDH queued it) | `sent` (can later be confirmed `accepted`) |
   | `failed` | network error, 5xx, 401/403/408/409/425/429, token error | stays `queued`, retry after 5 min × 2^attempts (max 12 h); `failed` after `max_attempts` (8) |
   | `rejected` | other 4xx, or the message could not be built (bad Emirates ID, missing doctor/facility licence) | `failed` at once |
   | `not_configured` | `NABIDH_BASE_URL` not set, or the clinic has no credentials | stays `queued`, retried in 1 h, not counted as an attempt |

4. **Clinic.** Settings shows the setup state (Not set up / Turned off / Credentials missing /
   Turned on), counts by status and recent visits. Admins and managers can retry a failed visit
   (`clinic_retry_nabidh_submission` allows one more attempt).
5. **Alerts.** `nabidh_raise_clinic_alerts()` runs hourly (pg_cron job
   `nabidh-raise-clinic-alerts`, minute 15) and notifies active clinic admins and managers
   (notification type `alert`, link `/clinic/settings`) about failed submissions, blocked
   encounters, encounters not sent after `unsent_after_hours` (default 48), and a DHA facility
   licence or NABIDH credentials that expire within 30 days or have expired. The same title is not
   sent to the same person twice within 24 hours. Without pg_cron the migration raises a NOTICE;
   schedule `SELECT public.nabidh_raise_clinic_alerts();` hourly another way.

## Environment variables (edge functions)

| Variable | Function | Required | Notes |
|---|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | both | yes | Provided by Supabase |
| `SUPABASE_ANON_KEY` | `nabidh-credentials` | yes | Provided by Supabase |
| `NABIDH_BASE_URL` | `nabidh-submit` | for live sending | FHIR base URL the transaction bundle is POSTed to. Unset = everything stays queued as not configured |
| `NABIDH_TOKEN_URL` | `nabidh-submit` | no | OAuth2 token endpoint. Default `${NABIDH_BASE_URL}/oauth2/token` |
| `NABIDH_WORKER_SECRET` | `nabidh-submit` | no | Shared secret for schedulers, sent as `x-nabidh-worker-secret`. The service role key as Bearer token also works |

Supabase Cloud: `supabase secrets set NABIDH_BASE_URL=... --project-ref <ref>`.
Azure UAE (self-hosted): add the variables to the edge runtime (functions) container environment
and restart it.

Clinic credentials are **not** environment variables: each clinic admin enters its client ID,
secret and expiry in Settings. They are stored in Supabase Vault
(`vault.secrets`, name `nabidh_credentials_<facility_id>`); only the service role can read them
(`get_facility_nabidh_credentials`). If Vault is missing, saving credentials fails with a clear
error.

## Scheduling the worker

The worker is not scheduled by the migration (the function URL and secret differ per
environment). Pick one:

**A. pg_cron + pg_net (inside the database).** Store the URL and secret in Vault once, then
schedule every 5 minutes:

```sql
CREATE EXTENSION IF NOT EXISTS pg_net;
SELECT vault.create_secret('https://<project-ref>.supabase.co/functions/v1/nabidh-submit', 'nabidh_worker_url');
SELECT vault.create_secret('<NABIDH_WORKER_SECRET value>', 'nabidh_worker_secret');

SELECT cron.schedule(
  'nabidh-submit-worker',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'nabidh_worker_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-nabidh-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'nabidh_worker_secret')
    ),
    body := '{"limit": 20}'::jsonb
  );
  $$
);
```

Remove with `SELECT cron.unschedule('nabidh-submit-worker');`.

**B. External scheduler (e.g. a scheduled GitHub workflow or the Azure VM's cron).**

```bash
curl -sS -X POST "$SUPABASE_FUNCTIONS_URL/nabidh-submit" \
  -H "x-nabidh-worker-secret: $NABIDH_WORKER_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"limit": 20}'
```

A GitHub workflow would need the function URL and `NABIDH_WORKER_SECRET` as repository secrets;
none is added in the repo.

The response has only counts (`claimed`, `outcomes`, `record_errors`), never patient data.

## Before go-live (needs NABIDH access)

- NABIDH sandbox credentials, endpoint and implementation guide.
- Replace the CeenAiX identifier systems in `NABIDH_IDENTIFIER_SYSTEMS`
  (`supabase/functions/_shared/nabidh-fhir.ts`) with the NABIDH ones, and check the bundle shape
  (transaction with conditional PUTs; Composition for the SOAP note) against the guide.
- Confirm how NABIDH acknowledges messages. Today 200/201 = accepted and 202 = sent; nothing polls
  NABIDH to turn `sent` into `accepted`.
- UAE Pass (CLN-02) must set `user_profiles.emirates_id_verified_at`; until then every patient is
  unverified and every encounter is blocked.
- Schedule the worker (above).

## Checking the queue

```sql
SELECT status, count(*) FROM public.nabidh_submissions GROUP BY 1;
SELECT id, facility_id, status, attempts, last_outcome, last_error, next_attempt_at
FROM public.nabidh_submissions
WHERE status IN ('queued', 'failed') ORDER BY next_attempt_at NULLS LAST LIMIT 50;
SELECT * FROM cron.job WHERE jobname LIKE 'nabidh%';
```
