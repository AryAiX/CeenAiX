import { describe, expect, it, vi } from 'vitest';
import {
  buildBatchTranscriptionBody,
  deleteBatchTranscription,
  fetchBatchTranscriptionResult,
  getBatchTranscriptionStatus,
  isAzureBatchJobId,
  isWavAudio,
  mapBatchTranscriptionResult,
  mapShortAudioResult,
  submitBatchTranscription,
  transcribeShortAudio,
} from './azure-speech';
import type { AzureSpeechConfig } from './speech-to-text';

const config: AzureSpeechConfig = {
  provider: 'azure',
  apiKey: 'speech-key',
  region: 'uaenorth',
  batchBaseUrl: 'https://spch-test.cognitiveservices.azure.com',
  locales: ['en-US', 'ar-AE'],
  batchWaitMs: 0,
};
const JOB_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const jobUrl = (suffix = '') =>
  `https://spch-test.cognitiveservices.azure.com/speechtotext/transcriptions/${JOB_ID}${suffix}?api-version=2024-11-15`;

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// Trimmed from a real uaenorth batch result for the synthetic mixed Arabic-English consultation.
const BATCH_RESULT = {
  durationMilliseconds: 58400,
  combinedRecognizedPhrases: [{ channel: 0, display: 'Not necessarily. الحمد لله دكتور.' }],
  recognizedPhrases: [
    {
      recognitionStatus: 'Success',
      channel: 0,
      speaker: 2,
      offsetMilliseconds: 6110,
      durationMilliseconds: 5560,
      locale: 'ar-AE',
      nBest: [{ confidence: 0.88213384, display: 'الحمد لله دكتور. بس عندي stomach pain من يومين.' }],
    },
    {
      recognitionStatus: 'Success',
      channel: 0,
      speaker: 1,
      offsetMilliseconds: 500,
      durationMilliseconds: 4200,
      locale: 'ar-AE',
      nBest: [{ confidence: 0.89, display: 'Marhaba, كيف حالك اليوم؟ What seems to be the problem.' }],
    },
    {
      recognitionStatus: 'NoMatch',
      channel: 0,
      speaker: 1,
      offsetMilliseconds: 12000,
      durationMilliseconds: 800,
      nBest: [],
    },
    {
      recognitionStatus: 'Success',
      channel: 0,
      speaker: 1,
      offsetMilliseconds: 50500,
      durationMilliseconds: 1000,
      locale: 'en-US',
      nBest: [{ confidence: 0.91, display: 'Not necessarily.' }],
    },
  ],
};

describe('buildBatchTranscriptionBody', () => {
  it('requests diarization and single-locale identification for mixed consultation audio', () => {
    expect(
      buildBatchTranscriptionBody(config, { audioUrl: 'https://api/x.webm?token=t', diarize: true, displayName: 'ceenaix-r1-mixed' })
    ).toEqual({
      contentUrls: ['https://api/x.webm?token=t'],
      locale: 'en-US',
      displayName: 'ceenaix-r1-mixed',
      properties: {
        profanityFilterMode: 'None',
        punctuationMode: 'DictatedAndAutomatic',
        wordLevelTimestampsEnabled: false,
        timeToLiveHours: 6,
        diarization: { enabled: true, maxSpeakers: 2 },
        languageIdentification: { candidateLocales: ['en-US', 'ar-AE'], mode: 'Single' },
      },
    });
  });

  it('skips diarization for single-speaker channels and identification for one locale', () => {
    const body = buildBatchTranscriptionBody(
      { ...config, locales: ['ar-AE'] },
      { audioUrl: 'u', diarize: false, displayName: 'd' }
    );
    expect(body.locale).toBe('ar-AE');
    expect(body.properties).not.toHaveProperty('diarization');
    expect(body.properties).not.toHaveProperty('languageIdentification');
  });
});

describe('batch job lifecycle', () => {
  it('submits with the Speech key and returns the job id', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ self: jobUrl(), status: 'NotStarted' }, 201));
    await expect(submitBatchTranscription(config, { audioUrl: 'u', diarize: true, displayName: 'd' }, fetchImpl)).resolves.toBe(JOB_ID);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://spch-test.cognitiveservices.azure.com/speechtotext/transcriptions:submit?api-version=2024-11-15');
    expect(init?.headers).toEqual({ 'Ocp-Apim-Subscription-Key': 'speech-key', 'Content-Type': 'application/json' });
  });

  it('rejects submissions without a usable job id', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ self: 'https://evil.example/x' }, 201));
    await expect(submitBatchTranscription(config, { audioUrl: 'u', diarize: true, displayName: 'd' }, fetchImpl)).rejects.toThrow(
      'no job id'
    );
    fetchImpl.mockResolvedValueOnce(new Response('InvalidRequest', { status: 400 }));
    await expect(submitBatchTranscription(config, { audioUrl: 'u', diarize: true, displayName: 'd' }, fetchImpl)).rejects.toThrow(
      'Azure Speech batch submission failed: InvalidRequest'
    );
  });

  it('maps job states', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    fetchImpl.mockResolvedValueOnce(jsonResponse({ status: 'Running' }));
    await expect(getBatchTranscriptionStatus(config, JOB_ID, fetchImpl)).resolves.toEqual({ status: 'running' });
    expect(fetchImpl.mock.calls[0][0]).toBe(jobUrl());
    fetchImpl.mockResolvedValueOnce(jsonResponse({ status: 'Succeeded' }));
    await expect(getBatchTranscriptionStatus(config, JOB_ID, fetchImpl)).resolves.toEqual({ status: 'succeeded' });
    fetchImpl.mockResolvedValueOnce(jsonResponse({ status: 'Failed', properties: { error: { message: 'Bad audio' } } }));
    await expect(getBatchTranscriptionStatus(config, JOB_ID, fetchImpl)).resolves.toEqual({ status: 'failed', error: 'Bad audio' });
    fetchImpl.mockResolvedValueOnce(new Response('', { status: 404 }));
    await expect(getBatchTranscriptionStatus(config, JOB_ID, fetchImpl)).resolves.toMatchObject({ status: 'failed' });
  });

  it('downloads the transcription file without sending the Speech key to storage', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          values: [
            { kind: 'TranscriptionReport', links: { contentUrl: 'https://blob/report' } },
            { kind: 'Transcription', links: { contentUrl: 'https://blob/result?sig=abc' } },
          ],
        })
      )
      .mockResolvedValueOnce(jsonResponse(BATCH_RESULT));

    const transcript = await fetchBatchTranscriptionResult(config, JOB_ID, fetchImpl);
    expect(transcript.segments).toHaveLength(3);
    expect(fetchImpl.mock.calls[0][0]).toBe(jobUrl('/files'));
    expect(fetchImpl.mock.calls[1]).toEqual(['https://blob/result?sig=abc']);
  });

  it('deletes finished jobs', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await deleteBatchTranscription(config, JOB_ID, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(jobUrl(), { method: 'DELETE', headers: { 'Ocp-Apim-Subscription-Key': 'speech-key' } });
  });

  it('only accepts UUID job ids', () => {
    expect(isAzureBatchJobId(JOB_ID)).toBe(true);
    expect(isAzureBatchJobId('../../other')).toBe(false);
    expect(isAzureBatchJobId(42)).toBe(false);
  });
});

