import { FunctionsHttpError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractPreVisitQuestionnaire, invokeAiChat } from './ai';
import {
  AiChatReplyBlockedError,
  AiContentFilteredError,
  isAiChatReplyBlocked,
  isAiContentFilteredError,
  readContentFilteredBody,
} from './ai-content-filter';
import { extractSmartSuggestions, fetchLiveCues, generateClinicalNote } from './consultation-scribe';
import { supabase } from './supabase';

vi.mock('./supabase', () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    storage: { from: vi.fn() },
  },
}));

const invokeMock = vi.mocked(supabase.functions.invoke);

const httpError = (status: number, body: unknown) =>
  new FunctionsHttpError(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const blockedBody = (details: Record<string, unknown> = {}) => ({
  error: "The AI provider's content filter blocked this AI response. Nothing that was already saved has been lost.",
  code: 'content_filtered',
  ...details,
});

const failWith = (error: unknown) =>
  invokeMock.mockResolvedValueOnce({ data: null, error } as unknown as Awaited<ReturnType<typeof supabase.functions.invoke>>);

beforeEach(() => {
  invokeMock.mockReset();
});

describe('readContentFilteredBody', () => {
  it('returns the body of a content_filtered answer only', async () => {
    await expect(readContentFilteredBody(httpError(422, blockedBody({ task: 'suggestions' })))).resolves.toMatchObject({
      code: 'content_filtered',
      task: 'suggestions',
    });
    await expect(readContentFilteredBody(httpError(500, { error: 'boom' }))).resolves.toBeNull();
    await expect(readContentFilteredBody(new Error('content_filtered'))).resolves.toBeNull();
    await expect(
      readContentFilteredBody(new FunctionsHttpError(new Response('not json', { status: 422 })))
    ).resolves.toBeNull();
  });
});

describe('patient AI chat', () => {
  it('keeps the saved message and session when the reply is blocked', async () => {
    failWith(
      httpError(
        422,
        blockedBody({
          sessionId: 'session-1',
          userMessage: {
            id: 'msg-1',
            createdAt: '2026-12-21T10:00:00.000Z',
            attachments: [{ type: 'ai_reply_blocked', reason: 'content_filtered' }],
          },
        })
      )
    );

    const error = await invokeAiChat({ message: 'question' }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(AiChatReplyBlockedError);
    expect(isAiContentFilteredError(error)).toBe(true);
    expect((error as AiChatReplyBlockedError).turn).toEqual({
      sessionId: 'session-1',
      userMessage: {
        id: 'msg-1',
        createdAt: '2026-12-21T10:00:00.000Z',
        attachments: [{ type: 'ai_reply_blocked', reason: 'content_filtered' }],
      },
    });
  });

  it('recognises a blocked patient message by its marker', () => {
    expect(isAiChatReplyBlocked([{ type: 'ai_reply_blocked', reason: 'content_filtered' }])).toBe(true);
    expect(isAiChatReplyBlocked([])).toBe(false);
  });

  it('keeps the normal message for other failures', async () => {
    failWith(httpError(500, { error: 'Unknown AI chat failure.' }));
    const error = await invokeAiChat({ message: 'question' }).catch((failure: unknown) => failure);

    expect(error).not.toBeInstanceOf(AiContentFilteredError);
    expect((error as Error).message).toBe('Unknown AI chat failure.');
  });
});

describe('document analysis', () => {
  it('reports that AI analysis is unavailable for a blocked document', async () => {
    failWith(httpError(422, blockedBody({ task: 'extract_previsit_questionnaire' })));

    const error = await extractPreVisitQuestionnaire({ bucket: 'documents', path: 'doc/a.pdf', fileName: 'a.pdf' }).catch(
      (failure: unknown) => failure
    );

    expect(error).toBeInstanceOf(AiContentFilteredError);
    expect((error as Error).message).toBe(
      "AI analysis isn't available for this document because of Microsoft's content restrictions."
    );
  });
});

describe('consultation scribe', () => {
  it.each([
    ['generate_note', () => generateClinicalNote({ recordingId: 'rec-1' })],
    ['suggestions', () => extractSmartSuggestions({ recordingId: 'rec-1' })],
    ['live_cues', () => fetchLiveCues({ recordingId: 'rec-1', transcript: 'Doctor: hello there' })],
  ])('turns a blocked %s answer into an AiContentFilteredError, called once', async (task, call) => {
    failWith(httpError(422, blockedBody({ task })));

    await expect(call()).rejects.toBeInstanceOf(AiContentFilteredError);
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});
