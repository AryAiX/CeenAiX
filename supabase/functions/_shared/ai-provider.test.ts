import { describe, expect, it, vi } from 'vitest';
import {
  AiProviderError,
  azureOpenAiBaseUrl,
  buildChatCompletionBody,
  buildResponseBody,
  bytesToBase64,
  chatModelLabel,
  createChatCompletion,
  createResponseText,
  extractResponseOutputText,
  readChatModelConfig,
  toDataUrl,
  type ChatModelConfig,
} from './ai-provider';

const AZURE_ENV: Record<string, string> = {
  AZURE_OPENAI_ENDPOINT: 'https://oai-test.openai.azure.com/',
  AZURE_OPENAI_API_KEY: 'azure-key',
  AZURE_OPENAI_DEPLOYMENT: 'gpt-4o',
};
const reader = (env: Record<string, string>) => (name: string) => env[name];

const azureConfig = readChatModelConfig(reader(AZURE_ENV)) as ChatModelConfig;
const openAiConfig = readChatModelConfig(reader({ OPENAI_API_KEY: 'sk-test' })) as ChatModelConfig;

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('readChatModelConfig', () => {
  it('uses Azure OpenAI when all Azure settings exist, even if an OpenAI key is present', () => {
    expect(readChatModelConfig(reader({ ...AZURE_ENV, OPENAI_API_KEY: 'sk-test' }))).toEqual({
      provider: 'azure',
      baseUrl: 'https://oai-test.openai.azure.com/openai/v1',
      headers: { 'api-key': 'azure-key' },
      model: 'gpt-4o',
    });
  });

  it('falls back to OpenAI only when Azure is incomplete and no provider is forced', () => {
    const config = readChatModelConfig(
      reader({ AZURE_OPENAI_ENDPOINT: AZURE_ENV.AZURE_OPENAI_ENDPOINT, OPENAI_API_KEY: 'sk-test' })
    );
    expect(config).toEqual({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      headers: { Authorization: 'Bearer sk-test' },
      model: 'gpt-4o',
    });
  });

  it('never falls back to OpenAI when AI_PROVIDER=azure is incomplete', () => {
    expect(readChatModelConfig(reader({ AI_PROVIDER: 'azure', OPENAI_API_KEY: 'sk-test' }))).toBeNull();
  });

  it('honours AI_PROVIDER=openai as a rollback switch', () => {
    expect(readChatModelConfig(reader({ ...AZURE_ENV, AI_PROVIDER: 'OpenAI', OPENAI_API_KEY: 'sk-test' }))?.provider).toBe(
      'openai'
    );
  });

  it('is not configured for an unknown provider or no secrets', () => {
    expect(readChatModelConfig(reader({ ...AZURE_ENV, AI_PROVIDER: 'other' }))).toBeNull();
    expect(readChatModelConfig(reader({}))).toBeNull();
  });

  it('reads the reasoning effort of an Azure reasoning deployment', () => {
    expect(
      readChatModelConfig(reader({ ...AZURE_ENV, AZURE_OPENAI_DEPLOYMENT: 'gpt-6.2-sol', AZURE_OPENAI_REASONING_EFFORT: ' Medium ' }))
    ).toMatchObject({ provider: 'azure', model: 'gpt-6.2-sol', reasoningEffort: 'medium' });
    expect(readChatModelConfig(reader({ ...AZURE_ENV, AZURE_OPENAI_REASONING_EFFORT: '' }))).not.toHaveProperty('reasoningEffort');
  });

  it('rejects an unknown reasoning effort instead of guessing', () => {
    expect(() => readChatModelConfig(reader({ ...AZURE_ENV, AZURE_OPENAI_REASONING_EFFORT: 'none' }))).toThrow(
      'AZURE_OPENAI_REASONING_EFFORT must be one of low, medium, high, xhigh.'
    );
  });

  it('ignores the Azure reasoning effort on the OpenAI rollback path', () => {
    const config = readChatModelConfig(
      reader({ ...AZURE_ENV, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test', AZURE_OPENAI_REASONING_EFFORT: 'low' })
    );
    expect(config).not.toHaveProperty('reasoningEffort');
  });
});

describe('azureOpenAiBaseUrl', () => {
  it('appends the v1 surface once', () => {
    expect(azureOpenAiBaseUrl('https://x.openai.azure.com')).toBe('https://x.openai.azure.com/openai/v1');
    expect(azureOpenAiBaseUrl('https://x.cognitiveservices.azure.com/openai/v1/')).toBe(
      'https://x.cognitiveservices.azure.com/openai/v1'
    );
  });
});

describe('chatModelLabel', () => {
  it('records the Azure model version reported by the service', () => {
    expect(chatModelLabel(azureConfig, 'gpt-4o-2024-11-20')).toBe('azure-openai/gpt-4o-2024-11-20');
    expect(chatModelLabel(azureConfig, undefined)).toBe('azure-openai/gpt-4o');
  });

  it('keeps the historical OpenAI value', () => {
    expect(chatModelLabel(openAiConfig, 'gpt-4o-2024-08-06')).toBe('gpt-4o');
  });
});

describe('createChatCompletion', () => {
  it('posts an OpenAI-compatible JSON-mode request to the Azure deployment', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ model: 'gpt-4o-2024-11-20', choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] })
    );

    const result = await createChatCompletion(
      azureConfig,
      { temperature: 0.2, jsonResponse: true, messages: [{ role: 'user', content: 'Return JSON' }] },
      { errorLabel: 'Clinical note generation', fetchImpl }
    );

    expect(result).toEqual({ content: '{"ok":true}', modelUsed: 'azure-openai/gpt-4o-2024-11-20' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://oai-test.openai.azure.com/openai/v1/chat/completions');
    expect(init?.headers).toEqual({ 'api-key': 'azure-key', 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'Return JSON' }],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    });
  });

  it('omits optional parameters that were not requested', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'hi' } }] }));
    await createChatCompletion(openAiConfig, { messages: [{ role: 'user', content: 'hi' }] }, { errorLabel: 'x', fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.openai.com/v1/chat/completions');
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
    });
  });

  it('sends a reasoning effort instead of temperature to reasoning deployments', () => {
    const reasoningConfig: ChatModelConfig = { ...azureConfig, model: 'gpt-6.2-sol', reasoningEffort: 'low' };
    const request = { temperature: 0.2, jsonResponse: true, messages: [{ role: 'user' as const, content: 'Return JSON' }] };

    expect(buildChatCompletionBody(reasoningConfig, request)).toEqual({
      model: 'gpt-6.2-sol',
      messages: [{ role: 'user', content: 'Return JSON' }],
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
    });
    expect(buildChatCompletionBody(reasoningConfig, { ...request, reasoningEffort: 'medium' })).toMatchObject({
      reasoning_effort: 'medium',
    });
    expect(buildChatCompletionBody(azureConfig, { ...request, reasoningEffort: 'medium' })).toEqual({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'Return JSON' }],
      temperature: 0.2,
      response_format: { type: 'json_object' },
    });
  });

  it('labels provider failures with the calling task', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"error":{"code":"DeploymentNotFound"}}', { status: 404 }));
    await expect(
      createChatCompletion(azureConfig, { messages: [] }, { errorLabel: 'Live cue generation', fetchImpl })
    ).rejects.toMatchObject({
      message: 'Live cue generation failed: {"error":{"code":"DeploymentNotFound"}}',
      status: 404,
      code: 'request_failed',
    });
  });

  it('reports Azure content filtering on the prompt and on the completion', async () => {
    const promptFiltered = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{"error":{"code":"content_filter","message":"filtered"}}', { status: 400 }));
    await expect(
      createChatCompletion(azureConfig, { messages: [] }, { errorLabel: 'AI chat request', fetchImpl: promptFiltered })
    ).rejects.toMatchObject({ code: 'content_filtered', message: 'AI chat request was blocked by the AI provider content filter.' });

    const completionFiltered = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }));
    const error = await createChatCompletion(
      azureConfig,
      { messages: [] },
      { errorLabel: 'AI chat request', fetchImpl: completionFiltered }
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).code).toBe('content_filtered');
  });

  it('returns null content when the provider sends none', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ choices: [] }));
    const result = await createChatCompletion(azureConfig, { messages: [] }, { errorLabel: 'x', fetchImpl });
    expect(result.content).toBeNull();
  });
});

