// Azure AI Speech REST clients for consultation-scribe. No Deno-only imports so Vitest can test it.
//
// Fast transcription (and LLM Speech / MAI-Transcribe, which use the same API) is not offered in
// uaenorth, so recordings use batch transcription (asynchronous, diarization + language
// identification) and live chunks use the real-time short-audio REST API, which accepts at most
// 60 seconds of WAV/PCM or OGG/Opus audio and one locale per request.
import type { AzureSpeechConfig, SpeechSegment, SpeechTranscript } from './speech-to-text.ts';

export const AZURE_SPEECH_BATCH_API_VERSION = '2024-11-15';
const BATCH_TIME_TO_LIVE_HOURS = 6;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isAzureBatchJobId = (value: unknown): value is string => typeof value === 'string' && JOB_ID.test(value);

const keyHeader = (config: AzureSpeechConfig) => ({ 'Ocp-Apim-Subscription-Key': config.apiKey });

const batchUrl = (config: AzureSpeechConfig, suffix = '') =>
  `${config.batchBaseUrl}/speechtotext/transcriptions${suffix}?api-version=${AZURE_SPEECH_BATCH_API_VERSION}`;

export interface BatchTranscriptionRequest {
  audioUrl: string;
  diarize: boolean;
  displayName: string;
}

export const buildBatchTranscriptionBody = (config: AzureSpeechConfig, request: BatchTranscriptionRequest) => ({
  contentUrls: [request.audioUrl],
  locale: config.locales[0],
  displayName: request.displayName,
  properties: {
    profanityFilterMode: 'None',
    punctuationMode: 'DictatedAndAutomatic',
    wordLevelTimestampsEnabled: false,
    timeToLiveHours: BATCH_TIME_TO_LIVE_HOURS,
    ...(request.diarize ? { diarization: { enabled: true, maxSpeakers: 2 } } : {}),
    // Single mode picks one locale per recording. Continuous (per-phrase) identification was
    // measurably worse on code-switched Arabic-English audio: Arabic phrases misdetected as English
    // came back as romanised gibberish, while the ar-AE model keeps embedded English terms intact.
    ...(config.locales.length > 1 ? { languageIdentification: { candidateLocales: config.locales, mode: 'Single' } } : {}),
  },
});

export const submitBatchTranscription = async (
  config: AzureSpeechConfig,
  request: BatchTranscriptionRequest,
  fetchImpl: typeof fetch = fetch
): Promise<string> => {
  const response = await fetchImpl(batchUrl(config, ':submit'), {
    method: 'POST',
    headers: { ...keyHeader(config), 'Content-Type': 'application/json' },
    body: JSON.stringify(buildBatchTranscriptionBody(config, request)),
  });
  if (!response.ok) {
    throw new Error(`Azure Speech batch submission failed: ${await response.text()}`);
  }
  const job = (await response.json()) as { self?: unknown };
  const id = typeof job.self === 'string' ? new URL(job.self).pathname.split('/').pop() : null;
  if (!isAzureBatchJobId(id)) {
    throw new Error('Azure Speech batch submission returned no job id.');
  }
  return id;
};

export type BatchJobStatus = { status: 'running' } | { status: 'succeeded' } | { status: 'failed'; error: string };

export const getBatchTranscriptionStatus = async (
  config: AzureSpeechConfig,
  jobId: string,
  fetchImpl: typeof fetch = fetch
): Promise<BatchJobStatus> => {
  const response = await fetchImpl(batchUrl(config, `/${jobId}`), { headers: keyHeader(config) });
  if (response.status === 404) {
    return { status: 'failed', error: 'The Azure Speech transcription job no longer exists.' };
  }
  if (!response.ok) {
    throw new Error(`Azure Speech batch status check failed: ${await response.text()}`);
  }
  const job = (await response.json()) as { status?: unknown; properties?: { error?: { message?: unknown } } };
  if (job.status === 'Succeeded') return { status: 'succeeded' };
  if (job.status === 'Failed') {
    const message = job.properties?.error?.message;
    return { status: 'failed', error: typeof message === 'string' ? message : 'Azure Speech transcription failed.' };
  }
  return { status: 'running' };
};

interface BatchRecognizedPhrase {
  recognitionStatus?: string;
  channel?: number;
  speaker?: number;
  offsetMilliseconds?: number;
  durationMilliseconds?: number;
  locale?: string;
  nBest?: Array<{ confidence?: number; display?: string }>;
}

interface BatchTranscriptionResult {
  durationMilliseconds?: number;
  combinedRecognizedPhrases?: Array<{ display?: string }>;
  recognizedPhrases?: BatchRecognizedPhrase[];
}

