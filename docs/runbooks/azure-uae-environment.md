# Azure UAE Environment — Runbook (self-hosted Supabase)

Last updated: 2026-12-07
Owner: Platform engineering
Status: **Live production.** Production moved from Supabase Cloud (US) to this
self-hosted stack on 2026-12-02. API: `https://api.uae.ceenaix.com`. Web:
`https://www.ceenaix.com` (Vercel, built against the Azure API).

> Legacy companion: [`production-environment.md`](production-environment.md) covers
> the retired Supabase Cloud release path. Its ref-data-only migration discipline
> still applies here; the release mechanics do not.

## Overview — why a single VM

Supabase Cloud has no UAE region, and CeenAiX needs UAE data residency for
patient data. CeenAiX is a Supabase-native app (PostgREST `.from()` calls, GoTrue
auth + RLS, Deno Edge Functions, Storage). The lowest-effort way to keep all of
that working is to run the same open-source Supabase stack in Azure UAE North.
API contracts are the same as Supabase Cloud, so app code is untouched apart from
environment variables and the release pipeline.

### Options considered

| Option | What | Effort | When |
| --- | --- | --- | --- |
| **1 — Single VM, full self-host** *(live)* | One Azure VM runs the whole Supabase docker stack, including Postgres. | Lowest. | Now. |
| **2 — VM services + managed Postgres** | Same stack, but Postgres moves to **Azure Database for PostgreSQL Flexible Server** (UAE North). | Low-moderate. | Before meaningful patient load (HA, PITR, managed backups). No app rewrite. |
| **3 — Azure-native PaaS rewrite** | Replace PostgREST/GoTrue/Edge/Storage with Azure-native services. | High. | Only if mandated off Supabase OSS. Avoid. |

## Architecture (live)

```
   Internet (UAE users)
        │ 443/TLS (+80 redirect, ACME)
        ▼
   Caddy  (ceenaix-caddy)   api.uae.ceenaix.com
        │                   ceenaix-api-uae.uaenorth.cloudapp.azure.com
        │  only Supabase API paths are public:
        │  /rest/v1 /auth/v1 /storage/v1 /functions/v1 /realtime/v1 /graphql/v1
        ▼
   api-gw  (Envoy, alias "kong")  127.0.0.1:8000 only
        ├── PostgREST  (rest)
        ├── GoTrue     (auth; email templates fetched from caddy:8088)
        ├── Storage
        ├── Edge runtime (functions)
        ├── Realtime   (started, unused by CeenAiX)
        └── Supavisor  (127.0.0.1:5432 / 6543; pooler, needs a tenant id)
                │
        supabase-db  (supabase/postgres 17.6.1.136), data on the OS disk
```

Studio and the gateway dashboard are **not** published. Only Caddy listens on the
public interface.

## VM and network

| Item | Value |
| --- | --- |
| Azure region | UAE North (`uaenorth`) |
| Resource group | `rg-ceenaix-uae-prod` |
| VM | `vm-ceenaix-prod-uae`, `Standard_D2as_v7` (2 vCPU), zone 2, Ubuntu 24.04 LTS |
| Public IP | `74.162.41.153` (static). DNS label `ceenaix-api-uae.uaenorth.cloudapp.azure.com` |
| DNS | `api.uae.ceenaix.com` A record → `74.162.41.153` |
| Stack directory | `/opt/supabase` (official `supabase/docker` checkout, plus CeenAiX overrides) |
| SSH | `ssh -i ~/.ssh/ceenaix_uae_vm azureuser@74.162.41.153` (the private key is kept locally, never in the repo) |
| Backups | Cron (see Backups) + Azure Recovery Services vault |

Inbound NSG rules: **80** and **443** (Caddy) from the Internet, **22** from admin
IPs only. Everything else is closed. Postgres (5432) and the gateway (8000) are
bound to loopback on the VM and are never reachable from the Internet.

## Secrets and config on the VM

- `/opt/supabase/.env` holds generated secrets (JWT secret, ANON/SERVICE_ROLE keys,
  DB password, dashboard credentials). Never commit or paste it.
- Auth email uses **Resend** (`SMTP_HOST=smtp.resend.com`, user `resend`,
  sender `CeenAiX <no-reply@mail.ceenaix.com>`). Previous Azure Communication
  Services settings are kept in `/opt/supabase/.env.bak-acs` as a fallback. Treat
  that file as sensitive.
- Edge Function secrets (for example `OPENAI_API_KEY`, LiveKit keys) are passed
  through `docker-compose.override.yml` from `.env`.
- The VM's `~/.backup.env` holds a write-only SAS for the backup container.
- Login token life: `JWT_EXPIRY=900` (15 minutes, QA-583 / A-012) in `/opt/supabase/.env`.
  After changing it, recreate the auth and REST services (`docker compose up -d auth rest`)
  so GoTrue and PostgREST pick it up. Existing tokens keep their old expiry until they are
  renewed. Suspending a user also bans the login and removes its refresh tokens (QA-471),
  so a suspended user cannot renew.

