import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertAudioBlobToWav } from './audio-wav';
import { supabase } from './supabase';
import { voiceMessageToText } from './voice-message';

vi.mock('./audio-wav', () => ({ convertAudioBlobToWav: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));

const invoke = vi.mocked(supabase.functions.invoke);
const recording = new Blob(['webm'], { type: 'audio/webm' });
const wav = new Blob(['wav'], { type: 'audio/wav' });

describe('voiceMessageToText (QA-644)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(convertAudioBlobToWav).mockResolvedValue(wav);
  });

  it('sends the converted recording and returns the text', async () => {
    invoke.mockResolvedValue({ data: { text: ' Hello. ' }, error: null } as never);
    await expect(voiceMessageToText(recording)).resolves.toBe('Hello.');
    expect(invoke).toHaveBeenCalledWith('voice-to-text', { body: wav });
  });

  it('sends nothing when the recording cannot be read', async () => {
    vi.mocked(convertAudioBlobToWav).mockResolvedValue(null);
    await expect(voiceMessageToText(recording)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('treats an error or an empty answer as a failure, not as silence', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: new Error('down') } as never);
    await expect(voiceMessageToText(recording)).rejects.toThrow('down');
    invoke.mockResolvedValueOnce({ data: null, error: null } as never);
    await expect(voiceMessageToText(recording)).rejects.toThrow();
  });
});