export const mapBatchTranscriptionResult = (result: BatchTranscriptionResult): SpeechTranscript => {
  const localeDurations = new Map<string, number>();
  const segments = (Array.isArray(result.recognizedPhrases) ? result.recognizedPhrases : [])
    .filter((phrase) => !phrase.recognitionStatus || phrase.recognitionStatus === 'Success')
    .map((phrase): SpeechSegment | null => {
      const best = phrase.nBest?.[0];
      const text = typeof best?.display === 'string' ? best.display.trim() : '';
      if (!text) return null;
      const startMs = Math.round(phrase.offsetMilliseconds ?? 0);
      const endMs = startMs + Math.round(phrase.durationMilliseconds ?? 0);
      if (phrase.locale) {
        localeDurations.set(phrase.locale, (localeDurations.get(phrase.locale) ?? 0) + (endMs - startMs));
      }
      return {
        text,
        startMs,
        endMs,
        confidence: typeof best?.confidence === 'number' ? Math.max(0, Math.min(1, best.confidence)) : 1,
        speakerId: typeof phrase.speaker === 'number' ? phrase.speaker : null,
      };
    })
    .filter((segment): segment is SpeechSegment => segment !== null)
    .sort((left, right) => left.startMs - right.startMs);

  const combined = (result.combinedRecognizedPhrases ?? [])
    .map((phrase) => (typeof phrase.display === 'string' ? phrase.display.trim() : ''))
    .filter(Boolean)
    .join(' ');
  const language = [...localeDurations.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
  const durationMs =
    typeof result.durationMilliseconds === 'number'
      ? result.durationMilliseconds
      : Math.max(0, ...segments.map((segment) => segment.endMs));

  return {
    text: combined || segments.map((segment) => segment.text).join(' '),
    language,
    durationSeconds: Math.round(durationMs / 1000),
    segments,
  };
};

export const fetchBatchTranscriptionResult = async (
  config: AzureSpeechConfig,
  jobId: string,
  fetchImpl: typeof fetch = fetch
): Promise<SpeechTranscript> => {
  const filesResponse = await fetchImpl(batchUrl(config, `/${jobId}/files`), { headers: keyHeader(config) });
  if (!filesResponse.ok) {
    throw new Error(`Azure Speech batch result listing failed: ${await filesResponse.text()}`);
  }
  const files = (await filesResponse.json()) as { values?: Array<{ kind?: string; links?: { contentUrl?: string } }> };
  const contentUrl = files.values?.find((file) => file.kind === 'Transcription')?.links?.contentUrl;
  if (!contentUrl) {
    throw new Error('Azure Speech batch job finished without a transcription file.');
  }
  // contentUrl is a pre-signed Azure Storage URL; it must not receive the Speech key.
  const resultResponse = await fetchImpl(contentUrl);
  if (!resultResponse.ok) {
    throw new Error(`Azure Speech batch result download failed: ${resultResponse.status}`);
  }
  return mapBatchTranscriptionResult((await resultResponse.json()) as BatchTranscriptionResult);
};

export const deleteBatchTranscription = async (
  config: AzureSpeechConfig,
  jobId: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> => {
  await fetchImpl(batchUrl(config, `/${jobId}`), { method: 'DELETE', headers: keyHeader(config) });
};

const asciiAt = (bytes: Uint8Array, offset: number, length: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

export const isWavAudio = (bytes: Uint8Array): boolean =>
  bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WAVE';

export interface ShortAudioResult {
  text: string;
  language: string | null;
  confidence: number;
}

interface ShortAudioPayload {
  RecognitionStatus?: string;
  DisplayText?: string;
  NBest?: Array<{ Confidence?: number; Display?: string }>;
}

export const mapShortAudioResult = (payload: ShortAudioPayload, locale: string): ShortAudioResult | null => {
  if (payload.RecognitionStatus !== 'Success') return null;
  const best = payload.NBest?.[0];
  const text = (typeof best?.Display === 'string' ? best.Display : payload.DisplayText ?? '').trim();
  if (!text) return null;
  return { text, language: locale, confidence: typeof best?.Confidence === 'number' ? best.Confidence : 0 };
};

const ARABIC_SCRIPT = /[\u0600-\u06FF]/;

/**
 * Arabic models transcribe purely English speech as unpunctuated Latin text with high confidence,
 * which would beat the better en-US result, so they only count when they return Arabic script.
 */
const writtenInLocaleScript = (result: ShortAudioResult): boolean =>
  !result.language?.toLowerCase().startsWith('ar') || ARABIC_SCRIPT.test(result.text);

/** The short-audio API takes one locale, so each candidate is recognised in parallel and the most confident plausible result wins. */
export const transcribeShortAudio = async (
  config: AzureSpeechConfig,
  wavAudio: Blob,
  fetchImpl: typeof fetch = fetch
): Promise<ShortAudioResult> => {
  const results = await Promise.all(
    config.locales.map(async (locale) => {
      const url = new URL(
        `https://${config.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1`
      );
      url.searchParams.set('language', locale);
      url.searchParams.set('format', 'detailed');
      url.searchParams.set('profanity', 'raw');
      const response = await fetchImpl(url.toString(), {
        method: 'POST',
        headers: { ...keyHeader(config), 'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000' },
        body: wavAudio,
      });
      if (!response.ok) {
        throw new Error(`Azure Speech live transcription failed: ${await response.text()}`);
      }
      return mapShortAudioResult((await response.json()) as ShortAudioPayload, locale);
    })
  );
  const best = results
    .filter((result): result is ShortAudioResult => result !== null)
    .sort(
      (left, right) =>
        Number(writtenInLocaleScript(right)) - Number(writtenInLocaleScript(left)) || right.confidence - left.confidence
    )[0];
  return best ?? { text: '', language: null, confidence: 0 };
};
