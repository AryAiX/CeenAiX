// How the AI Edge Functions answer when Azure OpenAI's content filter blocks an AI output. Microsoft
// did not approve turning the output filter off, so a high-severity rating still stops a response.
// Retrying sends the same content and is blocked the same way, so callers report it once and stop.
// No Deno-only imports so Vitest can test it.
import { AiProviderError } from './ai-provider.ts';

export const AI_CONTENT_FILTERED_CODE = 'content_filtered';
export const AI_CONTENT_FILTERED_STATUS = 422;
export const AI_CONTENT_FILTERED_MESSAGE =
  "The AI provider's content filter blocked this AI response. Nothing that was already saved has been lost.";

export const isContentFilteredError = (error: unknown): error is AiProviderError =>
  error instanceof AiProviderError && error.code === 'content_filtered';

export const contentFilteredBody = (details: Record<string, unknown> = {}) => ({
  error: AI_CONTENT_FILTERED_MESSAGE,
  code: AI_CONTENT_FILTERED_CODE,
  ...details,
});

/** One log line per block. Only ids and task names: never prompt, transcript or message text. */
export const contentFilteredLogLine = (
  fn: string,
  task: string,
  ids: Record<string, string | null | undefined> = {}
): string => JSON.stringify({ event: 'ai_content_filtered', function: fn, task, ...ids });

/** Stored on a patient chat message whose AI reply was blocked, so the message stays in the conversation. */
export const AI_REPLY_BLOCKED_ATTACHMENT = { type: 'ai_reply_blocked', reason: AI_CONTENT_FILTERED_CODE } as const;

export const isAiReplyBlocked = (attachments: unknown): boolean =>
  Array.isArray(attachments) &&
  attachments.some(
    (attachment) =>
      Boolean(attachment) &&
      typeof attachment === 'object' &&
      (attachment as { type?: unknown }).type === AI_REPLY_BLOCKED_ATTACHMENT.type
  );

/**
 * Chat history sent back to the model. A patient message whose reply was blocked is left out, so one
 * blocked message does not get every later turn in the same conversation blocked too.
 */
export const historyForModel = <T extends { role: string; attachments?: unknown }>(messages: readonly T[]): T[] =>
  messages.filter((message) => !(message.role === 'user' && isAiReplyBlocked(message.attachments)));
