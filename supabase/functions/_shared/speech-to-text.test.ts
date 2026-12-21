import { describe, expect, it, vi } from 'vitest';
import {
  liveSpeechModelLabel,
  mapWhisperTranscript,
  parseSpeechLocales,
  readSpeechConfig,
  speechModelLabel,
  toPublicStorageUrl,
  transcribeWithWhisper,
  type WhisperSpeechConfig,
} from './speech-to-text';

const reader = (env: Record<string, string>) => (name: string) => env[name];

describe('readSpeechConfig', () => {
  it('uses Azure Speech in its region with English and UAE Arabic by default', () => {
    expect(
      readSpeechConfig(reader({ AZURE_SPEECH_KEY: 'speech-key', AZURE_SPEECH_REGION: 'UAENorth', OPENAI_API_KEY: 'sk' }))
    ).toEqual({
      provider: 'azure',
      apiKey: 'speech-key',
      region: 'uaenorth',
      batchBaseUrl: 'https://uaenorth.api.cognitive.microsoft.com',
      locales: ['en-US', 'ar-AE'],
      batchWaitMs: 40_000,
    });
  });

  it('accepts a custom-domain endpoint, locales and batch wait', () => {
    const config = readSpeechConfig(
      reader({
        AZURE_SPEECH_KEY: 'speech-key',
        AZURE_SPEECH_REGION: 'uaenorth',
        AZURE_SPEECH_ENDPOINT: 'https://spch-test.cognitiveservices.azure.com/',
        AZURE_SPEECH_LOCALES: 'ar-AE, en-GB, nonsense',
        AZURE_SPEECH_BATCH_WAIT_MS: '0',
      })
    );
    expect(config).toMatchObject({
      batchBaseUrl: 'https://spch-test.cognitiveservices.azure.com',
      locales: ['ar-AE', 'en-GB'],
      batchWaitMs: 0,
    });
  });

  it('follows AI_PROVIDER without cross-provider fallback', () => {
    expect(readSpeechConfig(reader({ AI_PROVIDER: 'azure', OPENAI_API_KEY: 'sk' }))).toBeNull();
    expect(
      readSpeechConfig(reader({ AI_PROVIDER: 'openai', AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'uaenorth', OPENAI_API_KEY: 'sk' }))
    ).toEqual({ provider: 'openai', apiKey: 'sk' });
    expect(readSpeechConfig(reader({ AZURE_SPEECH_KEY: 'k' }))).toBeNull();
  });
});

describe('speech model labels', () => {
  it('names the provider that produced the transcript', () => {
    const azure = readSpeechConfig(reader({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'uaenorth' }));
    const whisper = readSpeechConfig(reader({ OPENAI_API_KEY: 'sk' }));
    expect(azure && speechModelLabel(azure)).toBe('azure-speech-batch');
    expect(azure && liveSpeechModelLabel(azure)).toBe('azure-speech-short-audio');
    expect(whisper && speechModelLabel(whisper)).toBe('whisper-1');
    expect(whisper && liveSpeechModelLabel(whisper)).toBe('whisper-1');
  });
});

describe('parseSpeechLocales', () => {
  it('falls back to the defaults when nothing valid is configured', () => {
    expect(parseSpeechLocales(undefined)).toEqual(['en-US', 'ar-AE']);
    expect(parseSpeechLocales(' , x')).toEqual(['en-US', 'ar-AE']);
    expect(parseSpeechLocales('ar-AE,ar-AE,en-US')).toEqual(['ar-AE', 'en-US']);
  });
});

describe('toPublicStorageUrl', () => {
  it('moves an internal signed URL onto the public API origin', () => {
    expect(
      toPublicStorageUrl(
        'http://kong:8000/storage/v1/object/sign/consultation-audio/doc/a.webm?token=abc',
        'https://api.uae.ceenaix.com/'
      )
    ).toBe('https://api.uae.ceenaix.com/storage/v1/object/sign/consultation-audio/doc/a.webm?token=abc');
  });

  it('keeps the signed URL when no public origin is configured', () => {
    const url = 'https://project.supabase.co/storage/v1/object/sign/a.webm?token=abc';
    expect(toPublicStorageUrl(url, null)).toBe(url);
  });
});

describe('Whisper mapping', () => {
  it('maps verbose segments without speaker clusters', () => {
    expect(
      mapWhisperTranscript({
        text: ' Hello doctor. ',
        language: 'english',
        duration: 12.4,
        segments: [
          { text: ' Hello doctor. ', start: 0.5, end: 2, avg_logprob: -0.1 },
          { text: '   ', start: 2, end: 3 },
        ],
      })
    ).toEqual({
      text: 'Hello doctor.',
      language: 'english',
      durationSeconds: 12,
      segments: [{ text: 'Hello doctor.', startMs: 500, endMs: 2000, confidence: Math.exp(-0.1), speakerId: null }],
    });
  });

  it('posts verbose_json requests to whisper-1', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ text: 'Hi', duration: 1 }), { status: 200 }));
    const config: WhisperSpeechConfig = { provider: 'openai', apiKey: 'sk' };
    const transcript = await transcribeWithWhisper(config, new Blob(['a']), 'chunk.wav', 'Live chunk transcription', fetchImpl);
    expect(transcript.text).toBe('Hi');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    const form = init?.body as FormData;
    expect(form.get('model')).toBe('whisper-1');
    expect(form.get('response_format')).toBe('verbose_json');

    fetchImpl.mockResolvedValueOnce(new Response('quota', { status: 429 }));
    await expect(transcribeWithWhisper(config, new Blob(['a']), 'chunk.wav', 'Live chunk transcription', fetchImpl)).rejects.toThrow(
      'Live chunk transcription failed: quota'
    );
  });
});
