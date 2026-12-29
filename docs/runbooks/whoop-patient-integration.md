# WHOOP for patients (B-M09, QA-589 – QA-593, QA-597)

Patients can connect their WHOOP account on **My Health** and see their latest recovery, sleep,
strain, resting heart rate and HRV, plus the last 7 days. Patients only, behind the
`whoop_integration` feature flag (off by default). Approved by Tooraj on 21 Dec 2026.

## How it works

| Part | Where | What it does |
|---|---|---|
| Database (QA-589) | `supabase/migrations/20261221000001_patient_whoop_connections.sql` | `patient_whoop_connections` (one row per connected patient; tokens in **Supabase Vault**, encrypted), `patient_whoop_oauth_states` (one-time OAuth states, 10 minutes), feature flag `whoop_integration`, token functions for the service role only, `whoop_connection_status()` for the signed-in patient. Browsers cannot read either table. |
| Edge Function (QA-590, QA-647) | `supabase/functions/whoop` (logic in `_shared/whoop.ts`) | Every action needs the patient's CeenAiX sign-in. `start` → WHOOP sign-in URL; `complete` → swaps the code for tokens, only for the signed-in patient who pressed Connect (the one-time state must be theirs); `data` → reads the last 7 days **live** from WHOOP; `disconnect` → revokes the token at WHOOP, then deletes it. |
| Consent record (QA-597) | `supabase/migrations/20261222000003_patient_whoop_consents.sql` | `patient_whoop_consents`: one row per consent with the time, language (`en` / `ar`) and consent text version. `start` stores it together with the one-time state (`whoop_begin_connect_with_consent`), so there is no WHOOP sign-in without a consent record. Kept after a disconnect, removed with the account. Service role only. |
| Page (QA-592) | `src/components/patient-ui/WhoopSection.tsx` on My Health, `src/pages/patient/WhoopCallback.tsx` at `/whoop/callback` | Consent window before connecting, the numbers as WHOOP reports them, Disconnect with a confirm step. Signed out, `/whoop/callback` sends nothing to the server: it hands `code` and `state` to the app at `ceenaix://whoop/callback` (QA-647). It needs no preview PIN. |
| Phone app (QA-647) | `mobile/src/App.tsx`, `mobile/src/whoop-auth.ts` | Opens WHOOP's sign-in page in a sign-in sheet (`openAuthSessionAsync`) that closes itself on `ceenaix://whoop/callback`, then opens `/whoop/callback` with the code and state in its signed-in portal, which finishes the connection. |

**WHOOP data is never stored.** WHOOP's API terms (section 4.2) forbid building databases or permanent
copies of WHOOP data, so only the connection and its tokens are kept. Every visit reads WHOOP again
(`Cache-Control: no-store`). The data is not shown to doctors, clinics or Ask CeenAI. Error logs carry
only our own step names and status codes, never WHOOP's replies (QA-597). WHOOP receives no patient
details: only our app ID, the return URL, the scopes and a random one-time state.

**Consent (Parnia, 22 Dec 2026).** The consent window uses Parnia's approved EN / AR text, version
`whoop-consent-2026-12-22` (`WHOOP_CONSENT_VERSION` in `src/lib/whoop.ts` and `_shared/whoop.ts`).
The "I agree" box starts unticked. Any change to the consent words needs Parnia's approval and a new
version; `src/lib/whoop-consent.test.ts` fails until both are updated.

## Rules from WHOOP's API terms (checked 21 Dec 2026, effective 6 Oct 2026)

- No medical advice or medical-device use (3.1): numbers are shown as WHOOP reports them, with no "good / bad" labels.
- No AI / ML training with WHOOP data (4.2). Ask CeenAI never receives it.
- Encrypt in transit and at rest (2.4). Report a security incident to `security-notifications@whoop.com` within **48 hours**.
- No WHOOP logo, and no public statement or press release about WHOOP, without WHOOP's written OK (5.1, 5.2).
- HIPAA / PHI clause (1.8) and medical-device clause (3.1): Tooraj (22 Dec) says HIPAA does not apply
  (UAE platform, UAE patients); Parnia and Tooraj are confirming both points in writing.
  **Keep the flag off in prod until they do.**
- New apps start at **10 connected members**; ask WHOOP for more in the developer dashboard.

## 1. Create the WHOOP developer apps (AryAiX shared account, not a personal one)

