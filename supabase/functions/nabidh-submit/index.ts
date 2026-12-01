import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { buildNabidhBundle, NabidhPayloadError, type NabidhClaimRow } from '../_shared/nabidh-fhir.ts';
import {
  createNabidhClient,
  nabidhNotConfiguredReason,
  type NabidhCredentials,
  type NabidhSendResult,
} from '../_shared/nabidh-client.ts';
import { isAuthorizedWorkerRequest } from '../_shared/nabidh-worker-auth.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

interface CredentialsRow {
  client_id: string | null;
  client_secret: string | null;
}

type Outcome = NabidhSendResult['outcome'];

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ success: false, error: 'Server misconfigured' }, 500);
  }

  if (!isAuthorizedWorkerRequest(req.headers, { serviceRoleKey, workerSecret: Deno.env.get('NABIDH_WORKER_SECRET') })) {
    return json({ success: false, error: 'Unauthorized' }, 401);
  }

  let limit = 20;
  try {
    const body = (await req.json()) as { limit?: unknown };
    if (typeof body.limit === 'number' && Number.isFinite(body.limit)) {
      limit = Math.min(Math.max(Math.trunc(body.limit), 1), 100);
    }
  } catch {
    // An empty body uses the default batch size.
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: claimed, error: claimError } = await admin.rpc('nabidh_claim_due_submissions', { p_limit: limit });
  if (claimError) {
    console.error('[nabidh-submit] claim failed', claimError.message);
    return json({ success: false, error: 'Could not claim submissions' }, 500);
  }

  const rows = (claimed as NabidhClaimRow[] | null) ?? [];
  const clientConfig = {
    baseUrl: Deno.env.get('NABIDH_BASE_URL'),
    tokenUrl: Deno.env.get('NABIDH_TOKEN_URL'),
  };
  const client = createNabidhClient(clientConfig);
  const credentialsByFacility = new Map<string, NabidhCredentials | null>();
  const counts: Record<Outcome, number> = { sent: 0, accepted: 0, failed: 0, rejected: 0, not_configured: 0 };
  let recordErrors = 0;

  const loadCredentials = async (facilityId: string) => {
    if (credentialsByFacility.has(facilityId)) return credentialsByFacility.get(facilityId) ?? null;
    const { data, error } = await admin.rpc('get_facility_nabidh_credentials', { p_facility_id: facilityId });
    if (error) console.error('[nabidh-submit] credentials lookup failed', facilityId, error.message);
    const row = ((data as CredentialsRow[] | null) ?? [])[0];
    const credentials = row?.client_id && row.client_secret
      ? { clientId: row.client_id, clientSecret: row.client_secret }
      : null;
    credentialsByFacility.set(facilityId, credentials);
    return credentials;
  };

  for (const row of rows) {
    const credentials = await loadCredentials(row.facility_id);
    const notConfigured = nabidhNotConfiguredReason(clientConfig, credentials);
    let result: NabidhSendResult;
    let payload: unknown = null;

    if (notConfigured) {
      result = { outcome: 'not_configured', error: notConfigured };
    } else {
      try {
        const bundle = buildNabidhBundle(row);
        result = await client.send(credentials, bundle);
        if (result.outcome === 'sent' || result.outcome === 'accepted') payload = bundle;
      } catch (error) {
        if (!(error instanceof NabidhPayloadError)) throw error;
        result = { outcome: 'rejected', error: `Cannot build the NABIDH message: ${error.message}` };
      }
    }

    counts[result.outcome] += 1;
    const { error: recordError } = await admin.rpc('nabidh_record_submission_result', {
      p_id: row.submission_id,
      p_outcome: result.outcome,
      p_message_id: 'messageId' in result ? result.messageId : null,
      p_error: 'error' in result ? result.error : null,
      p_payload: payload,
    });
    if (recordError) {
      recordErrors += 1;
      console.error('[nabidh-submit] could not record result', row.submission_id, recordError.message);
    }
  }

  return json({ success: recordErrors === 0, claimed: rows.length, outcomes: counts, record_errors: recordErrors });
});