## Backups and recovery

- **pg_dump every 6 hours**: `/etc/cron.d/ceenaix-pg-backup` runs
  `/usr/local/bin/ceenaix-pg-backup` (source:
  [`scripts/azure-uae-pg-backup.sh`](../../scripts/azure-uae-pg-backup.sh)). It
  writes a `pg_dumpall --globals-only` file and a `pg_dump -Fc` file, uploads both
  to the `pg-dumps` container in storage account `stceenaixprodbkp5251`, and
  removes local copies older than 3 days.
- **Azure Recovery Services vault** `rsv-ceenaix-prod-uae` runs a daily VM backup at
  22:00 UTC.
- A restore drill was run before cutover. Restore into a scratch database first,
  and load the globals before the data, because the Supabase roles must exist.
- RPO is up to 6 hours for database contents. There is no managed PITR on a single
  VM. Move to Option 2 before meaningful patient load.

## Migrations

Migrations are applied from the repo by
[`scripts/azure-uae-apply-migrations.sh`](../../scripts/azure-uae-apply-migrations.sh).
Postgres is never exposed. The script streams each SQL file into `psql` running
inside the `supabase-db` container over SSH (`sudo docker exec … psql`). Each
migration and its `supabase_migrations.schema_migrations` row commit in one
transaction, so it is safe to re-run.

A migration counts as applied when its **version or its name** is recorded. The
history imported from Supabase Cloud stores Management API apply-time versions
(for example `20260608020655 repair_lab_portal_facility_meta_schema`) instead of
the repo version, so a version-only check would wrongly replay 76 migrations.
The script also refuses to run against empty history unless
`AZURE_UAE_FRESH_DATABASE=true` (new database only).

Preview first. A dry run only reads:

```bash
AZURE_UAE_SSH_TARGET=azureuser@74.162.41.153 \
AZURE_UAE_SSH_KEY_PATH=~/.ssh/ceenaix_uae_vm \
AZURE_UAE_MIGRATIONS_DRY_RUN=true \
  ./scripts/azure-uae-apply-migrations.sh
```

Then apply:

```bash
AZURE_UAE_SSH_TARGET=azureuser@74.162.41.153 \
AZURE_UAE_SSH_KEY_PATH=~/.ssh/ceenaix_uae_vm \
  ./scripts/azure-uae-apply-migrations.sh
```

- Demo migrations in `scripts/prod-demo-migrations.txt` are recorded as applied
  without running. `PROD_DEMO_CLEANUP=true` is only for provisioning a fresh
  database. Never set it on production.
- As of 2026-12-07 the dry run reports nothing to apply. The only pending item is
  `20260603120000_repair_clinic_demo_password`, a demo migration that the next run
  marks as applied without running it.

## Deploying Edge Functions

Edge Function source (`supabase/functions`, `_shared` plus the deployables in
[`scripts/non-migration-deployables.manifest.json`](../../scripts/non-migration-deployables.manifest.json))
is copied by [`scripts/azure-uae-deploy-vm.sh`](../../scripts/azure-uae-deploy-vm.sh) into
`/opt/supabase/volumes/functions`. The script then restarts the `functions` service.
It moves code only. Secrets stay in `/opt/supabase/.env`.

The web app is **not** served from this VM. `www.ceenaix.com` is the Vercel
production deployment.

## Release pipeline (GitHub Actions → Release)

