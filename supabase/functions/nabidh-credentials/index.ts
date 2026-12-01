import { createClient } from 'npm:@supabase/supabase-js@2.49.8';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return json({ success: false, error: 'Server misconfigured' }, 500);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ success: false, error: 'Unauthorized' }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, 400);
  }

  const clientId = asText(body.client_id).trim();
  const clientSecret = asText(body.client_secret);
  const expiry = asText(body.expiry).trim();
  const requestedFacilityId = asText(body.facility_id).trim() || null;

  if (!clientId || clientId.length > 200) {
    return json({ success: false, error: 'client_id is required (at most 200 characters)', code: 'client_id' }, 422);
  }
  if (!clientSecret.trim() || clientSecret.length > 1000) {
    return json({ success: false, error: 'client_secret is required (at most 1000 characters)', code: 'client_secret' }, 422);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
    return json({ success: false, error: 'expiry must be a date (YYYY-MM-DD)', code: 'expiry' }, 422);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) {
    return json({ success: false, error: 'Unauthorized' }, 401);
  }

  let facilityId: string | null = null;
  const { data: isClinicAdmin } = await userClient.rpc('clinic_member_is_admin');
  if (isClinicAdmin === true) {
    const { data: memberFacilityId } = await userClient.rpc('current_user_clinic_facility_id');
    facilityId = typeof memberFacilityId === 'string' ? memberFacilityId : null;
    if (requestedFacilityId && requestedFacilityId !== facilityId) {
      return json({ success: false, error: 'You can only set credentials for your own clinic' }, 403);
    }
  } else {
    const { data: isSuperAdmin } = await userClient.rpc('is_current_user_super_admin');
    if (isSuperAdmin !== true) {
      return json({ success: false, error: 'Only the clinic admin can set NABIDH credentials' }, 403);
    }
    facilityId = requestedFacilityId;
  }

  if (!facilityId) {
    return json({ success: false, error: 'facility_id is required' }, 422);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: saveError } = await admin.rpc('set_facility_nabidh_credentials', {
    p_facility_id: facilityId,
    p_client_id: clientId,
    p_client_secret: clientSecret,
    p_expiry: expiry,
    p_updated_by: user.id,
  });

  if (saveError) {
    if (saveError.code === '22023' || saveError.code === 'P0002') {
      return json({ success: false, error: saveError.message, code: 'invalid' }, 422);
    }
    console.error('[nabidh-credentials] save failed', saveError.code, saveError.message);
    return json({ success: false, error: 'Could not save NABIDH credentials' }, 500);
  }

  return json({ success: true, facility_id: facilityId, has_credentials: true, credentials_expiry: expiry });
});
