# infra/azure-uae — Self-hosted Supabase on Azure UAE North

This folder holds the **thin overrides** that turn the official Supabase docker
stack into the CeenAiX production backend: a `Standard_D2as_v7` Azure VM
(`vm-ceenaix-prod-uae`) in **UAE North** running the open-source Supabase
services behind Caddy. It serves `api.uae.ceenaix.com`. The web app is hosted on
Vercel (`www.ceenaix.com`), not on this VM.

> Full step-by-step (provisioning, migrations, function deploy, app wiring,
> backups, upgrade path) lives in
> [`docs/runbooks/azure-uae-environment.md`](../../docs/runbooks/azure-uae-environment.md).
> This README is just a map of the files here.

## Why overrides instead of a vendored compose file

The upstream `supabase/docker/docker-compose.yml` changes often. Vendoring it
would rot. Instead we **clone the official stack** and layer these small,
auditable files on top with `-f docker-compose.override.yml`.

## Files

| File | Purpose |
| --- | --- |
| `.env.example` | CeenAiX-tailored env for the official stack. Copy to the supabase/docker checkout as `.env`, then fill with generated secrets. **Never commit a filled copy.** |
| `docker-compose.override.yml` | Adds Caddy (public 80/443), binds the API gateway (`api-gw`, Envoy) and Supavisor to loopback only, sets GoTrue auth/email options and function env vars. Only env references, no literal secrets. |
| `Caddyfile` | TLS for `api.uae.ceenaix.com` and the cloudapp host. Proxies only the Supabase API paths (`/rest`, `/auth`, `/storage`, `/functions`, `/realtime`, `/graphql`) to `api-gw:8000`. Serves email templates to GoTrue on an internal `:8088`. |
| `email-templates/` | Auth email HTML (confirmation, recovery, magic link, invite, email change, reauthentication). Mounted read-only into Caddy and fetched by GoTrue over the internal network. |

Studio and the gateway dashboard are **not** public.

The bootstrap automation that ties these together is
[`scripts/azure-uae-bootstrap.sh`](../../scripts/azure-uae-bootstrap.sh)
(idempotent; copy it onto the VM and run there). The live VM was set up with
these same files, so treat the runbook as the source of truth if they drift.

## Operational scripts

| Script | Purpose |
| --- | --- |
| `scripts/azure-uae-apply-migrations.sh` | Applies pending `supabase/migrations/*.sql` by SSH + `docker exec` into `supabase-db`. No DB password, no public Postgres port. |
| `scripts/azure-uae-deploy-vm.sh` | Copies Edge Function source to `/opt/supabase/volumes/functions` and restarts the functions runtime. |
| `scripts/azure-uae-pg-backup.sh` | Scheduled `pg_dump` (plus globals) to Azure Blob. Runs every 6 h from `/etc/cron.d/ceenaix-pg-backup` on the VM. |

## App wiring (summary)

The self-host generates **its own** keys (different from the retired Supabase Cloud):

```dotenv
# web (Vercel production env / CI)
VITE_SUPABASE_URL=https://api.uae.ceenaix.com
VITE_SUPABASE_ANON_KEY=<self-generated anon JWT>

# mobile (mobile/.env) — the mobile app is a WebView shell, so it needs no backend change
EXPO_PUBLIC_SUPABASE_URL=https://api.uae.ceenaix.com
EXPO_PUBLIC_SUPABASE_ANON_KEY=<self-generated anon JWT>
```