describe('mapBatchTranscriptionResult', () => {
  it('orders recognised phrases, keeps diarization clusters and picks the dominant locale', () => {
    expect(mapBatchTranscriptionResult(BATCH_RESULT)).toEqual({
      text: 'Not necessarily. الحمد لله دكتور.',
      language: 'ar-AE',
      durationSeconds: 58,
      segments: [
        {
          text: 'Marhaba, كيف حالك اليوم؟ What seems to be the problem.',
          startMs: 500,
          endMs: 4700,
          confidence: 0.89,
          speakerId: 1,
        },
        { text: 'الحمد لله دكتور. بس عندي stomach pain من يومين.', startMs: 6110, endMs: 11670, confidence: 0.88213384, speakerId: 2 },
        { text: 'Not necessarily.', startMs: 50500, endMs: 51500, confidence: 0.91, speakerId: 1 },
      ],
    });
  });

  it('handles results without diarization or combined text', () => {
    const transcript = mapBatchTranscriptionResult({
      recognizedPhrases: [{ offsetMilliseconds: 0, durationMilliseconds: 2000, nBest: [{ display: 'Hello.' }] }],
    });
    expect(transcript).toEqual({
      text: 'Hello.',
      language: null,
      durationSeconds: 2,
      segments: [{ text: 'Hello.', startMs: 0, endMs: 2000, confidence: 1, speakerId: null }],
    });
  });
});

describe('short-audio live transcription', () => {
  const wav = new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69])], { type: 'audio/wav' });

  it('recognises each candidate locale and keeps the most confident result', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      return url.searchParams.get('language') === 'ar-AE'
        ? jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.92, Display: 'كان 160/100.' }] })
        : jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.41, Display: 'Can 160 over 100.' }] });
    });

    await expect(transcribeShortAudio(config, wav, fetchImpl)).resolves.toEqual({
      text: 'كان 160/100.',
      language: 'ar-AE',
      confidence: 0.92,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(
      'https://uaenorth.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed&profanity=raw'
    );
    expect(init?.headers).toEqual({
      'Ocp-Apim-Subscription-Key': 'speech-key',
      'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
    });
  });

  it('prefers en-US when the Arabic model hears English and returns Latin text', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      new URL(String(input)).searchParams.get('language') === 'ar-AE'
        ? jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.89, Display: 'Well i need antibiotics.' }] })
        : jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.32, Display: 'CRP. OK, well I need antibiotics.' }] })
    );
    await expect(transcribeShortAudio(config, wav, fetchImpl)).resolves.toEqual({
      text: 'CRP. OK, well I need antibiotics.',
      language: 'en-US',
      confidence: 0.32,
    });
  });

  it('keeps Arabic results that mix in English terms', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      new URL(String(input)).searchParams.get('language') === 'ar-AE'
        ? jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.9, Display: 'And allergies عندك حساسية؟' }] })
        : jsonResponse({ RecognitionStatus: 'Success', NBest: [{ Confidence: 0.06, Display: 'An allergias I am deka hassea' }] })
    );
    await expect(transcribeShortAudio(config, wav, fetchImpl)).resolves.toMatchObject({ language: 'ar-AE' });
  });

  it('returns empty text for silence', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse({ RecognitionStatus: 'InitialSilenceTimeout' }));
    await expect(transcribeShortAudio(config, wav, fetchImpl)).resolves.toEqual({ text: '', language: null, confidence: 0 });
  });

  it('maps detailed and simple payloads', () => {
    expect(mapShortAudioResult({ RecognitionStatus: 'Success', DisplayText: ' Hi. ' }, 'en-US')).toEqual({
      text: 'Hi.',
      language: 'en-US',
      confidence: 0,
    });
    expect(mapShortAudioResult({ RecognitionStatus: 'NoMatch' }, 'en-US')).toBeNull();
  });

  it('detects WAV headers', () => {
    expect(isWavAudio(new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 87, 65, 86, 69]))).toBe(true);
    expect(isWavAudio(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    expect(isWavAudio(new Uint8Array([82, 73]))).toBe(false);
  });
});
