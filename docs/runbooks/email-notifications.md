# Email notifications — Runbook

QA-634 (backlog B-D07). Decision Q2 (Parnia, 24 Dec 2026): email / SMS after push. The email follows the
same privacy rule as push: a fixed generic text, never a medicine, test, doctor, clinic or patient.

## How it works

| Piece | Where |
|---|---|
| Waiting list, scheduler | `supabase/migrations/20261225000006_email_notifications.sql` |
| Sender | `supabase/functions/email-send` (text in `_shared/notification-email.ts`) |
| Switches | patient and doctor Settings › Notifications (`user_profiles.notification_preferences.email`) |

1. A new row in `notifications` for a patient or a doctor marks them as waiting in `email_updates`,
   unless they switched email off. Email is on until the person switches it off.
2. pg_cron runs `public.run_email_sender()` every 5 minutes. When an email is due it calls the Edge
   Function with a secret kept in Supabase Vault.
3. The email goes out only if something is still unread after 15 minutes, and at most once in 4 hours.
   It is in English and Arabic and links to the person's Notifications page and to the switch.
4. A failed email is tried again after 5, 15, 45 and 135 minutes and is dropped after 24 hours.

Only confirmed addresses get email. Made-up addresses (`.invalid`, walk-in and UAE Pass accounts) and test
addresses (`.test`, `example.com`) never do.

Alerts inside the portal can't be switched off.

## Settings

| Setting | Value |
|---|---|
| `RESEND_API_KEY` | The Resend key that already sends the sign-up emails. On the Azure server it is taken from `SMTP_PASS`, so nothing new is needed. On dev it is an Edge Function secret. |
| `SITE_URL` | The web address used in the links. On dev it is an Edge Function secret. |
| `NOTIFICATION_EMAIL_FROM` | Optional. Default `CeenAiX <no-reply@mail.ceenaix.com>`. |

## Turn it on (once per environment)

After the migration has run and the Edge Function is deployed:

```sql
-- Dev
SELECT public.email_sender_set_url('https://lgfaucsfiyxvmsghnpey.supabase.co/functions/v1/email-send');
-- Production (Azure UAE)
SELECT public.email_sender_set_url('https://api.uae.ceenaix.com/functions/v1/email-send');
```

Then set `VITE_EMAIL_NOTIFICATIONS_ENABLED=true` for the web build and deploy it again: until then Settings
shows email as "Coming soon". Tell people first: email is on for everyone until they switch it off.

The database makes the shared secret itself and never shows it. Until this line runs nothing is sent, and
waiting marks are removed after 24 hours. From then on every active patient and doctor with a confirmed
address gets these emails until they switch them off.

Needs the `pg_cron` and `pg_net` extensions. If the migration printed a NOTICE that one is missing, turn
it on and run the migration file again (it is safe to run twice).

## If no email arrives

```sql
SELECT count(*), max(attempts), min(next_attempt_at) FROM public.email_updates WHERE waiting_since IS NOT NULL;
SELECT public.run_email_sender();  -- 'requested', 'nothing_due', or what is missing
SELECT status_code, content, created FROM net._http_response ORDER BY created DESC LIMIT 5;
```

- `not_set_up`: run the line under "Turn it on".
- Status 503: `RESEND_API_KEY` or `SITE_URL` is missing. Status 404: the Edge Function is not deployed.
  Status 401 from the gateway: it was deployed without `--no-verify-jwt`.
- The logs of `email-send` show Resend's answer: `resend 401` or `403` is a wrong key or an unverified
  sender domain, `resend 429` is Resend's limit.

## SMS

Not built. In the UAE a sender name must be registered with company documents before any text message is
delivered, and a health sender needs a letter from the health authority. The Twilio account we have is
used for sign-in codes only.
