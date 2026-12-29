// QA-644 (Q7, B-M05): one short voice message of a patient becomes text for the AI chat box.
// No Deno-only imports so Vitest can test it.
//
// Manager decision (Parnia, 24 Dec 2026): reuse Azure Speech, don't keep the audio, and the patient
// checks the text before sending. So this only answers with the text. Nothing is written to the
// database or storage, and neither the audio nor the text is logged.
import { AI_CONSENT_REQUIRED_CODE, AI_CONSENT_REQUIRED_MESSAGE, hasAiDataConsent } from './ai-consent.ts';
import { isWavAudio, transcribeShortAudio } from './azure-speech.ts';
import type { SpeechConfig } from './speech-to-text.ts';

export const VOICE_MESSAGE_MAX_SECONDS = 60;
const SAMPLE_RATE = 16_000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
/** 60 seconds of 16 kHz mono 16-bit audio, plus room for the WAV header. */
export const VOICE_MESSAGE_MAX_BYTES = VOICE_MESSAGE_MAX_SECONDS * BYTES_PER_SECOND + 1024;

/** Only what the app records: 16 kHz, mono, 16-bit PCM. */
export const isVoiceMessageWav = (bytes: Uint8Array): boolean => {
  if (bytes.length <= 44 || !isWavAudio(bytes)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === SAMPLE_RATE &&
    view.getUint16(34, true) === 16
  );
};

export interface VoiceMessageAnswer {
  status: number;
  body: { text: string } | { error: string; code: string };
}

const refuse = (status: number, code: string, error: string): VoiceMessageAnswer => ({ status, body: { error, code } });

export const answerVoiceMessage = async (input: {
  user: { user_metadata?: Record<string, unknown> | null } | null;
  speech: SpeechConfig | null;
  audio: Uint8Array;
  fetchImpl?: typeof fetch;
}): Promise<VoiceMessageAnswer> => {
  if (!input.user) return refuse(401, 'sign_in_required', 'Please sign in first.');
  if (!hasAiDataConsent(input.user)) return refuse(403, AI_CONSENT_REQUIRED_CODE, AI_CONSENT_REQUIRED_MESSAGE);
  // The consent text names Microsoft only, so the voice never goes to another provider.
  if (input.speech?.provider !== 'azure') return refuse(503, 'not_configured', 'Voice messages are not available.');
  if (input.audio.length > VOICE_MESSAGE_MAX_BYTES) return refuse(413, 'too_long', 'The recording is too long.');
  if (!isVoiceMessageWav(input.audio)) return refuse(400, 'invalid_audio', 'The recording could not be read.');
  try {
    const result = await transcribeShortAudio(
      input.speech,
      new Blob([input.audio as BlobPart], { type: 'audio/wav' }),
      input.fetchImpl
    );
    return { status: 200, body: { text: result.text } };
  } catch {
    return refuse(502, 'speech_failed', 'The recording could not be turned into text.');
  }
};
