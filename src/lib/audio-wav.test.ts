import { describe, expect, it } from 'vitest';
import { convertAudioBlobToWav, downmixToMono, encodeWavPcm16 } from './audio-wav';

const ascii = (view: DataView, offset: number, length: number) =>
  String.fromCharCode(...Array.from({ length }, (_, index) => view.getUint8(offset + index)));

describe('downmixToMono', () => {
  it('averages channels and trims to the shortest', () => {
    expect(Array.from(downmixToMono([new Float32Array([1, 0.5, 0.25]), new Float32Array([0, 0.5])]))).toEqual([0.5, 0.5]);
  });

  it('passes mono through and handles no channels', () => {
    const mono = new Float32Array([0.1]);
    expect(downmixToMono([mono])).toBe(mono);
    expect(downmixToMono([])).toHaveLength(0);
  });
});

describe('encodeWavPcm16', () => {
  it('writes a 16-bit mono PCM WAV header and clamps samples', () => {
    const view = new DataView(encodeWavPcm16(new Float32Array([0, 1, -1, 2]), 16000));

    expect(view.byteLength).toBe(44 + 8);
    expect(ascii(view, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(ascii(view, 8, 4)).toBe('WAVE');
    expect(ascii(view, 12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(view, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((index) => view.getInt16(44 + index * 2, true))).toEqual([0, 32767, -32768, 32767]);
  });
});

describe('convertAudioBlobToWav', () => {
  it('returns null when the browser has no offline audio decoder', async () => {
    expect(typeof OfflineAudioContext).toBe('undefined');
    await expect(convertAudioBlobToWav(new Blob(['webm'], { type: 'audio/webm' }))).resolves.toBeNull();
  });
});
