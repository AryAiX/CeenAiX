import { describe, expect, it } from 'vitest';
import { labelSegmentsBySpeaker, segmentsForChannel } from './consultation-transcript';
import type { SpeechSegment } from './speech-to-text';

const segment = (text: string, startMs: number, speakerId: number | null, confidence = 0.9): SpeechSegment => ({
  text,
  startMs,
  endMs: startMs + 1000,
  confidence,
  speakerId,
});

describe('labelSegmentsBySpeaker', () => {
  it('maps diarization clusters to doctor then patient by first appearance', () => {
    const labelled = labelSegmentsBySpeaker([
      segment('Good morning, what brings you in?', 0, 1),
      segment('I have had a cough for four days.', 2000, 2),
      segment('Any allergies?', 4000, 1),
      segment('Penicillin.', 6000, 2),
      segment('Interpreter speaking.', 8000, 3),
      segment('Unattributed.', 9000, null),
    ]);
    expect(labelled.map((item) => item.speaker)).toEqual(['doctor', 'patient', 'doctor', 'patient', 'unknown', 'unknown']);
    expect(labelled[1]).toEqual({
      speaker: 'patient',
      start_ms: 2000,
      end_ms: 3000,
      text: 'I have had a cough for four days.',
      confidence: 0.9,
    });
  });

  it('labels the first cluster as doctor even when the service numbers it 2', () => {
    const labelled = labelSegmentsBySpeaker([segment('Marhaba.', 0, 2), segment('Ahlan doctor.', 1500, 1)]);
    expect(labelled.map((item) => item.speaker)).toEqual(['doctor', 'patient']);
  });

  it('falls back to question turn-taking without diarization, including Arabic question marks', () => {
    const labelled = labelSegmentsBySpeaker([
      segment('What brings you in?', 0, null),
      segment('Headache.', 1000, null),
      segment('هل عندك حساسية؟', 2000, null),
      segment('لا', 3000, null),
    ]);
    expect(labelled.map((item) => item.speaker)).toEqual(['doctor', 'patient', 'patient', 'doctor']);
  });
});

describe('segmentsForChannel', () => {
  it('assigns every segment of a separated channel to that channel role', () => {
    const segments = segmentsForChannel(
      { text: 'a b', language: 'en-US', durationSeconds: 3, segments: [segment('a', 0, null), segment('b', 1000, 4)] },
      'patient'
    );
    expect(segments.map((item) => item.speaker)).toEqual(['patient', 'patient']);
  });

  it('uses the full text when the provider returned no segments', () => {
    expect(segmentsForChannel({ text: ' Hello ', language: null, durationSeconds: 4, segments: [] }, 'doctor')).toEqual([
      { speaker: 'doctor', start_ms: 0, end_ms: 4000, text: 'Hello', confidence: 1 },
    ]);
    expect(segmentsForChannel({ text: '', language: null, durationSeconds: 0, segments: [] }, 'doctor')).toEqual([]);
  });
});
