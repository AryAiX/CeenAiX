import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { createPushSender, type PushPhone } from '../_shared/push.ts';

// Sends the waiting push notifications (QA-632). Called by the database every minute when something is
// due (public.run_push_sender), with the secret it keeps in Vault. Keys come from the function's
// secrets: APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY and FCM_SERVICE_ACCOUNT.

const BATCH = 100;
const AT_ONCE = 10;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const sender = createPushSender(
  (name) => Deno.env.get(name),
  { fetchImpl: fetch, nowSeconds: () => Math.floor(Date.now() / 1000) },
  (message) => console.error('[push-send]', message)
);

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return json({ success: false, error: 'Server misconfigured' }, 500);
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: allowed, error: secretError } = await admin.rpc('push_sender_check_secret', {
    p_secret: req.headers.get('x-push-sender-secret') ?? '',
  });
  if (secretError) {
    console.error('[push-send] secret check failed', secretError.message);
    return json({ success: false, error: 'Could not check the request' }, 500);
  }
  if (allowed !== true) return json({ success: false, error: 'Unauthorized' }, 401);

  const { data, error } = await admin.rpc('claim_push_batch', { p_limit: BATCH });
  if (error) {
    console.error('[push-send] claim failed', error.message);
    return json({ success: false, error: 'Could not read the queue' }, 500);
  }

  const phones = (data ?? []) as Array<PushPhone & { queue_ids: number[] }>;
  const sent: number[] = [];
  const gone: string[] = [];
  for (let start = 0; start < phones.length; start += AT_ONCE) {
    await Promise.all(
      phones.slice(start, start + AT_ONCE).map(async (phone) => {
        const outcome = await sender.send(phone);
        if (outcome === 'sent') sent.push(...phone.queue_ids);
        if (outcome === 'gone') gone.push(phone.device_id);
      })
    );
  }

  const { error: finishError } = await admin.rpc('finish_push_batch', { p_sent: sent, p_gone: gone });
  if (finishError) {
    console.error('[push-send] finish failed', finishError.message);
    return json({ success: false, error: 'Could not update the queue' }, 500);
  }
  return json({ success: true, phones: phones.length, sent: sent.length, gone: gone.length });
});
