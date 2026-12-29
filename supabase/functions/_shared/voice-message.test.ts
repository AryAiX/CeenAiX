import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { encodeWavPcm16 } from '../../../src/lib/audio-wav';
import { AI_DATA_CONSENT_VERSION } from './ai-consent';
import { answerVoiceMessage, isVoiceMessageWav, VOICE_MESSAGE_MAX_BYTES } from './voice-message';

const agreed = { user_metadata: { ai_data_consent_version: AI_DATA_CONSENT_VERSION, ai_data_consent_at: '2026-12-01' } };
const speech = { provider: 'azure', key: 'k', region: 'uaenorth', locales: ['en-US', 'ar-AE'], batchWaitMs: 0 } as never;
const wav = (seconds: number, rate = 16_000) => new Uint8Array(encodeWavPcm16(new Float32Array(seconds * rate), rate));
const heard = (text: string) =>
  vi.fn(async () =>
    Response.json({ RecognitionStatus: 'Success', DisplayText: text, NBest: [{ Confidence: 0.9, Display: text }] })
  );

describe('voice message to text (QA-644)', () => {
  it('returns only the text', async () => {
    const fetchImpl = heard('I have a headache.');
    const answer = await answerVoiceMessage({ user: agreed, speech, audio: wav(2), fetchImpl: fetchImpl as never });
    expect(answer).toEqual({ status: 200, body: { text: 'I have a headache.' } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('sends nothing to the speech service without sign-in, consent, Azure or a valid short recording', async () => {
    const fetchImpl = heard('x');
    const ask = async (change: object) =>
      (await answerVoiceMessage({ user: agreed, speech, audio: wav(1), fetchImpl: fetchImpl as never, ...change })).status;
    expect(await ask({ user: null })).toBe(401);
    expect(await ask({ user: { user_metadata: {} } })).toBe(403);
    expect(await ask({ speech: null })).toBe(503);
    expect(await ask({ speech: { provider: 'openai', apiKey: 'k' } })).toBe(503);
    expect(await ask({ audio: new Uint8Array(VOICE_MESSAGE_MAX_BYTES + 1) })).toBe(413);
    expect(await ask({ audio: new TextEncoder().encode('not audio, just some text that is long enough here') })).toBe(400);
    expect(await ask({ audio: wav(1, 48_000) })).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a full 60 second recording', () => {
    const audio = wav(60);
    expect(isVoiceMessageWav(audio)).toBe(true);
    expect(audio.length).toBeLessThanOrEqual(VOICE_MESSAGE_MAX_BYTES);
  });

  it('answers with a plain failure when the speech service fails, without its details', async () => {
    const fetchImpl = vi.fn(async () => new Response('secret detail', { status: 500 }));
    const answer = await answerVoiceMessage({ user: agreed, speech, audio: wav(1), fetchImpl: fetchImpl as never });
    expect(answer.status).toBe(502);
    expect(JSON.stringify(answer)).not.toContain('secret detail');
  });

  it('keeps nothing: the function has no storage, table or service key', () => {
    const code = readFileSync('supabase/functions/voice-to-text/index.ts', 'utf8');
    expect(code).not.toMatch(/SERVICE_ROLE|\.storage|\.from\(|\.rpc\(/);
  });
});
