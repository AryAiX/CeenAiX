import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { runAllProbes } from '../_shared/platform-monitor.ts';

// Platform monitor (QA-628).
//   POST  runs every check and saves the results. Called by the database every 5 minutes
//         (public.run_platform_health_check) with the secret it keeps in Vault.
//   GET   one word for an outside uptime service: 200 {"status":"ok"}, or 503 with "problem" or
//         "no_recent_check" (no check in the last 15 minutes). No service names or details.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

Deno.serve(async (req) => {
  const isStatusRequest = req.method === 'GET' || req.method === 'HEAD';
  if (!isStatusRequest && req.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ success: false, error: 'Server misconfigured' }, 500);
  }
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (isStatusRequest) {
    const { data, error } = await admin.rpc('platform_health_public_status');
    if (error) console.error('[platform-monitor] status failed', error.message);
    const status = error || typeof data !== 'string' ? 'problem' : data;
    return json({ status }, status === 'ok' ? 200 : 503);
  }

  const { data: allowed, error: secretError } = await admin.rpc('platform_monitor_check_secret', {
    p_secret: req.headers.get('x-platform-monitor-secret') ?? '',
  });
  if (secretError) {
    console.error('[platform-monitor] secret check failed', secretError.message);
    return json({ success: false, error: 'Could not check the request' }, 500);
  }
  if (allowed !== true) {
    return json({ success: false, error: 'Unauthorized' }, 401);
  }

  const results = await runAllProbes((name) => Deno.env.get(name), {
    fetchImpl: fetch,
    openSocket: (url) => new WebSocket(url),
    now: () => performance.now(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  for (const result of results) {
    if (result.status === 'down') console.error('[platform-monitor] down', result.service_key, result.reason_code);
  }

  const { data: saved, error: saveError } = await admin.rpc('record_platform_health_checks', { p_checks: results });
  if (saveError) {
    console.error('[platform-monitor] save failed', saveError.message);
    return json({ success: false, error: 'Could not save the checks' }, 500);
  }
  return json({ success: true, saved });
});
