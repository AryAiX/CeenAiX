# Platform monitoring — Runbook

QA-628 / QA-629 (backlog B-A06, B-A08). Decision Q10 (Parnia, 24 Dec 2026): a scheduled check every
5 minutes plus an outside uptime service. No check for 15 minutes means **Unknown**, never green.

## How it works

| Piece | Where |
|---|---|
| Tables, scheduler, admin and status functions | `supabase/migrations/20261225000002_platform_health_monitor.sql` |
| Edge Function | `supabase/functions/platform-monitor` (checks in `_shared/platform-monitor.ts`) |
| Admin pages | System Health, Integrations and the dashboard (`src/pages/admin/service-health.ts`) |

1. pg_cron runs `public.run_platform_health_check()` every 5 minutes. It calls the Edge Function
   through pg_net with a secret kept in Supabase Vault.
2. The Edge Function checks every service in `platform_monitored_services` and saves the results with
   `record_platform_health_checks`. No patient data is read, and addresses, keys and error texts are
   never saved.
3. Admins read `admin_get_system_health()`. The monitor's checks are kept for 30 days.

A check fails after 8 seconds without an answer and is tried once more before it counts as Down. An
answer slower than 3 seconds counts as Slow.

| Service | What is checked |
|---|---|
| Web app | `SITE_URL` opens |
| Database | one row of reference data over the REST API |
| Sign-in | `/auth/v1/health` |
| File storage | the bucket list |
| Live updates | a Realtime connection opens |
| AI assistant | the provider's model list (no question, no cost) |
| AI speech to text | a login token from Azure Speech (no audio) |
| Video visits | the LiveKit server answers |
| NABIDH | the server at `NABIDH_BASE_URL` answers |

A service whose settings are missing shows as **Not set up** and is not checked.

## Turn it on (once per environment)

After the migration has run and the Edge Function is deployed, run one line in the SQL editor:

```sql
-- Dev
SELECT public.platform_monitor_set_url('https://lgfaucsfiyxvmsghnpey.supabase.co/functions/v1/platform-monitor');
-- Production (Azure UAE)
SELECT public.platform_monitor_set_url('https://api.uae.ceenaix.com/functions/v1/platform-monitor');
```

The database makes the shared secret itself and never shows it. Until this line runs, nothing is
checked and every service shows as Unknown.

Needs the `pg_cron` and `pg_net` extensions. If the migration printed a NOTICE that one is missing,
turn it on and run the migration file again (it is safe to run twice), then
`20261225000003_admin_notifications.sql` again, because it replaces `run_platform_health_check()`.

## Who is told

QA-630 (`supabase/migrations/20261225000003_admin_notifications.sql`): every active super admin gets a
notification in the admin portal when a service goes Down (once, not at every check, and at most once
an hour for a service that keeps going up and down) and when the monitor has saved nothing for 15
minutes (once a day). Slow services are not reported.

## Outside uptime service

The monitor runs on the same server as the platform, so it can't report that the whole server is
down. An outside service must watch from elsewhere. Give it two addresses:

- `https://www.ceenaix.com` (expects 200)
- `https://api.uae.ceenaix.com/functions/v1/platform-monitor` (expects 200)

The second one answers `{"status":"ok"}` with 200, or 503 with `problem` (a platform service is down)
or `no_recent_check` (the monitor has not run for 15 minutes). It gives no other details and needs no
key. Which outside service to use is Tooraj's choice.

## If everything shows Unknown

```sql
SELECT public.run_platform_health_check();  -- 'requested', or what is missing
SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'platform-health-check';
SELECT status_code, error_msg, created FROM net._http_response ORDER BY created DESC LIMIT 5;
```

- `not_set_up`: run the line under "Turn it on".
- Status 404: the Edge Function is not deployed. Status 401 from the gateway: it was deployed without
  `--no-verify-jwt`.
