import { supabase } from './supabase';
import { resolveLocale, usesArabicEasternNumerals } from './i18n-ui';

// QA-622 / B-D02: files in messages. The server (Edge Function "message-attachments") checks the
// real file type, removes GPS data from photos and stores the file; nothing can be opened until a
// virus scan has marked it clean, and links last 5 minutes. The checks here only save a round trip.

/**
 * The attach button stays hidden until VITE_MESSAGE_ATTACHMENTS_ENABLED=true: without a connected
 * virus scanner every file stays "waiting" and nobody could open what was sent.
 */
export const isMessageAttachmentsEnabled = (): boolean => import.meta.env.VITE_MESSAGE_ATTACHMENTS_ENABLED === 'true';

export const MESSAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const MESSAGE_ATTACHMENTS_PER_MESSAGE = 5;
export const MESSAGE_ATTACHMENT_ACCEPT =
  '.pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif';

const ALLOWED_NAME = /\.(pdf|jpe?g|png|hei[cf])$/i;

export type MessageAttachmentScanStatus = 'pending' | 'clean' | 'infected' | 'failed';

export interface MessageAttachment {
  id: string;
  message_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  scan_status: MessageAttachmentScanStatus;
  created_at: string;
}

export interface UploadedMessageAttachment {
  path: string;
  name: string;
}

export type MessageAttachmentPickProblem = 'tooMany' | 'tooLarge' | 'wrongType';

/** Adds picked files to the ones already chosen, keeping Parnia's limits (5 files, 10 MB, 4 types). */
export function addPickedFiles(
  current: File[],
  picked: File[]
): { files: File[]; problem: MessageAttachmentPickProblem | null } {
  const files = [...current];
  let problem: MessageAttachmentPickProblem | null = null;
  for (const file of picked) {
    if (!ALLOWED_NAME.test(file.name)) {
      problem = 'wrongType';
    } else if (file.size < 1 || file.size > MESSAGE_ATTACHMENT_MAX_BYTES) {
      problem = 'tooLarge';
    } else if (files.length >= MESSAGE_ATTACHMENTS_PER_MESSAGE) {
      problem = 'tooMany';
    } else {
      files.push(file);
    }
  }
  return { files, problem };
}

/** The size as a number in the UI language, and its unit: { value: "2.4", unit: "mb" }. */
export function formatAttachmentSize(bytes: number, language: string): { value: string; unit: 'mb' | 'kb' } {
  const megabytes = bytes >= 1024 * 1024;
  const amount = megabytes ? bytes / (1024 * 1024) : Math.max(1, Math.round(bytes / 1024));
  const value = new Intl.NumberFormat(resolveLocale(language), {
    maximumFractionDigits: megabytes ? 1 : 0,
    ...(usesArabicEasternNumerals(language) ? { numberingSystem: 'arab' } : {}),
  }).format(amount);
  return { value, unit: megabytes ? 'mb' : 'kb' };
}

export class MessageAttachmentError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

interface FunctionErrorPayload {
  error?: string;
  code?: string;
}

interface FunctionErrorWithContext {
  context?: { json?: () => Promise<unknown> };
}

async function invokeAttachments(body: FormData | Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('message-attachments', { body });
  if (error) {
    let payload: FunctionErrorPayload | null = null;
    try {
      payload = ((await (error as FunctionErrorWithContext).context?.json?.()) ?? null) as FunctionErrorPayload | null;
    } catch {
      payload = null;
    }
    throw new MessageAttachmentError(payload?.error ?? error.message, payload?.code);
  }
  const result = (data ?? {}) as Record<string, unknown>;
  if (result.success !== true) {
    throw new MessageAttachmentError(String(result.error ?? 'Request failed'), result.code as string | undefined);
  }
  return result;
}

/** Sends one file to the server, which checks and stores it. */
export async function uploadMessageAttachment(conversationId: string, file: File): Promise<UploadedMessageAttachment> {
  const form = new FormData();
  form.append('conversation_id', conversationId);
  form.append('file', file, file.name);
  const result = await invokeAttachments(form);
  return { path: String(result.path), name: String(result.name ?? file.name) };
}

/** Sends a message with files already stored by uploadMessageAttachment. Returns the message id. */
export async function sendMessageWithAttachments(
  conversationId: string,
  body: string,
  files: UploadedMessageAttachment[]
): Promise<string> {
  const { data, error } = await supabase.rpc('message_send_with_attachments', {
    p_conversation_id: conversationId,
    p_body: body,
    p_files: files.map((file) => ({ path: file.path, name: file.name })),
  });
  if (error) {
    throw new MessageAttachmentError(error.message, error.code);
  }
  return String(data);
}

/** A link to the file that works for 5 minutes (only once the virus scan said it is clean). */
export async function openMessageAttachmentLink(attachmentId: string): Promise<string> {
  const result = await invokeAttachments({ action: 'open', attachment_id: attachmentId });
  return String(result.url);
}

export async function loadMessageAttachments(conversationId: string): Promise<MessageAttachment[]> {
  const { data, error } = await supabase
    .from('message_attachments')
    .select('id, message_id, file_name, mime_type, size_bytes, scan_status, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as MessageAttachment[];
}

/** Key under messageAttachments.errors for a failed upload, send or open. */
export function messageAttachmentErrorKey(error: unknown): string {
  switch ((error as { code?: string } | null)?.code) {
    case 'file_too_large':
      return 'tooLarge';
    case 'file_type':
      return 'wrongType';
    case 'too_many_uploads':
    case 'PT429':
      return 'tooManyUploads';
    case 'scan_pending':
      return 'scanPending';
    case 'scan_blocked':
      return 'scanBlocked';
    case 'forbidden':
    case '42501':
      return 'notAllowed';
    case '22023':
      return 'invalid';
    default:
      return 'generic';
  }
}

/** Starts the download in this tab (the link is sent as a download, so the page stays open). */
export function startAttachmentDownload(url: string): void {
  window.location.assign(url);
}
