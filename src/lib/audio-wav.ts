const LIVE_TRANSCRIPTION_SAMPLE_RATE = 16000;

export function downmixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = Math.min(...channels.map((channel) => channel.length));
  const mono = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[index];
    mono[index] = sum / channels.length;
  }
  return mono;
}

/** 16-bit PCM mono WAV, the format Azure Speech's real-time short-audio API accepts. */
export function encodeWavPcm16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  });
  return buffer;
}

/**
 * Decodes a self-contained recorder segment (WebM/Opus, MP4/AAC, ...) and re-encodes it as 16 kHz
 * mono WAV. Decoding through a 16 kHz OfflineAudioContext also resamples. Returns null when the
 * browser cannot decode the segment.
 */
export async function convertAudioBlobToWav(blob: Blob): Promise<Blob | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  try {
    const decoder = new OfflineAudioContext(1, 1, LIVE_TRANSCRIPTION_SAMPLE_RATE);
    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
    return new Blob([encodeWavPcm16(downmixToMono(channels), decoded.sampleRate)], { type: 'audio/wav' });
  } catch {
    return null;
  }
}
