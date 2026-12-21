// Maps speech-to-text output onto the consultation_transcripts segment shape. No Deno-only imports
// so Vitest can test it.
import type { SpeechSegment, SpeechTranscript } from './speech-to-text.ts';

export type TranscriptSpeaker = 'doctor' | 'patient' | 'unknown';
export type SpeakerChannelRole = Extract<TranscriptSpeaker, 'doctor' | 'patient'>;

export interface TranscriptSegment {
  speaker: TranscriptSpeaker;
  start_ms: number;
  end_ms: number;
  text: string;
  confidence: number;
}

export const toTranscriptSegment = (segment: SpeechSegment, speaker: TranscriptSpeaker): TranscriptSegment => ({
  speaker,
  start_ms: segment.startMs,
  end_ms: segment.endMs,
  text: segment.text,
  confidence: segment.confidence,
});

/**
 * Best-effort speaker labels for mixed audio, assuming the visit opens with the doctor. With
 * service diarization (Azure Speech) the first voice cluster heard is the doctor and the second the
 * patient. Whisper does not diarize, so a turn-taking heuristic flips the speaker whenever a segment
 * ends with a question. The doctor can correct any label in the transcript panel afterwards.
 */
export const labelSegmentsBySpeaker = (segments: SpeechSegment[]): TranscriptSegment[] => {
  if (segments.some((segment) => segment.speakerId !== null)) {
    const roleByCluster = new Map<number, TranscriptSpeaker>();
    return segments.map((segment) => {
      if (segment.speakerId === null) return toTranscriptSegment(segment, 'unknown');
      if (!roleByCluster.has(segment.speakerId)) {
        const nextRole: TranscriptSpeaker =
          roleByCluster.size === 0 ? 'doctor' : roleByCluster.size === 1 ? 'patient' : 'unknown';
        roleByCluster.set(segment.speakerId, nextRole);
      }
      return toTranscriptSegment(segment, roleByCluster.get(segment.speakerId) ?? 'unknown');
    });
  }

  let speaker: 'doctor' | 'patient' = 'doctor';
  return segments.map((segment) => {
    const current = speaker;
    if (segment.text.endsWith('?') || segment.text.endsWith('؟')) {
      speaker = speaker === 'doctor' ? 'patient' : 'doctor';
    }
    return toTranscriptSegment(segment, current);
  });
};

export const segmentsForChannel = (transcript: SpeechTranscript, speaker: SpeakerChannelRole): TranscriptSegment[] => {
  if (transcript.segments.length > 0) {
    return transcript.segments.map((segment) => toTranscriptSegment(segment, speaker));
  }

  const text = transcript.text.trim();
  if (!text) {
    return [];
  }
  return [{ speaker, start_ms: 0, end_ms: transcript.durationSeconds * 1000, text, confidence: 1 }];
};