In the WHOOP Developer Dashboard (https://developer-dashboard.whoop.com), signed in with Abud's work
AryAiX account (Tooraj's decision on 22 Dec 2026) and with Tooraj added to the
AryAiX **Team** as a second **Owner**, create **two apps**: dev and prod (each app has its own
10-member limit; an account can have 5 apps). A standard WHOOP account is enough; no device needed.

- Scopes: `offline`, `read:recovery`, `read:cycles`, `read:sleep` (nothing else).
- Redirect URL: the web app's `/whoop/callback`, exactly as it will be set in `WHOOP_REDIRECT_URI`:
  - prod: `https://www.ceenaix.com/whoop/callback` (Tooraj, 22 Dec 2026);
  - dev: `https://dev.ceenaix.com/whoop/callback`, plus `http://localhost:5173/whoop/callback` for local runs.
- No webhooks are needed (nothing is stored).
- Keep the client secret in the password manager. **Never paste it in chat, tickets or code.**

## 2. Set the secrets

| Environment | Where | Variables |
|---|---|---|
| Dev (Supabase Cloud `lgfaucsfiyxvmsghnpey`) | Supabase dashboard → Edge Functions → Secrets | `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET`, `WHOOP_REDIRECT_URI` (dev app) |
| Prod (self-hosted, Azure UAE) | `/opt/supabase/.env` on the VM, passed to the functions container by `infra/azure-uae/docker-compose.override.yml` | same three (prod app) |

Prod, on the VM: add the three lines to `/opt/supabase/.env`, make sure the deployed
`docker-compose.override.yml` has the `WHOOP_*` lines (QA-593), then recreate the functions container so it reads them:
`docker compose -f docker-compose.yml -f docker-compose.override.yml up -d functions`.

Until all three are set the function answers `not_configured` and the page shows "WHOOP isn't available right now".

## 3. Deploy order

1. Migration `20261221000001_patient_whoop_connections` (dev: `qa-589-dev.sql`; prod: with the release).
   It needs Supabase Vault (`vault.create_secret`); `qa-589-dev-check.sql` shows `vault_ready`.
   Then `20261222000003_patient_whoop_consents` (QA-597, consent record); run it **before** deploying
   the QA-597 Edge Function, which calls `whoop_begin_connect_with_consent`.
   Then `20261229000002_account_deletion_precheck` (QA-651); the web app works without it (as before).
2. Edge Function `whoop` (listed in `scripts/non-migration-deployables.manifest.json`; the Azure deploy copies it).
3. The web app (My Health box + `/whoop/callback`).
4. Phone app: a new build (QA-647; the app has no over-the-air updates). Older builds still finish the
   connection through the `ceenaix://` link, but the WHOOP sheet stays open until the patient closes it.
5. Turn the flag on only when steps 1–4 and the secrets are in place.

## 4. Turn the feature on or off

The admin portal has no flag screen yet, so use SQL (dev first):

```sql
UPDATE public.feature_flags SET is_enabled = true  WHERE key = 'whoop_integration';  -- on
UPDATE public.feature_flags SET is_enabled = false WHERE key = 'whoop_integration';  -- off
```

With the flag off, nobody can connect and no data is read; a patient who is already connected still
sees the box with only a Disconnect button.

## 5. Check it (dev)

1. Sign in as `patient-portal-abud@test.com` with a test WHOOP account. Never use real patient data.
2. My Health → WHOOP → Connect WHOOP → tick "I agree" → Continue → allow on WHOOP → back on My Health with numbers.
3. Phone app (iPhone and Android): same; WHOOP opens in a sheet (iPhone first asks to allow whoop.com to
   sign in); after Allow the sheet closes by itself and My Health shows WHOOP connected. Test it on both.
4. Link sent to someone else (QA-647): press Connect, copy the WHOOP page's address, open it in a private
   window where nobody is signed in to CeenAiX and allow it there: the page says "Finish in the CeenAiX
   app" and nothing is connected to either account.
5. Disconnect → confirm → the box offers Connect again. In WHOOP's own app the CeenAiX access is gone.
6. Read-only check: `SELECT patient_id, connected_at FROM public.patient_whoop_connections;` (no tokens in the table)
   the consent record: `SELECT patient_id, consent_version, language, consented_at FROM public.patient_whoop_consents ORDER BY consented_at DESC LIMIT 10;`
   and the audit rows: `SELECT action, new_value, created_at FROM public.audit_logs WHERE table_name = 'patient_whoop_connections' ORDER BY created_at DESC LIMIT 10;`

## Known limits

- Deleting the CeenAiX account first asks the database whether the deletion will go through
  (`can_delete_current_user_account()`, QA-651: it runs the real deletion and rolls it back). Only then
  it revokes a connected WHOOP at WHOOP and deletes the account, the connection, its tokens and the
  consent records (QA-597). A refused deletion leaves WHOOP connected. If WHOOP cannot be reached at that moment,
  the account is still deleted (with the stored key); the patient can then remove CeenAiX in the WHOOP app.
- No live heart rate: WHOOP's API does not offer it.
- On a computer, a patient whose CeenAiX sign-in ended while on WHOOP sees "Finish in the CeenAiX app";
  they sign in and press Connect WHOOP again.