describe('Responses API helpers', () => {
  it('never lets the provider store health data', () => {
    expect(buildResponseBody(azureConfig, [{ type: 'input_text', text: 'hi' }])).toEqual({
      model: 'gpt-4o',
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }],
      store: false,
    });
  });

  it('passes the reasoning effort to Responses for reasoning deployments', () => {
    expect(buildResponseBody({ ...azureConfig, model: 'gpt-6.2-sol', reasoningEffort: 'high' }, [])).toEqual({
      model: 'gpt-6.2-sol',
      input: [{ role: 'user', content: [] }],
      store: false,
      reasoning: { effort: 'high' },
    });
  });

  it('sends PDFs inline instead of through the Files API', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ model: 'gpt-4o-2024-11-20', output: [{ content: [{ type: 'output_text', text: '{"title":"Intake"}' }] }] })
    );
    const pdf = toDataUrl(new TextEncoder().encode('%PDF-1.4'), 'application/pdf');

    const result = await createResponseText(
      azureConfig,
      [
        { type: 'input_file', filename: 'intake.pdf', file_data: pdf },
        { type: 'input_text', text: 'Extract' },
      ],
      { errorLabel: 'Questionnaire extraction', fetchImpl }
    );

    expect(result).toEqual({ text: '{"title":"Intake"}', modelUsed: 'azure-openai/gpt-4o-2024-11-20' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://oai-test.openai.azure.com/openai/v1/responses');
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.input[0].content[0]).toEqual({
      type: 'input_file',
      filename: 'intake.pdf',
      file_data: 'data:application/pdf;base64,JVBERi0xLjQ=',
    });
  });

  it('reads output_text or joins output content', () => {
    expect(extractResponseOutputText({ output_text: 'direct' })).toBe('direct');
    expect(
      extractResponseOutputText({ output: [{ content: [{ text: 'a' }, { text: 'b' }] }, { content: [{ text: 'c' }] }] })
    ).toBe('a\nb\nc');
    expect(extractResponseOutputText({})).toBe('');
  });
});

describe('bytesToBase64', () => {
  it('encodes large buffers in chunks', () => {
    const bytes = new Uint8Array(100_000).map((_, index) => index % 256);
    expect(atob(bytesToBase64(bytes)).length).toBe(100_000);
    expect(bytesToBase64(new TextEncoder().encode('CeenAiX'))).toBe('Q2VlbkFpWA==');
  });
});
