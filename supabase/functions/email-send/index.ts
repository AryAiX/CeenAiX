import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { readEmailConfig, sendNotificationEmail, type EmailPerson } from '../_shared/notification-email.ts';

// Sends the waiting "you have a new update" emails (QA-634). Called by the database every 5 minutes when
// something is due (public.run_email_sender), with the secret it keeps in Vault. Uses the Resend key that
// also sends the sign-up emails (RESEND_API_KEY).

const BATCH = 50;
/** Resend allows 10 requests a second for the whole team, and sign-up emails use the same account. */
const PAUSE_MS = 250;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return json({ success: false, error: 'Server misconfigured' }, 500);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: allowed, error: secretError } = await admin.rpc('email_sender_check_secret', {
    p_secret: req.headers.get('x-email-sender-secret') ?? '',
  });
  if (secretError) {
    console.error('[email-send] secret check failed', secretError.message);
    return json({ success: false, error: 'Could not check the request' }, 500);
  }
  if (allowed !== true) return json({ success: false, error: 'Unauthorized' }, 401);

  const config = readEmailConfig((name) => Deno.env.get(name));
  if (!config) {
    console.error('[email-send] RESEND_API_KEY or SITE_URL is missing');
    return json({ success: false, error: 'Not set up' }, 503);
  }

  const { data, error } = await admin.rpc('claim_email_batch', { p_limit: BATCH });
  if (error) {
    console.error('[email-send] claim failed', error.message);
    return json({ success: false, error: 'Could not read the queue' }, 500);
  }

  const people = (data ?? []) as Array<EmailPerson & { user_id: string }>;
  const sent: string[] = [];
  for (const person of people) {
    const outcome = await sendNotificationEmail(person, config, fetch, (message) => console.error('[email-send]', message));
    if (outcome === 'sent') sent.push(person.user_id);
    if (outcome === 'stop') break;
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }

  const { error: finishError } = await admin.rpc('finish_email_batch', { p_sent: sent });
  if (finishError) {
    console.error('[email-send] finish failed', finishError.message);
    return json({ success: false, error: 'Could not update the queue' }, 500);
  }
  return json({ success: true, people: people.length, sent: sent.length });
});
