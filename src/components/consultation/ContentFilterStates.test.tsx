import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SPEAKER_CHANNEL_MAP } from '../../lib/consultation-scribe';
import type { ConsultationScribeController } from '../../hooks/use-consultation-scribe-controller';
import type { ConsultationRecording, ConsultationTranscript } from '../../types';
import { AiScribePanel } from './AiScribePanel';
import { BlockedNoteTranscript } from './BlockedNoteTranscript';
import { LiveSessionPanel } from './LiveSessionPanel';

const NOTE_BLOCKED_EN =
  "The AI couldn't draft this note because of Microsoft's content restrictions. Your full transcript is saved below; please write the note yourself.";
const NOTE_BLOCKED_AR =
  'تعذّر على الذكاء الاصطناعي صياغة هذه الملاحظة بسبب قيود المحتوى لدى Microsoft. النص الكامل للاستشارة محفوظ أدناه؛ يرجى كتابة الملاحظة بنفسك.';

const recording: ConsultationRecording = {
  id: 'rec-1',
  created_at: '2026-12-21T09:00:00Z',
  updated_at: '2026-12-21T09:20:00Z',
  is_deleted: false,
  deleted_at: null,
  appointment_id: 'appt-1',
  doctor_id: 'doc-1',
  patient_id: 'pat-1',
  clinic_id: null,
  audio_storage_path: 'doc-1/appt-1/a.webm',
  audio_mime_type: 'audio/webm',
  duration_seconds: 600,
  language_detected: 'en',
  status: 'ready',
  mode: 'recorded',
  metadata: { noteGenerationBlocked: { reason: 'content_filtered', blockedAt: '2026-12-21T09:21:00Z' } },
  started_at: '2026-12-21T09:00:00Z',
  ended_at: '2026-12-21T09:10:00Z',
};

const transcript: ConsultationTranscript = {
  id: 'tr-1',
  created_at: '2026-12-21T09:20:00Z',
  updated_at: '2026-12-21T09:20:00Z',
  recording_id: 'rec-1',
  full_text: 'Doctor: How are you feeling today?\nPatient: Much worse since Monday.',
  segments: [
    { speaker: 'doctor', start_ms: 0, end_ms: 3000, text: 'How are you feeling today?', confidence: 0.95 },
    { speaker: 'patient', start_ms: 3000, end_ms: 6000, text: 'Much worse since Monday.', confidence: 0.93 },
  ],
  language: 'en',
  model_used: 'azure-speech',
};

const buildController = (overrides: Partial<ConsultationScribeController> = {}): ConsultationScribeController => ({
  recorder: {
    status: 'idle',
    elapsedSeconds: 0,
    error: null,
    isSupported: true,
    devices: [],
    selectedDeviceId: null,
    stream: null,
    channelStreams: null,
    channelCount: null,
    sampleRate: null,
    start: vi.fn(async () => null),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(async () => null),
    reset: vi.fn(),
    selectDevice: vi.fn(),
    refreshDevices: vi.fn(async () => undefined),
    prepareSetupInput: vi.fn(async () => undefined),
    sampleInputChannels: vi.fn(async () => ({
      status: 'fallback' as const,
      reason: 'mono' as const,
      channelCount: 1,
      sampleRate: 48000,
      leftEnergy: 0,
      rightEnergy: 0,
      confidence: 0,
    })),
    recordSetupSample: vi.fn(async () => null),
    stopSetupInput: vi.fn(),
  },
  data: { recording, transcript, note: null, consent: null },
  loading: false,
  refetch: vi.fn(),
  isProcessing: false,
  isTranscribing: false,
  isGenerating: false,
  isLoadingSuggestions: false,
  noteBlocked: true,
  suggestionsBlocked: false,
  cuesBlocked: false,
  feedback: null,
  setFeedback: vi.fn(),
  startRecording: vi.fn(async () => undefined),
  stopAndProcess: vi.fn(async () => undefined),
  retryProcessing: vi.fn(async () => undefined),
  discard: vi.fn(async () => undefined),
  regenerate: vi.fn(async () => undefined),
  suggestions: [],
  fetchSuggestions: vi.fn(async () => undefined),
  dismissSuggestion: vi.fn(),
  markApproved: vi.fn(async () => undefined),
  relabelSegments: vi.fn(async () => undefined),
  mode: 'recorded',
  setMode: vi.fn(),
  liveEntries: [],
  liveTranscriptText: '',
  liveTranscribing: false,
  liveCues: [],
  dismissCue: vi.fn(),
  speakerChannelMap: DEFAULT_SPEAKER_CHANNEL_MAP,
  setSpeakerChannelMap: vi.fn(),
  scribeInputMode: 'voice_context',
  setScribeInputMode: vi.fn(),
  stereoInputAvailable: false,
  setSpeakerReferenceSample: vi.fn(),
  ...overrides,
});

