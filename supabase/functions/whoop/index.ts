import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import { createWhoopHandler, readWhoopConfig } from '../_shared/whoop.ts';

// QA-590 (B-M09): WHOOP for patients. All logic lives in ../_shared/whoop.ts (tested with Vitest);
// this file only wires in the environment, Supabase and fetch. See that file for the actions.

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const randomState = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const handler = createWhoopHandler({
  config: readWhoopConfig((name) => Deno.env.get(name)),
  getUserId: async (authHeader) => {
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const {
      data: { user },
      error,
    } = await userClient.auth.getUser();
    return error || !user ? null : user.id;
  },
  rpc: async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args);
    return { data, error: error ? { code: error.code, message: error.message } : null };
  },
  fetch: (input, init) => fetch(input, init),
  randomState,
});

Deno.serve(async (req) => {
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return new Response(JSON.stringify({ success: false, code: 'server_error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
    });
  }
  return handler(req);
});
