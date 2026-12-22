import { describe, expect, it, vi } from 'vitest';
import {
  AI_CONTENT_FILTERED_CODE,
  AI_CONTENT_FILTERED_MESSAGE,
  AI_CONTENT_FILTERED_STATUS,
  AI_REPLY_BLOCKED_ATTACHMENT,
  contentFilteredBody,
  contentFilteredLogLine,
  historyForModel,
  isAiReplyBlocked,
  isContentFilteredError,
} from './ai-content-filter';
import {
  AiProviderError,
  createChatCompletion,
  createResponseText,
  readChatModelConfig,
  type ChatModelConfig,
} from './ai-provider';

const azureConfig = readChatModelConfig((name) =>
  ({
    AI_PROVIDER: 'azure',
    AZURE_OPENAI_ENDPOINT: 'https://oai-test.openai.azure.com/',
    AZURE_OPENAI_API_KEY: 'azure-key',
    AZURE_OPENAI_DEPLOYMENT: 'gpt-6.2-sol',
    AZURE_OPENAI_REASONING_EFFORT: 'medium',
  })[name]
) as ChatModelConfig;

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** What an Edge Function catch block does with a provider failure: the 422 answer, or null to rethrow. */
const mapFailure = (error: unknown) =>
  isContentFilteredError(error) ? { status: AI_CONTENT_FILTERED_STATUS, body: contentFilteredBody({ task: 'generate_note' }) } : null;

const captureFailure = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('Expected the provider call to fail.');
};

describe('content-filter mapping from provider to Edge Function answer', () => {
  it('maps a Chat Completions output blocked with finish_reason content_filter to a 422 content_filtered answer', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ model: 'gpt-6.2-sol', choices: [{ finish_reason: 'content_filter', message: { content: null } }] })
    );
    const error = await captureFailure(
      createChatCompletion(azureConfig, { messages: [] }, { errorLabel: 'Clinical note generation', fetchImpl })
    );

    expect(mapFailure(error)).toEqual({
      status: 422,
      body: { error: AI_CONTENT_FILTERED_MESSAGE, code: 'content_filtered', task: 'generate_note' },
    });
  });

  it('maps a Responses API output cut off as incomplete with reason content_filter', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        model: 'gpt-6.2-sol',
        status: 'incomplete',
        incomplete_details: { reason: 'content_filter' },
        output: [{ content: [{ type: 'output_text', text: '{"partial":' }] }],
      })
    );
    const error = await captureFailure(
      createResponseText(azureConfig, [{ type: 'input_text', text: 'x' }], { errorLabel: 'Questionnaire extraction', fetchImpl })
    );

    expect(error).toBeInstanceOf(AiProviderError);
    expect(mapFailure(error)?.status).toBe(422);
  });

  it('maps a Responses API failure whose error code is content_filter', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ status: 'failed', error: { code: 'content_filter', message: 'filtered' }, output: [] })
    );
    const error = await captureFailure(
      createResponseText(azureConfig, [{ type: 'input_text', text: 'x' }], { errorLabel: 'Patient memory extraction', fetchImpl })
    );

    expect(mapFailure(error)?.body.code).toBe(AI_CONTENT_FILTERED_CODE);
  });

  it('maps an HTTP 400 content_filter rejection from the Responses API', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"error":{"code":"content_filter","innererror":{"code":"ResponsibleAIPolicyViolation"}}}', { status: 400 })
    );
    const error = await captureFailure(
      createResponseText(azureConfig, [{ type: 'input_text', text: 'x' }], { errorLabel: 'Questionnaire extraction', fetchImpl })
    );

    expect(isContentFilteredError(error)).toBe(true);
  });

  it('leaves other provider failures to the normal error path', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{"code":"429"}}', { status: 429 }));
    const error = await captureFailure(
      createChatCompletion(azureConfig, { messages: [] }, { errorLabel: 'AI chat request', fetchImpl })
    );

    expect(mapFailure(error)).toBeNull();
    expect(isContentFilteredError(new Error('content_filter'))).toBe(false);
    expect(isContentFilteredError(new AiProviderError('x', 500, 'request_failed'))).toBe(false);
  });

  it('still returns normal Responses API text', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ status: 'completed', output_text: '{"ok":true}' }));
    await expect(
      createResponseText(azureConfig, [{ type: 'input_text', text: 'x' }], { errorLabel: 'x', fetchImpl })
    ).resolves.toMatchObject({ text: '{"ok":true}' });
  });
});

describe('contentFilteredLogLine', () => {
  it('logs only the event, function, task and ids', () => {
    expect(JSON.parse(contentFilteredLogLine('consultation-scribe', 'generate_note', { recordingId: 'rec-1' }))).toEqual({
      event: 'ai_content_filtered',
      function: 'consultation-scribe',
      task: 'generate_note',
      recordingId: 'rec-1',
    });
  });
});

describe('patient chat history after a blocked reply', () => {
  const blockedQuestion = { role: 'user', content: 'blocked question', attachments: [AI_REPLY_BLOCKED_ATTACHMENT] };

  it('recognises the blocked marker among other attachments', () => {
    expect(isAiReplyBlocked([{ type: 'uploaded_file' }, AI_REPLY_BLOCKED_ATTACHMENT])).toBe(true);
    expect(isAiReplyBlocked([{ type: 'uploaded_file' }])).toBe(false);
    expect(isAiReplyBlocked(null)).toBe(false);
  });

  it('keeps the blocked message out of what is sent back to the model', () => {
    const history = [
      { role: 'user', content: 'first', attachments: [] },
      { role: 'assistant', content: 'answer', attachments: [] },
      blockedQuestion,
      { role: 'user', content: 'next question', attachments: [] },
    ];

    expect(historyForModel(history).map((message) => message.content)).toEqual(['first', 'answer', 'next question']);
  });
});
