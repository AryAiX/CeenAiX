import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
import {
  MESSAGE_ATTACHMENT_MAX_BYTES,
  detectMessageAttachmentType,
  removePhotoLocation,
} from '../_shared/message-attachment-file.ts';
import { toPublicStorageUrl } from '../_shared/speech-to-text.ts';

// QA-622 / B-D02 (part 1): files in messages.
//
// multipart/form-data { conversation_id, file }  -> checks and stores one file, returns its path.
//   The app then sends the message with message_send_with_attachments().
// application/json { action: "open", attachment_id } -> a link that works for 5 minutes, only for
//   a conversation member and only once the file's virus scan said it is clean.
//
// Only this function (service role) writes to the private bucket. The type comes from the file's
// first bytes; GPS data is removed from photos before they are stored.

const BUCKET = 'message-attachments';
const LINK_SECONDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const fail = (status: number, code: string, error: string) => json({ success: false, code, error }, status);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return fail(405, 'method', 'Method not allowed');
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return fail(500, 'config', 'Server misconfigured');
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return fail(401, 'auth', 'Unauthorized');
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
    return fail(401, 'auth', 'Unauthorized');
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const contentType = req.headers.get('content-type') ?? '';

  // --- Upload one file ----------------------------------------------------------------------
  if (contentType.toLowerCase().startsWith('multipart/form-data')) {
    const declaredLength = Number(req.headers.get('content-length') ?? '0');
    if (declaredLength > MESSAGE_ATTACHMENT_MAX_BYTES + 64 * 1024) {
      return fail(413, 'file_too_large', 'Files can be at most 10 MB.');
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail(400, 'bad_request', 'Invalid form data');
    }
    const conversationId = form.get('conversation_id');
    const file = form.get('file');
    if (typeof conversationId !== 'string' || !UUID.test(conversationId) || !(file instanceof File)) {
      return fail(400, 'bad_request', 'conversation_id and file are required');
    }
    if (file.size < 1 || file.size > MESSAGE_ATTACHMENT_MAX_BYTES) {
      return fail(413, 'file_too_large', 'Files can be at most 10 MB.');
    }

    // As the user: member of this conversation, and not too many files uploaded without sending.
    const { error: checkError } = await userClient.rpc('message_attachment_upload_check', {
      p_conversation_id: conversationId,
    });
    if (checkError) {
      return checkError.code === 'PT429'
        ? fail(429, 'too_many_uploads', checkError.message)
        : fail(403, 'forbidden', 'You cannot send files in this conversation.');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = detectMessageAttachmentType(bytes);
    const stored = kind ? removePhotoLocation(bytes, kind) : null;
    if (!kind || !stored) {
      return fail(415, 'file_type', 'Only PDF, JPG, PNG or HEIC files can be sent.');
    }

    const path = `${conversationId}/${user.id}/${crypto.randomUUID()}.${kind.ext}`;
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, stored, {
      contentType: kind.mime,
      upsert: false,
    });
    if (uploadError) {
      console.error('[message-attachments] upload failed', uploadError.message);
      return fail(500, 'upload_failed', 'The file could not be stored.');
    }

    return json({
      success: true,
      path,
      name: file.name.slice(0, 200),
      mime_type: kind.mime,
      size_bytes: stored.length,
    });
  }

  // --- Open a file: a 5-minute link -----------------------------------------------------------
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'bad_request', 'Invalid JSON body');
  }
  const attachmentId = body.attachment_id;
  if (body.action !== 'open' || typeof attachmentId !== 'string' || !UUID.test(attachmentId)) {
    return fail(400, 'bad_request', 'action "open" and attachment_id are required');
  }

  // As the user: member, message not deleted, scan clean. Audited.
  const { data: rows, error: openError } = await userClient.rpc('message_attachment_open', {
    p_attachment_id: attachmentId,
  });
  if (openError) {
    if (openError.code === 'P0001') {
      const code = openError.hint === 'scan_blocked' ? 'scan_blocked' : 'scan_pending';
      return fail(423, code, openError.message);
    }
    return fail(404, 'not_found', 'File not found.');
  }
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row?.storage_path) {
    return fail(404, 'not_found', 'File not found.');
  }

  const { data: signed, error: signError } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(row.storage_path, LINK_SECONDS, { download: row.file_name });
  if (signError || !signed?.signedUrl) {
    console.error('[message-attachments] link failed', signError?.message);
    return fail(500, 'link_failed', 'The file could not be opened.');
  }

  return json({
    success: true,
    url: toPublicStorageUrl(signed.signedUrl, Deno.env.get('SUPABASE_PUBLIC_URL') ?? null),
    expires_in: LINK_SECONDS,
    file_name: row.file_name,
  });
});
