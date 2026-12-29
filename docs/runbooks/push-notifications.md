# Push notifications — Runbook

QA-632 (backlog B-M06). Decision Q2 (Parnia, 24 Dec 2026): a phone shows only a generic sentence, never
a medicine, test, doctor or clinic. Apple and Google keys go straight into the secure credential store,
never into Slack or the repo.

## How it works

| Piece | Where |
|---|---|
| Phones, queue, scheduler | `supabase/migrations/20261225000005_push_notifications.sql` |
| Sender | `supabase/functions/push-send` (`_shared/push.ts` talks to Apple and Google) |
| Phone app | `mobile/src/push.ts`, `mobile/app.config.js` |
| Portal | `src/lib/phone-push.ts`, `src/components/PhonePushSync.tsx`, Settings › Notifications |

1. After a patient signs in, the app asks for permission and the portal saves the phone's address in
   `push_devices`.
2. Every new row in `notifications` for that patient puts one row per phone in `push_queue`, unless the
   patient switched push off.
3. pg_cron runs `public.run_push_sender()` every minute. When something is waiting it calls the Edge
   Function with a secret kept in Supabase Vault.
4. The Edge Function gets only the phone's address and language. Several waiting notifications become
   one push. A failed push is tried again after 5, 15, 45 and 135 minutes, and is dropped after 24 hours
   or once the patient has read the notification.
5. When Apple or Google say the app was removed, the phone is deleted from `push_devices`.

## What is needed (Tooraj)

Function secrets. On the Azure server they go in the Supabase `.env`, each on one line in single
quotes; `docker-compose.override.yml` passes them on.

| Secret | From |
|---|---|
| `APNS_KEY_ID`, `APNS_PRIVATE_KEY` | Apple Developer › Keys: a key with Apple Push Notifications service (the `.p8` file; write line breaks as `\n`) |
| `APNS_TEAM_ID` | Apple Developer › Membership |
| `FCM_SERVICE_ACCOUNT` | Firebase › Project settings › Service accounts: the JSON file of a new private key |

Phone app: a Firebase Android app with the package `com.ceenaix.patient`. Its `google-services.json` goes
to EAS as a **file** environment variable named `GOOGLE_SERVICES_JSON` (production, and preview for
testing). Then build and release a new version of the app.

iPhone and Android are independent: with only one set of keys, that kind of phone gets push.

## Turn it on (once per environment)

After the migration has run, the Edge Function is deployed and the secrets are set:

```sql
-- Dev
SELECT public.push_sender_set_url('https://lgfaucsfiyxvmsghnpey.supabase.co/functions/v1/push-send');
-- Production (Azure UAE)
SELECT public.push_sender_set_url('https://api.uae.ceenaix.com/functions/v1/push-send');
```

Then set `VITE_PUSH_NOTIFICATIONS_ENABLED=true` for the web build and deploy it again: until then Settings
shows push as "Coming soon" and no phone is asked for permission.

The database makes the shared secret itself and never shows it. Until this line runs nothing is sent,
and waiting rows are deleted after 24 hours.

Needs the `pg_cron` and `pg_net` extensions. If the migration printed a NOTICE that one is missing, turn
it on and run the migration file again (it is safe to run twice).

## If no push arrives

```sql
SELECT platform, count(*), max(last_seen_at) FROM public.push_devices GROUP BY platform;
SELECT count(*), max(attempts), min(next_attempt_at) FROM public.push_queue;
SELECT public.run_push_sender();  -- 'requested', 'nothing_due', or what is missing
SELECT status_code, content, created FROM net._http_response ORDER BY created DESC LIMIT 5;
```

- `not_set_up`: run the line under "Turn it on".
- No phones: the new app version is not installed, or permission was refused (the patient sees this in
  Settings › Notifications).
- Status 404: the Edge Function is not deployed. Status 401 from the gateway: it was deployed without
  `--no-verify-jwt`.
- `attempts` grows: read the logs of `push-send`. `apple 403 InvalidProviderToken` means a wrong key, key
  id or team id; `google 403 SENDER_ID_MISMATCH` means the service account and `google-services.json` are
  from different Firebase projects. No log line at all means the keys of that platform are missing.
