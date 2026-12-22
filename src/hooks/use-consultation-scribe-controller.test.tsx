import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiContentFilteredError } from '../lib/ai-content-filter';
import { extractSmartSuggestions, fetchLiveCues, generateClinicalNote } from '../lib/consultation-scribe';
import type { AiClinicalNote, ConsultationRecording } from '../types';
import { useAudioRecorder } from './use-audio-recorder';
import { useConsultationScribe, type ConsultationScribeData } from './use-consultation-scribe';
import { useConsultationScribeController } from './use-consultation-scribe-controller';

vi.mock('../lib/consultation-scribe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/consultation-scribe')>()),
  generateClinicalNote: vi.fn(),
  extractSmartSuggestions: vi.fn(),
  fetchLiveCues: vi.fn(),
  transcribeConsultation: vi.fn(),
}));

vi.mock('./use-audio-recorder', () => ({ useAudioRecorder: vi.fn() }));
vi.mock('./use-consultation-scribe', () => ({ useConsultationScribe: vi.fn() }));
vi.mock('./use-live-transcription', () => ({
  useLiveTranscription: () => ({
    entries: [],
    transcriptText: 'Doctor: How long have you had the chest pain?',
    isTranscribing: false,
  }),
}));

const blocked = () => new AiContentFilteredError('blocked');

const recording = (metadata: Record<string, unknown> = {}): ConsultationRecording => ({
  id: 'rec-1',
  created_at: '2026-12-21T09:00:00Z',
  updated_at: '2026-12-21T09:00:00Z',
  is_deleted: false,
  deleted_at: null,
  appointment_id: 'appt-1',
  doctor_id: 'doc-1',
  patient_id: 'pat-1',
  clinic_id: null,
  audio_storage_path: null,
  audio_mime_type: null,
  duration_seconds: 0,
  language_detected: null,
  status: 'ready',
  mode: 'recorded',
  metadata,
  started_at: '2026-12-21T09:00:00Z',
  ended_at: null,
});

const note = { id: 'note-1', recording_id: 'rec-1' } as AiClinicalNote;

let recorderStatus: 'idle' | 'recording' = 'idle';
const refetch = vi.fn();

const useScenario = (data: ConsultationScribeData) => {
  vi.mocked(useConsultationScribe).mockReturnValue({
    data,
    error: null,
    loading: false,
    refetch,
    actions: {} as ReturnType<typeof useConsultationScribe>['actions'],
  });
};

const renderController = () =>
  renderHook(() =>
    useConsultationScribeController({ appointmentId: 'appt-1', doctorId: 'doc-1', patientId: 'pat-1', clinicId: null })
  );

const regenerateInput = {
  promptTemplate: 'general' as const,
  outputLanguage: 'en' as const,
  customInstructions: null,
  transcriptOverride: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  recorderStatus = 'idle';
  const recorder = {
    get status() {
      return recorderStatus;
    },
    elapsedSeconds: 0,
    channelCount: 1,
    stream: null,
    channelStreams: null,
  };
  vi.mocked(useAudioRecorder).mockReturnValue(recorder as unknown as ReturnType<typeof useAudioRecorder>);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useConsultationScribeController content-filter handling', () => {
  it('marks the note blocked and explains it when there was no AI note', async () => {
    useScenario({ recording: recording(), transcript: null, note: null, consent: null });
    vi.mocked(generateClinicalNote).mockRejectedValue(blocked());
    const { result } = renderController();

    await act(async () => {
      await result.current.regenerate(regenerateInput);
    });

    expect(generateClinicalNote).toHaveBeenCalledTimes(1);
    expect(result.current.noteBlocked).toBe(true);
    expect(result.current.isGenerating).toBe(false);
    expect(result.current.feedback).toEqual({
      type: 'warning',
      message:
        "The AI couldn't draft this note because of Microsoft's content restrictions. Your full transcript is saved below; please write the note yourself.",
    });
  });

  it('keeps the existing note when a re-draft is blocked', async () => {
    useScenario({ recording: recording(), transcript: null, note, consent: null });
    vi.mocked(generateClinicalNote).mockRejectedValue(blocked());
    const { result } = renderController();

    await act(async () => {
      await result.current.regenerate(regenerateInput);
    });

    expect(result.current.noteBlocked).toBe(false);
    expect(result.current.feedback).toEqual({
      type: 'warning',
      message:
        "The AI couldn't re-draft this note because of Microsoft's content restrictions. Your current note and the full transcript are unchanged.",
    });
  });

  it('remembers a blocked note after a reload from the recording', () => {
    useScenario({
      recording: recording({ noteGenerationBlocked: { reason: 'content_filtered' } }),
      transcript: null,
      note: null,
      consent: null,
    });

    expect(renderController().result.current.noteBlocked).toBe(true);
  });

  it('flags blocked smart suggestions without an error message', async () => {
    useScenario({ recording: recording(), transcript: null, note, consent: null });
    vi.mocked(extractSmartSuggestions).mockRejectedValue(blocked());
    const { result } = renderController();

    await act(async () => {
      await result.current.fetchSuggestions();
    });

    expect(result.current.suggestionsBlocked).toBe(true);
    expect(result.current.feedback).toBeNull();
  });

  it('pauses live cues after a block instead of resending every poll', async () => {
    vi.useFakeTimers();
    recorderStatus = 'recording';
    useScenario({ recording: recording(), transcript: null, note: null, consent: null });
    vi.mocked(fetchLiveCues).mockRejectedValue(blocked());
    const { result } = renderController();

    act(() => {
      result.current.setMode('live');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(18000);
    });
    expect(result.current.cuesBlocked).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(18000 * 3);
    });
    expect(fetchLiveCues).toHaveBeenCalledTimes(1);
  });
});
