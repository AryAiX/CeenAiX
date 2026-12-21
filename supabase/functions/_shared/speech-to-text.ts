// Speech-to-text provider for consultation-scribe. No Deno-only imports so Vitest can test it.
//
// Provider selection follows AI_PROVIDER (see ai-provider.ts):
//   azure    Azure AI Speech: AZURE_SPEECH_KEY and AZURE_SPEECH_REGION (e.g. uaenorth). Optional:
//            AZURE_SPEECH_ENDPOINT   resource endpoint for batch transcription (default
//                                    https://<region>.api.cognitive.microsoft.com)
//            AZURE_SPEECH_LOCALES    candidate locales, comma separated (default en-US,ar-AE)
//            AZURE_SPEECH_BATCH_WAIT_MS  how long one request waits for batch jobs (default 40000)
//            SUPABASE_PUBLIC_URL     public API origin used for the signed audio URLs Azure downloads,
//                                    when SUPABASE_URL is an internal address (self-hosted stack)
//   openai   OpenAI Whisper: OPENAI_API_KEY.
//   unset    Azure when AZURE_SPEECH_KEY and AZURE_SPEECH_REGION exist, otherwise OpenAI.
import { resolveAiProvider, type EnvReader } from './ai-provider.ts';

export interface SpeechSegment {
  text: string;
  startMs: number;
  endMs: number;
  confidence: number;
  /** Diarization cluster from the speech service; null when the provider does not diarize. */
  speakerId: number | null;
}

export interface SpeechTranscript {
  text: string;
  /** BCP-47 locale (Azure) or language name (Whisper). */
  language: string | null;
  durationSeconds: number;
  segments: SpeechSegment[];
}

export interface AzureSpeechConfig {
  provider: 'azure';
  apiKey: string;
  region: string;
  batchBaseUrl: string;
  locales: string[];
  batchWaitMs: number;
}

export interface WhisperSpeechConfig {
  provider: 'openai';
  apiKey: string;
}

export type SpeechConfig = AzureSpeechConfig | WhisperSpeechConfig;

export const DEFAULT_AZURE_SPEECH_LOCALES = ['en-US', 'ar-AE'];
const DEFAULT_BATCH_WAIT_MS = 40_000;
const BCP47_LOCALE = /^[a-z]{2,3}-[A-Za-z]{2,4}$/;

export const parseSpeechLocales = (value: string | undefined): string[] => {
  const locales = (value ?? '')
    .split(',')
    .map((locale) => locale.trim())
    .filter((locale) => BCP47_LOCALE.test(locale));
  return locales.length > 0 ? Array.from(new Set(locales)) : DEFAULT_AZURE_SPEECH_LOCALES;
};

export const readSpeechConfig = (env: EnvReader): SpeechConfig | null => {
  const azureKey = env('AZURE_SPEECH_KEY')?.trim();
  const region = env('AZURE_SPEECH_REGION')?.trim().toLowerCase();
  const openAiKey = env('OPENAI_API_KEY')?.trim();
  const provider = resolveAiProvider(env, { azure: Boolean(azureKey && region), openai: Boolean(openAiKey) });

  if (provider === 'azure' && azureKey && region) {
    const endpoint = env('AZURE_SPEECH_ENDPOINT')?.trim().replace(/\/+$/, '');
    const waitMs = Number(env('AZURE_SPEECH_BATCH_WAIT_MS'));
    return {
      provider,
      apiKey: azureKey,
      region,
      batchBaseUrl: endpoint || `https://${region}.api.cognitive.microsoft.com`,
      locales: parseSpeechLocales(env('AZURE_SPEECH_LOCALES')),
      batchWaitMs: Number.isFinite(waitMs) && waitMs >= 0 ? waitMs : DEFAULT_BATCH_WAIT_MS,
    };
  }
  if (provider === 'openai' && openAiKey) {
    return { provider, apiKey: openAiKey };
  }
  return null;
};

/** Base value recorded in `consultation_transcripts.model_used`; the scribe appends its mode suffix. */
export const speechModelLabel = (config: SpeechConfig): string =>
  config.provider === 'azure' ? 'azure-speech-batch' : 'whisper-1';

export const liveSpeechModelLabel = (config: SpeechConfig): string =>
  config.provider === 'azure' ? 'azure-speech-short-audio' : 'whisper-1';

/** Points a Supabase Storage signed URL at the public API origin so an external service can download it. */
export const toPublicStorageUrl = (signedUrl: string, publicBaseUrl: string | null | undefined): string => {
  const base = publicBaseUrl?.trim().replace(/\/+$/, '');
  if (!base) return signedUrl;
  const signed = new URL(signedUrl);
  return `${base}${signed.pathname}${signed.search}`;
};

interface WhisperVerboseSegment {
  text?: string;
  start?: number;
  end?: number;
  avg_logprob?: number;
}

interface WhisperVerbosePayload {
  text?: string;
  language?: string;
  duration?: number;
  segments?: WhisperVerboseSegment[];
}

export const mapWhisperTranscript = (payload: WhisperVerbosePayload): SpeechTranscript => {
  const segments = (Array.isArray(payload.segments) ? payload.segments : [])
    .map((segment): SpeechSegment | null => {
      const text = typeof segment.text === 'string' ? segment.text.trim() : '';
      if (!text) return null;
      return {
        text,
        startMs: Math.round((segment.start ?? 0) * 1000),
        endMs: Math.round((segment.end ?? segment.start ?? 0) * 1000),
        confidence:
          typeof segment.avg_logprob === 'number' ? Math.max(0, Math.min(1, Math.exp(segment.avg_logprob))) : 1,
        speakerId: null,
      };
    })
    .filter((segment): segment is SpeechSegment => segment !== null);

  return {
    text: typeof payload.text === 'string' ? payload.text.trim() : '',
    language: typeof payload.language === 'string' && payload.language ? payload.language : null,
    durationSeconds: typeof payload.duration === 'number' ? Math.round(payload.duration) : 0,
    segments,
  };
};

export const transcribeWithWhisper = async (
  config: WhisperSpeechConfig,
  audio: Blob,
  fileName: string,
  errorLabel: string,
  fetchImpl: typeof fetch = fetch
): Promise<SpeechTranscript> => {
  const formData = new FormData();
  formData.append('model', 'whisper-1');
  formData.append('response_format', 'verbose_json');
  formData.append('file', audio, fileName);

  const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: formData,
  });
  if (!response.ok) {
    throw new Error(`${errorLabel} failed: ${await response.text()}`);
  }
  return mapWhisperTranscript((await response.json()) as WhisperVerbosePayload);
};