Workflow: [`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml).
It runs on manual dispatch, or on a push to `main` whose commit message contains
`[release]`.

| Job | Does |
| --- | --- |
| `release-plan` | Validates the target and required secrets. |
| `azure-uae-migrations` | Applies pending migrations over SSH (only when `apply_azure_uae_migrations` is true). |
| `azure-uae-functions` | Deploys Edge Function source and restarts the functions runtime. Runs only after migrations succeed or are skipped. |
| `prod-deploy` | Builds and deploys the Vercel production web app (`www.ceenaix.com`) after the backend jobs succeed. |

Targets: `production` (backend and web) and `azure-uae` (backend only).

Required GitHub secrets (environment `production`):

- `AZURE_UAE_HOST` (`74.162.41.153`), `AZURE_UAE_SSH_KEY` (dedicated CI deploy
  key `github-actions-release@ceenaix`, authorized for `azureuser`), and
  `AZURE_UAE_SSH_KNOWN_HOSTS` (pinned `ssh-keyscan` output). CI runs SSH with
  `StrictHostKeyChecking=yes`. If the VM is rebuilt or its IP changes, update all
  three. The old pilot IP `20.74.136.137` has been reassigned by Azure to another
  machine, so never fall back to it.
- `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`: OIDC sign-in for
  the Entra app `gh-ceenaix-release-nsg`. It holds only **Network Contributor** on
  `vm-ceenaix-prod-uae-nsg`, and its federated credential trusts only
  `repo:AryAiX/CeenAiX:environment:production`. Port 22 is open only to the admin
  IP (`allow-ssh-admin`). Each Azure job adds a temporary `gh-release-*` rule for
  the runner's IP, then always removes it
  ([`scripts/azure-uae-ci-ssh-access.sh`](../../scripts/azure-uae-ci-ssh-access.sh)).
  If a run is killed before cleanup, delete leftover `gh-release-*` rules by hand.
  The workflow's `concurrency` group allows one release at a time.
- `VERCEL_TOKEN_B64`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
- `VITE_SUPABASE_PROD_URL` (must be `https://api.uae.ceenaix.com`),
  `VITE_SUPABASE_PROD_ANON_KEY` (the self-hosted anon key)

Do not put `[release]` in a PR title or merge commit unless you intend to release.

## App wiring

The self-host generates **its own keys**, which differ from the retired Supabase
Cloud keys.

- **Web** (Vercel production env): `VITE_SUPABASE_URL=https://api.uae.ceenaix.com`,
  `VITE_SUPABASE_ANON_KEY=<self-host anon JWT>`. Functions resolve to
  `${VITE_SUPABASE_URL}/functions/v1`.
- **Mobile**: the Expo app is a WebView shell that loads `https://www.ceenaix.com`
  (`mobile/src/config.ts`). It calls no backend directly, so the backend move needs
  no store release.

## Compliance note (AI / data residency)

Putting the **database** in UAE North covers database residency. It does not cover
everything:

- The AI Consultation Recorder and other AI features still call **OpenAI (US/EU)**
  for transcription and generation. Audio and transcripts leave the UAE during
  processing.
- Audio and transcript residency is a separate compliance decision. Options to
  evaluate: an in-region transcription provider, a configurable retention purge
  (default 90-day audio is not yet implemented), and a BAA/DPA review.
- This runbook covers data and API residency only. Track AI residency separately
  alongside the DHA/NABIDH compliance work.

## Known issues and follow-ups (as of 2026-12-07)

1. **Migration history (resolved 2026-12-07).** An apparent gap of 77 migrations
   came from Cloud apply-time versions in history. The script now matches by
   version or name, and the dry run shows nothing to apply.
2. **Vercel production secrets** `VITE_SUPABASE_PROD_URL` and
   `VITE_SUPABASE_PROD_ANON_KEY` were updated at cutover. The live bundle targets
   `https://api.uae.ceenaix.com` (checked 2026-12-07).
3. The **US Supabase Cloud project** is frozen read-only and kept as a rollback
   for 1–2 weeks after cutover. Then shut it down.
4. [`scripts/azure-uae-bootstrap.sh`](../../scripts/azure-uae-bootstrap.sh) matches the
   live VM as of 2026-12-07: Caddy, Envoy `api-gw`, email templates, the backup cron,
   and `SITE_URL=https://www.ceenaix.com`. It still fetches upstream `master`, while the
   live stack is from about 2026-11-30 (`versions.md`: studio `2026.11.30`, gotrue
   `v2.199.0`). Set `SUPABASE_REF` to a known-good commit when rebuilding.
5. SSH is restricted to the admin IP `172.56.232.205` (NSG rule `allow-ssh-admin`). Update the rule if that IP changes, or move to Azure Bastion.
6. Decide the audio and transcript residency for the AI Recorder (separate
   compliance track).
7. Option 2 (managed Postgres) timing, before meaningful patient load.
8. Rotate the Resend API key if it was shared outside the secrets store.

## Assumptions

1. **Domains:** `api.uae.ceenaix.com` is the public API. The web app is
   `www.ceenaix.com` on Vercel.
2. **Single VM, Postgres in the VM (Option 1)** is the live topology. Option 2 is
   the graduation step, not yet implemented.
3. **Region = UAE North.** UAE Central was not chosen (fewer SKUs).
4. **Keys are self-generated** and differ from the Supabase Cloud keys. Anon and
   service-role JWTs are signed with the generated `JWT_SECRET` (HS256).
5. **OpenAI** uses the existing `OPENAI_API_KEY` as a function secret. No new
   vendors.
6. **Realtime** is unused by CeenAiX and is left enabled to match upstream.
7. **No reservation** has been purchased for this VM.

## Upgrade path to Option 2 (managed Postgres)

1. Provision **Azure Database for PostgreSQL Flexible Server** in UAE North
   (zone-redundant HA, automated backups/PITR).
2. `pg_dump` the VM Postgres, then restore it into Flexible Server.
3. In `/opt/supabase/.env`, set `POSTGRES_HOST` (and credentials) to the Flexible
   Server FQDN. Stop the `db` container.
4. `docker compose up -d`. PostgREST, GoTrue, Storage and Edge then use managed
   Postgres. No application code changes are needed.
