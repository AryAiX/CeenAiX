import { FunctionsHttpError } from '@supabase/supabase-js';
import type { AiChatStoredAttachment } from './ai';

/** Code the AI Edge Functions return (HTTP 422) when Azure OpenAI's content filter blocks an AI output. */
export const AI_CONTENT_FILTERED_CODE = 'content_filtered';

export class AiContentFilteredError extends Error {
  readonly code = AI_CONTENT_FILTERED_CODE;

  constructor(message: string) {
    super(message);
    this.name = 'AiContentFilteredError';
  }
}

export const isAiContentFilteredError = (error: unknown): error is AiContentFilteredError =>
  error instanceof AiContentFilteredError;

export interface AiChatBlockedTurn {
  sessionId: string;
  userMessage: { id: string; createdAt: string; attachments: AiChatStoredAttachment[] };
}

/** The patient's message was saved, but the AI reply to it was blocked. */
export class AiChatReplyBlockedError extends AiContentFilteredError {
  constructor(
    message: string,
    readonly turn: AiChatBlockedTurn | null
  ) {
    super(message);
    this.name = 'AiChatReplyBlockedError';
  }
}

export const isAiChatReplyBlocked = (attachments: readonly AiChatStoredAttachment[]): boolean =>
  attachments.some((attachment) => attachment.type === 'ai_reply_blocked');

export const readBlockedChatTurn = (body: Record<string, unknown>): AiChatBlockedTurn | null => {
  const userMessage = body.userMessage as Record<string, unknown> | null | undefined;
  if (
    typeof body.sessionId !== 'string' ||
    !userMessage ||
    typeof userMessage.id !== 'string' ||
    typeof userMessage.createdAt !== 'string'
  ) {
    return null;
  }
  return {
    sessionId: body.sessionId,
    userMessage: {
      id: userMessage.id,
      createdAt: userMessage.createdAt,
      attachments: Array.isArray(userMessage.attachments) ? (userMessage.attachments as AiChatStoredAttachment[]) : [],
    },
  };
};

/** The JSON body of a `content_filtered` Edge Function answer, or null for any other failure. */
export async function readContentFilteredBody(error: unknown): Promise<Record<string, unknown> | null> {
  if (!(error instanceof FunctionsHttpError)) return null;
  try {
    const body: unknown = await error.context.clone().json();
    if (body && typeof body === 'object' && (body as { code?: unknown }).code === AI_CONTENT_FILTERED_CODE) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Not JSON: not a content-filter answer.
  }
  return null;
}