const renderPanel = (controller: ConsultationScribeController, onWriteNoteManually = vi.fn()) =>
  render(
    <AiScribePanel
      controller={controller}
      patientId="pat-1"
      appointmentId="appt-1"
      doctorName="Dr. Sara"
      approvalDateLabel={(iso) => iso}
      onApplySoap={vi.fn()}
      onApproveAndSave={vi.fn(async () => undefined)}
      onWriteNoteManually={onWriteNoteManually}
    />
  );

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('AiScribePanel when the note draft is blocked', () => {
  it('explains the block, shows the transcript, offers manual writing and no retry', async () => {
    const onWriteNoteManually = vi.fn();
    renderPanel(buildController(), onWriteNoteManually);

    const notice = screen.getByTestId('scribe-note-blocked');
    expect(notice).toHaveTextContent('AI note not available');
    expect(notice).toHaveTextContent(NOTE_BLOCKED_EN);
    expect(screen.getByText('How are you feeling today?')).toBeInTheDocument();
    expect(screen.getByText('Much worse since Monday.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'There is no AI draft for this consultation. Write the note in the SOAP editor; the full transcript is shown beside it.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Transcribe & draft note' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Re-generate' })).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Write the note yourself' }));
    expect(onWriteNoteManually).toHaveBeenCalledTimes(1);
  });

  it('shows the same explanation in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPanel(buildController());

    expect(screen.getByTestId('scribe-note-blocked')).toHaveTextContent(NOTE_BLOCKED_AR);
    expect(screen.getByRole('button', { name: 'اكتب الملاحظة بنفسك' })).toBeInTheDocument();
  });

  it('keeps the usual retry when nothing was blocked', () => {
    renderPanel(buildController({ noteBlocked: false, data: { recording, transcript: null, note: null, consent: null } }));

    expect(screen.queryByTestId('scribe-note-blocked')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Transcribe & draft note' })).toBeInTheDocument();
  });

  it('shows a small notice when smart suggestions are blocked', () => {
    renderPanel(buildController({ noteBlocked: false, suggestionsBlocked: true }));

    expect(screen.getByTestId('scribe-suggestions-blocked')).toHaveTextContent(
      "Smart suggestions aren't available for this consultation because of Microsoft's content restrictions."
    );
  });
});

describe('LiveSessionPanel when live cues are blocked', () => {
  const liveController = (cuesBlocked: boolean) => {
    const controller = buildController({ mode: 'live', noteBlocked: false, cuesBlocked });
    controller.recorder.status = 'recording';
    return controller;
  };

  it('keeps the session running with a small notice', () => {
    render(<LiveSessionPanel controller={liveController(true)} />);

    expect(screen.getByTestId('live-cues-blocked')).toHaveTextContent(
      "AI cues are paused for the rest of this session because of Microsoft's content restrictions. Recording and the live transcript continue."
    );
    expect(screen.getByText('Live transcript')).toBeInTheDocument();
  });

  it('shows the notice in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<LiveSessionPanel controller={liveController(true)} />);

    expect(screen.getByTestId('live-cues-blocked')).toHaveTextContent(
      'تم إيقاف تلميحات الذكاء الاصطناعي لبقية هذه الجلسة بسبب قيود المحتوى لدى Microsoft.'
    );
  });

  it('shows no notice while cues work', () => {
    render(<LiveSessionPanel controller={liveController(false)} />);
    expect(screen.queryByTestId('live-cues-blocked')).not.toBeInTheDocument();
  });
});

describe('BlockedNoteTranscript', () => {
  it('shows the explanation with the full saved transcript above the SOAP editor', () => {
    render(<BlockedNoteTranscript transcript={transcript} />);

    const card = screen.getByTestId('blocked-note-transcript');
    expect(card).toHaveTextContent(NOTE_BLOCKED_EN);
    expect(card).toHaveTextContent('Full consultation transcript');
    expect(card).toHaveTextContent('How are you feeling today?');
    expect(card).toHaveTextContent('Much worse since Monday.');
  });

  it('says so when the transcript has not loaded', async () => {
    await i18n.changeLanguage('ar');
    render(<BlockedNoteTranscript transcript={null} />);

    expect(screen.getByTestId('blocked-note-transcript')).toHaveTextContent(NOTE_BLOCKED_AR);
    expect(screen.getByText('لم يتم تحميل النص بعد. حدّث الصفحة إذا لم يظهر.')).toBeInTheDocument();
  });
});
