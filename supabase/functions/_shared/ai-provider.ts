// Chat / vision model provider for the AI Edge Functions. No Deno-only imports so Vitest can test it.
//
// Provider selection (Edge Function secrets):
//   AI_PROVIDER=azure    Azure OpenAI only: AZURE_OPENAI_ENDPOINT (resource endpoint, e.g.
//                        https://<resource>.openai.azure.com), AZURE_OPENAI_API_KEY and
//                        AZURE_OPENAI_DEPLOYMENT (deployment name; Global Standard or Provisioned alike).
//                        AZURE_OPENAI_REASONING_EFFORT (low|medium|high|xhigh) marks the deployment as a
//                        reasoning model: requests send that effort and never send temperature, which
//                        reasoning models reject. Leave it unset for gpt-4o.
//   AI_PROVIDER=openai   OpenAI public API only: OPENAI_API_KEY.
//   unset                Azure when all three Azure settings exist, otherwise OpenAI when OPENAI_API_KEY exists.
// An explicit AI_PROVIDER never falls back to the other provider, so a UAE deployment cannot silently
// send data to the public OpenAI API.

export type EnvReader = (name: string) => string | undefined;
export type AiProviderName = 'azure' | 'openai';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh';

const REASONING_EFFORTS: readonly ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh'];

export const OPENAI_CHAT_MODEL = 'gpt-4o';
const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export interface ChatModelConfig {
  provider: AiProviderName;
  /** Base URL of the OpenAI-compatible API (OpenAI `/v1` or the Azure OpenAI `/openai/v1` surface). */
  baseUrl: string;
  headers: Record<string, string>;
  /** Model name for OpenAI, deployment name for Azure OpenAI. */
  model: string;
  /** Set only for reasoning deployments; default effort for every request. */
  reasoningEffort?: ReasoningEffort;
}

const readReasoningEffort = (env: EnvReader): ReasoningEffort | undefined => {
  const value = env('AZURE_OPENAI_REASONING_EFFORT')?.trim().toLowerCase();
  if (!value) return undefined;
  if ((REASONING_EFFORTS as readonly string[]).includes(value)) return value as ReasoningEffort;
  throw new Error(`AZURE_OPENAI_REASONING_EFFORT must be one of ${REASONING_EFFORTS.join(', ')}.`);
};

export const resolveAiProvider = (
  env: EnvReader,
  available: Record<AiProviderName, boolean>
): AiProviderName | null => {
  const requested = env('AI_PROVIDER')?.trim().toLowerCase();
  if (requested === 'azure' || requested === 'openai') return available[requested] ? requested : null;
  if (requested) return null;
  if (available.azure) return 'azure';
  return available.openai ? 'openai' : null;
};

export const azureOpenAiBaseUrl = (endpoint: string): string => {
  const trimmed = endpoint.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/openai/v1') ? trimmed : `${trimmed}/openai/v1`;
};

export const readChatModelConfig = (env: EnvReader): ChatModelConfig | null => {
  const endpoint = env('AZURE_OPENAI_ENDPOINT')?.trim();
  const azureKey = env('AZURE_OPENAI_API_KEY')?.trim();
  const deployment = env('AZURE_OPENAI_DEPLOYMENT')?.trim();
  const openAiKey = env('OPENAI_API_KEY')?.trim();
  const provider = resolveAiProvider(env, {
    azure: Boolean(endpoint && azureKey && deployment),
    openai: Boolean(openAiKey),
  });

  if (provider === 'azure' && endpoint && azureKey && deployment) {
    const reasoningEffort = readReasoningEffort(env);
    return {
      provider,
      baseUrl: azureOpenAiBaseUrl(endpoint),
      headers: { 'api-key': azureKey },
      model: deployment,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    };
  }
  if (provider === 'openai' && openAiKey) {
    return { provider, baseUrl: OPENAI_BASE_URL, headers: { Authorization: `Bearer ${openAiKey}` }, model: OPENAI_CHAT_MODEL };
  }
  return null;
};

/** Value recorded in `model_used` columns. Azure reports the underlying model version, e.g. gpt-4o-2024-11-20. */
export const chatModelLabel = (config: ChatModelConfig, responseModel?: unknown): string => {
  if (config.provider === 'openai') return config.model;
  const model = typeof responseModel === 'string' && responseModel.trim() ? responseModel.trim() : config.model;
  return `azure-openai/${model}`;
};

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: 'request_failed' | 'content_filtered' | 'empty_response'
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  messages: ChatMessage[];
  /** Ignored for reasoning deployments. */
  temperature?: number;
  jsonResponse?: boolean;
  /** Overrides the deployment's default effort; ignored for non-reasoning deployments. */
  reasoningEffort?: ReasoningEffort;
}

