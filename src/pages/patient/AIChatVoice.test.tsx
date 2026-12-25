import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeAiChat } from '../../lib/ai';
import { AI_DATA_CONSENT_VERSION } from '../../lib/ai-consent';
import { voiceMessageToText } from '../../lib/voice-message';
import { PatientAIChat } from './AIChat';

const state = vi.hoisted(() => {
  const answer = (data: unknown) => ({ data, loading: false, error: null, refetch: () => Promise.resolve() });
  return {
    auth: { user: { id: 'patient-1', user_metadata: {} as Record<string, string> }, profile: { first_name: 'Sara' } },
    chat: answer({ sessionId: null, sessions: [], messages: [], contextSummary: null, nextAppointment: null }),
    list: answer([]),
    none: answer(null),
  };
});

vi.mock('../../components/Navigation', () => ({ Navigation: () => null }));
vi.mock('../../components/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('../../hooks/use-patient-ai-chat', () => ({ usePatientAiChat: () => state.chat }));
vi.mock('../../hooks/use-query', () => ({ useQuery: () => state.list }));
vi.mock('../../hooks', () => ({
  usePatientPreVisitAssessments: () => state.list,
  usePatientDashboard: () => state.none,
}));
vi.mock('react-router-dom', () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(''), vi.fn()],
}));
vi.mock('../../lib/ai', () => ({ invokeAiChat: vi.fn(), uploadAiChatAttachment: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => state.auth }));
vi.mock('../../lib/voice-message', () => ({ VOICE_MESSAGE_MAX_SECONDS: 55, voiceMessageToText: vi.fn() }));

const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const stream = { getTracks: () => [{ stop: stopTrack }] };

class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: unknown) {}
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['sound']) });
    this.onstop?.();
  }
}

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const startRecording = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
  return screen.findByText('Listening…');
};

describe('AI chat microphone (QA-644)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.auth.user.user_metadata = {
      ai_data_consent_version: AI_DATA_CONSENT_VERSION,
      ai_data_consent_at: '2026-12-01T08:00:00Z',
    };
    getUserMedia.mockResolvedValue(stream);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    vi.stubGlobal('OfflineAudioContext', class {});
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    await i18n.changeLanguage('en');
  });

  it('asks for the microphone only on tap, and puts the text in the box without sending it', async () => {
    vi.mocked(voiceMessageToText).mockResolvedValue('and I feel dizzy.');
    render(<PatientAIChat />);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: 'I have a headache' } });

    await startRecording();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/your voice goes to Microsoft Azure/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(box().value).toBe('I have a headache and I feel dizzy.'));
    expect(screen.getByText('Check the text, then send it.')).toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.queryByTestId('ai-voice-panel')).not.toBeInTheDocument();
    expect(invokeAiChat).not.toHaveBeenCalled();
  });

  it('sends nothing after Cancel and lets the microphone go', async () => {
    render(<PatientAIChat />);
    await startRecording();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('ai-voice-panel')).not.toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalled();
    expect(voiceMessageToText).not.toHaveBeenCalled();
  });

  it('lets the microphone go when the page is left', async () => {
    const { unmount } = render(<PatientAIChat />);
    await startRecording();
    unmount();
    expect(stopTrack).toHaveBeenCalled();
    expect(voiceMessageToText).not.toHaveBeenCalled();
  });

  it('stops by itself after 55 seconds', async () => {
    vi.mocked(voiceMessageToText).mockResolvedValue('Long story.');
    vi.useFakeTimers();
    render(<PatientAIChat />);
    fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
    await act(() => vi.advanceTimersByTimeAsync(54_000));
    expect(screen.getByTestId('ai-voice-time')).toHaveTextContent('54 / 55 s');
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(box().value).toBe('Long story.');
  });

  it.each([
    ['NotAllowedError', /The microphone is blocked/],
    ['NotFoundError', /No microphone could be used/],
  ])('says what to do after %s', async (name, message) => {
    getUserMedia.mockRejectedValue(new DOMException('no', name));
    render(<PatientAIChat />);
    fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('tells silence and a failure apart', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(voiceMessageToText).mockResolvedValueOnce('').mockRejectedValueOnce(new Error('down'));
    render(<PatientAIChat />);
    await startRecording();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't hear any words/);
    await startRecording();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't be turned into text/);
    log.mockRestore();
  });

  it('stays off until the patient agrees to AI data use', () => {
    state.auth.user.user_metadata = {};
    render(<PatientAIChat />);
    expect(screen.getByTestId('ai-voice-start')).toBeDisabled();
  });

  it('has no microphone button where the browser cannot record', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    render(<PatientAIChat />);
    expect(screen.queryByTestId('ai-voice-start')).not.toBeInTheDocument();
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<PatientAIChat />);
    fireEvent.click(screen.getByRole('button', { name: 'إدخال صوتي' }));
    expect(await screen.findByText('نستمع إليك…')).toBeInTheDocument();
    expect(screen.getByTestId('ai-voice-time').textContent).toMatch(/٠ \/ ٥٥ ث/);
  });
});
