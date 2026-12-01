import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.8';
import {
  buildUaePassAuthorizeUrl,
  fetchUaePassIdentity,
  readUaePassConfig,
  UaePassError,
  type UaePassIdentity,
} from '../_shared/uae-pass.ts';

// CLN-02: UAE Pass sign-in and account linking.
//
//   POST { action: 'start', state, locale }           -> { url } (the UAE Pass sign-in page)
//   POST { action: 'complete', mode: 'login', code }  -> { token_hash } for supabase.auth.verifyOtp
//   POST { action: 'complete', mode: 'link', code }   -> { linked: true } (needs the user's session)
//
// Login finds the account whose Emirates ID was verified before. With none, a new patient account is
// created and apply_verified_emirates_id() merges any provisional (walk-in) record into it. An email
// already used by an unverified account is never taken over: that person must sign in and link.
// The browser checks the OAuth state it stored before calling 'complete'.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const fail = (code: string, status: number, error: string) => json({ success: false, code, error }, status);

const syntheticEmail = (identity: UaePassIdentity) =>
  `uaepass-${identity.uaePassId.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 64)}@uaepass.ceenaix.invalid`;

const findAuthUserIdByEmail = async (admin: SupabaseClient, email: string): Promise<string | null> => {
  const { data, error } = await admin.from('user_profiles').select('user_id').ilike('email', email).limit(1);
  if (error) throw error;
  return (data?.[0]?.user_id as string | undefined) ?? null;
};

const loginTokenFor = async (admin: SupabaseClient, userId: string, identity: UaePassIdentity) => {
  const { data: found, error: getError } = await admin.auth.admin.getUserById(userId);
  if (getError || !found.user) throw getError ?? new Error('User not found');
  let email = found.user.email;
  if (!email) {
    // Phone-only accounts get a private sign-in address so a one-time link can be issued.
    email = syntheticEmail(identity);
    const { error } = await admin.auth.admin.updateUserById(userId, { email, email_confirm: true });
    if (error) throw error;
  }
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (linkError || !link.properties?.hashed_token) throw linkError ?? new Error('Could not create a sign-in link');
  return link.properties.hashed_token;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return fail('method_not_allowed', 405, 'Method not allowed');
  }

  const config = readUaePassConfig((name) => Deno.env.get(name));
  if (!config) {
    return fail('not_configured', 503, 'UAE Pass is not configured yet.');
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return fail('server_misconfigured', 500, 'Server misconfigured');
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('invalid_body', 400, 'Invalid JSON body');
  }

  if (body.action === 'start') {
    const state = typeof body.state === 'string' ? body.state : '';
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(state)) {
      return fail('invalid_state', 400, 'A random state of 16-128 characters is required.');
    }
    return json({ success: true, url: buildUaePassAuthorizeUrl(config, state, body.locale === 'ar' ? 'ar' : 'en') });
  }

  if (body.action !== 'complete') {
    return fail('invalid_action', 400, 'Unknown action');
  }
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code || code.length > 512) {
    return fail('invalid_code', 400, 'Authorization code is required.');
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let identity: UaePassIdentity;
  try {
    identity = await fetchUaePassIdentity(config, code);
  } catch (error) {
    if (error instanceof UaePassError) {
      const status = error.code === 'unverified_account' || error.code === 'no_emirates_id' ? 422 : 502;
      return fail(error.code, status, error.message);
    }
    return fail('uae_pass_unreachable', 502, 'Could not reach UAE Pass.');
  }

  if (body.mode === 'link') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return fail('unauthorized', 401, 'Sign in first to link UAE Pass.');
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
      return fail('unauthorized', 401, 'Sign in first to link UAE Pass.');
    }
    const { error } = await admin.rpc('apply_verified_emirates_id', {
      p_user_id: user.id,
      p_emirates_id: identity.emiratesId,
    });
    if (error) {
      return error.code === '23505'
        ? fail('already_linked', 409, 'This Emirates ID is already linked to another CeenAiX account.')
        : fail('link_failed', 500, error.message);
    }
    return json({ success: true, linked: true });
  }

  try {
    const { data: existingId, error: findError } = await admin.rpc('find_user_by_verified_emirates_id', {
      p_emirates_id: identity.emiratesId,
    });
    if (findError) throw findError;

    let userId = typeof existingId === 'string' ? existingId : null;
    if (!userId) {
      if (identity.email && (await findAuthUserIdByEmail(admin, identity.email))) {
        return fail('link_required', 409, 'An account with this email exists. Sign in and link UAE Pass from your settings.');
      }
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: identity.email ?? syntheticEmail(identity),
        email_confirm: true,
        app_metadata: { role: 'patient', uae_pass: true },
        user_metadata: { role: 'patient', full_name: identity.fullName, uae_pass_user_type: identity.userType },
      });
      if (createError || !created.user) {
        return createError?.message?.toLowerCase().includes('already')
          ? fail('link_required', 409, 'An account with this email exists. Sign in and link UAE Pass from your settings.')
          : fail('create_failed', 500, createError?.message ?? 'Could not create the account');
      }
      userId = created.user.id;
      const { error: profileError } = await admin.from('user_profiles').insert({
        user_id: userId,
        role: 'patient',
        full_name: identity.fullName,
        email: identity.email,
        phone: identity.mobile,
        gender: identity.gender,
        notification_preferences: {},
        profile_completed: false,
        terms_accepted: false,
      });
      if (profileError) {
        await admin.auth.admin.deleteUser(userId);
        return fail('create_failed', 500, profileError.message);
      }
      const { error: applyError } = await admin.rpc('apply_verified_emirates_id', {
        p_user_id: userId,
        p_emirates_id: identity.emiratesId,
      });
      if (applyError) {
        await admin.from('user_profiles').delete().eq('user_id', userId);
        await admin.auth.admin.deleteUser(userId);
        return applyError.code === '23505'
          ? fail('already_linked', 409, 'This Emirates ID is already linked to another CeenAiX account.')
          : fail('create_failed', 500, applyError.message);
      }
    }

    return json({ success: true, token_hash: await loginTokenFor(admin, userId, identity) });
  } catch (error) {
    return fail('login_failed', 500, error instanceof Error ? error.message : 'Could not sign in with UAE Pass');
  }
});