export interface ChatCompletionResult {
  content: string | null;
  modelUsed: string;
}

interface RequestOptions {
  /** Prefix for error messages, e.g. "Clinical note generation". */
  errorLabel: string;
  fetchImpl?: typeof fetch;
}

const isContentFilterError = (status: number, body: string) => status === 400 && /content_filter/i.test(body);

const postJson = async (config: ChatModelConfig, path: string, body: unknown, options: RequestOptions) => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(`${config.baseUrl}${path}`, {
    method: 'POST',
    headers: { ...config.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const errorText = await response.text();
    if (isContentFilterError(response.status, errorText)) {
      throw new AiProviderError(
        `${options.errorLabel} was blocked by the AI provider content filter.`,
        response.status,
        'content_filtered'
      );
    }
    throw new AiProviderError(`${options.errorLabel} failed: ${errorText}`, response.status, 'request_failed');
  }
  return (await response.json()) as Record<string, unknown>;
};

export const buildChatCompletionBody = (config: ChatModelConfig, request: ChatCompletionRequest) => ({
  model: config.model,
  messages: request.messages,
  ...(config.reasoningEffort
    ? { reasoning_effort: request.reasoningEffort ?? config.reasoningEffort }
    : typeof request.temperature === 'number'
      ? { temperature: request.temperature }
      : {}),
  ...(request.jsonResponse ? { response_format: { type: 'json_object' } } : {}),
});

export const createChatCompletion = async (
  config: ChatModelConfig,
  request: ChatCompletionRequest,
  options: RequestOptions
): Promise<ChatCompletionResult> => {
  const completion = await postJson(config, '/chat/completions', buildChatCompletionBody(config, request), options);
  const choices = Array.isArray(completion.choices) ? completion.choices : [];
  const choice = (choices[0] ?? null) as { finish_reason?: unknown; message?: { content?: unknown } } | null;
  if (choice?.finish_reason === 'content_filter') {
    throw new AiProviderError(`${options.errorLabel} was blocked by the AI provider content filter.`, 200, 'content_filtered');
  }
  const content = choice?.message?.content;
  return {
    content: typeof content === 'string' ? content : null,
    modelUsed: chatModelLabel(config, completion.model),
  };
};

export type ResponseInputPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_file'; filename: string; file_data: string };

/** Responses API body. Health data must not be retained by the provider, so `store` is always false. */
export const buildResponseBody = (config: ChatModelConfig, content: ResponseInputPart[]) => ({
  model: config.model,
  input: [{ role: 'user', content }],
  store: false,
  ...(config.reasoningEffort ? { reasoning: { effort: config.reasoningEffort } } : {}),
});

export const extractResponseOutputText = (responseJson: Record<string, unknown>): string => {
  if (typeof responseJson.output_text === 'string') return responseJson.output_text;
  if (!Array.isArray(responseJson.output)) return '';
  return (responseJson.output as Array<{ content?: Array<{ text?: unknown }> }>)
    .flatMap((item) => item.content ?? [])
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .join('\n');
};

/** A Responses API reply the output filter cut off: `incomplete` with reason `content_filter`, or a failed `content_filter` error. */
const isFilteredResponse = (responseJson: Record<string, unknown>): boolean => {
  const incomplete = responseJson.incomplete_details as { reason?: unknown } | null | undefined;
  const failure = responseJson.error as { code?: unknown } | null | undefined;
  return incomplete?.reason === 'content_filter' || failure?.code === 'content_filter';
};

export const createResponseText = async (
  config: ChatModelConfig,
  content: ResponseInputPart[],
  options: RequestOptions
): Promise<{ text: string; modelUsed: string }> => {
  const responseJson = await postJson(config, '/responses', buildResponseBody(config, content), options);
  if (isFilteredResponse(responseJson)) {
    throw new AiProviderError(`${options.errorLabel} was blocked by the AI provider content filter.`, 200, 'content_filtered');
  }
  return { text: extractResponseOutputText(responseJson), modelUsed: chatModelLabel(config, responseJson.model) };
};

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
};

export const toDataUrl = (bytes: Uint8Array, mimeType: string): string => `data:${mimeType};base64,${bytesToBase64(bytes)}`;
