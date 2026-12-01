import { createClient } from 'npm:@supabase/supabase-js@2.49.8';

// QA-192 / CLN-04: a clinic admin or manager registers a walk-in patient whose Emirates ID matched
// nobody. The patient gets a provisional account that cannot sign in; when they later sign in with
// a verified Emirates ID (UAE Pass), apply_verified_emirates_id() merges it into their account.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const statusForCode = (code: string | undefined) => {
  switch (code) {
    case '42501':
      return 403;
    case '22023':
      return 422;
    case '23505':
      return 409;
    case 'PT429':
      return 429;
    default:
      return 500;
  }
};

const optionalText = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, max) : null;
};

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

  const emiratesId = optionalText(body.emirates_id, 40);
  const fullName = optionalText(body.full_name, 120);
  const dateOfBirth = optionalText(body.date_of_birth, 10);
  if (!emiratesId || !fullName) {
    return json({ success: false, error: 'emirates_id and full_name are required', code: '22023' }, 422);
  }
  if (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    return json({ success: false, error: 'date_of_birth must be YYYY-MM-DD', code: '22023' }, 422);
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

  // Runs as the clinic member: role, rate limit, ID format and "nobody has this ID yet".
  const { data: facilityId, error: precheckError } = await userClient.rpc('clinic_walk_in_precheck', {
    p_emirates_id: emiratesId,
  });
  if (precheckError || typeof facilityId !== 'string') {
    return json(
      { success: false, error: precheckError?.message ?? 'Not authorized', code: precheckError?.code },
      statusForCode(precheckError?.code ?? '42501')
    );
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: `walk-in-${crypto.randomUUID()}@provisional.ceenaix.invalid`,
    email_confirm: false,
    ban_duration: '876000h',
    app_metadata: { role: 'patient', provisional: true, provisional_facility_id: facilityId },
    user_metadata: { full_name: fullName, provisional: true },
  });
  if (createError || !created.user) {
    return json({ success: false, error: createError?.message ?? 'Could not create the patient' }, 500);
  }

  const { error: profileError } = await admin.rpc('create_provisional_patient_profile', {
    p_user_id: created.user.id,
    p_facility_id: facilityId,
    p_staff_user_id: user.id,
    p_emirates_id: emiratesId,
    p_full_name: fullName,
    p_date_of_birth: dateOfBirth,
    p_gender: optionalText(body.gender, 20),
    p_phone: optionalText(body.phone, 30),
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return json({ success: false, error: profileError.message, code: profileError.code }, statusForCode(profileError.code));
  }

  return json({
    success: true,
    patient_id: created.user.id,
    full_name: fullName.replace(/\s+/g, ' '),
    birth_year: dateOfBirth ? Number(dateOfBirth.slice(0, 4)) : null,
  });
});
