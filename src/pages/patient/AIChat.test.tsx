import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientDashboard, usePatientPreVisitAssessments } from '../../hooks';
import { usePatientAiChat } from '../../hooks/use-patient-ai-chat';
import { useQuery } from '../../hooks/use-query';
import { invokeAiChat, uploadAiChatAttachment } from '../../lib/ai';
import {
  buildAiChatTranscript,
  fetchAiChatMessageFeedback,
  hideAiChat,
  setAiChatMessageFeedback,
  shareOrCopyText,
} from '../../lib/ai-chat-actions';
import { useAuth } from '../../lib/auth-context';
import { AI_DATA_CONSENT_VERSION } from '../../lib/ai-consent';
import { AiChatReplyBlockedError } from '../../lib/ai-content-filter';
import { mockScreen } from '../../test/phone-screen';
import { PatientAIChat } from './AIChat';

vi.mock('../../components/Navigation', () => ({
  Navigation: () => <div data-testid="patient-navigation" />,
}));

vi.mock('../../components/PageHeader', () => ({
  PageHeader: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <div>
      <h1>{title}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
    </div>
  ),
}));

vi.mock('../../hooks/use-patient-ai-chat', () => ({
  usePatientAiChat: vi.fn(),
}));

vi.mock('../../hooks/use-query', () => ({
  useQuery: vi.fn(),
}));

vi.mock('../../hooks', () => ({
  usePatientPreVisitAssessments: vi.fn(),
  usePatientDashboard: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(''), vi.fn()],
}));

vi.mock('../../lib/ai', () => ({
  invokeAiChat: vi.fn(),
  uploadAiChatAttachment: vi.fn(),
}));

vi.mock('../../lib/ai-chat-actions', () => ({
  fetchAiChatMessageFeedback: vi.fn(),
  hideAiChat: vi.fn(),
  setAiChatMessageFeedback: vi.fn(),
  copyText: vi.fn(),
  shareOrCopyText: vi.fn(),
  buildAiChatTranscript: vi.fn(),
}));

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../lib/canonical-record-updates', () => ({
  applyCanonicalUpdateRequests: vi.fn(),
  dismissCanonicalUpdateRequests: vi.fn(),
  fetchCanonicalUpdateRequests: vi.fn(),
  formatCanonicalValueForReview: (value: { value?: string | null; values?: string[]; name?: string | null; phone?: string | null }) =>
    Array.isArray(value.values)
      ? value.values.join(', ')
      : value.name || value.phone
        ? [value.name, value.phone].filter(Boolean).join(' • ')
        : value.value ?? 'None provided',
}));

describe('PatientAIChat', () => {
  const usePatientAiChatMock = vi.mocked(usePatientAiChat);
  const usePatientPreVisitAssessmentsMock = vi.mocked(usePatientPreVisitAssessments);
  const usePatientDashboardMock = vi.mocked(usePatientDashboard);
  const invokeAiChatMock = vi.mocked(invokeAiChat);
  const uploadAiChatAttachmentMock = vi.mocked(uploadAiChatAttachment);
  const useAuthMock = vi.mocked(useAuth);
  const useQueryMock = vi.mocked(useQuery);

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: {
        id: 'patient-1',
        email: 'parnia@example.com',
        user_metadata: {
          ai_data_consent_version: AI_DATA_CONSENT_VERSION,
          ai_data_consent_at: '2026-11-30T08:00:00Z',
        },
      },
      profile: { first_name: 'Parnia', full_name: 'Parnia Karimi' },
    } as never);
    usePatientPreVisitAssessmentsMock.mockReturnValue({
      data: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    usePatientDashboardMock.mockReturnValue({
      data: null,
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    useQueryMock.mockReturnValue({
      data: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    vi.mocked(fetchAiChatMessageFeedback).mockResolvedValue({});
    vi.mocked(setAiChatMessageFeedback).mockResolvedValue(undefined);
    vi.mocked(shareOrCopyText).mockResolvedValue('copied');
    vi.mocked(buildAiChatTranscript).mockReturnValue('TRANSCRIPT');
    uploadAiChatAttachmentMock.mockResolvedValue({
      type: 'uploaded_file',
      bucket: 'medical-files',
      path: 'patient-1/ai-chat/file.png',
      fileName: 'file.png',
      mimeType: 'image/png',
      size: 100,
    });
  });

  it('renders patient context counts and saved chat history', () => {
    usePatientAiChatMock.mockReturnValue({
      data: {
        sessionId: null,
        sessions: [
          {
            id: 'session-1',
            startedAt: '2026-03-21T09:00:00Z',
            lastMessageAt: '2026-03-21T09:00:00Z',
            preview: 'Your blood pressure history shows repeated follow-up visits.',
          },
        ],
        messages: [],
        contextSummary: {
          conditionsCount: 2,
          allergiesCount: 1,
          activeMedicationCount: 2,
          recentAppointmentsCount: 2,
          labResultCount: 1,
        },
        nextAppointment: {
          id: 'appointment-1',
          scheduledAt: '2026-03-22T09:00:00Z',
          chiefComplaint: 'Headache',
          doctorName: 'Doctor 1',
        },
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PatientAIChat />);

    expect(screen.getAllByText('Ask CeenAI').length).toBeGreaterThan(0);
    expect(screen.getByText('Your personal health assistant')).toBeInTheDocument();
    expect(screen.getByText(/Hi Parnia!/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Attach file' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Explain my medications/i })
    ).toBeInTheDocument();
  });

  it('makes no "private and encrypted" claim under the chat box (QA-581)', () => {
    usePatientAiChatMock.mockReturnValue({
      data: {
        sessionId: null,
        sessions: [],
        messages: [],
        contextSummary: {
          conditionsCount: 0,
          allergiesCount: 0,
          activeMedicationCount: 0,
          recentAppointmentsCount: 0,
          labResultCount: 0,
        },
        nextAppointment: null,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PatientAIChat />);

    expect(screen.getByRole('button', { name: 'Attach file' })).toBeInTheDocument();
    // the chat goes to the AI provider, so "private and encrypted" said more than is true
    expect(screen.queryByText(/encrypted/i)).not.toBeInTheDocument();
  });

  it('is dark by default and remembers the light / dark switch in this browser only', async () => {
    window.localStorage.removeItem('ceenaix.askCeenai.theme');
    useAuthMock.mockReturnValue({
      user: { id: 'patient-1', email: 'parnia@example.com', user_metadata: {} },
      profile: { first_name: 'Parnia', full_name: 'Parnia Karimi' },
    } as never);

    const { unmount } = render(<PatientAIChat />);
    await userEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
    expect(window.localStorage.getItem('ceenaix.askCeenai.theme')).toBe('light');
    unmount();

    render(<PatientAIChat />);
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
    window.localStorage.removeItem('ceenaix.askCeenai.theme');
  });

  it('asks for AI data consent before anything can be sent', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'patient-1', email: 'parnia@example.com', user_metadata: {} },
      profile: { first_name: 'Parnia', full_name: 'Parnia Karimi' },
    } as never);
    usePatientAiChatMock.mockReturnValue({
      data: {
        sessionId: null,
        sessions: [],
        messages: [],
        contextSummary: {
          conditionsCount: 0,
          allergiesCount: 0,
          activeMedicationCount: 0,
          recentAppointmentsCount: 0,
          labResultCount: 0,
        },
        nextAppointment: null,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PatientAIChat />);

    const consent = screen.getByTestId('ai-data-consent');
    expect(consent).toHaveTextContent(/Microsoft Azure OpenAI/);
    expect(consent).toHaveTextContent(/stored in the UAE/);
    expect(consent).toHaveTextContent(/conditions, allergies, medications/);
    expect(screen.getByRole('button', { name: /I agree, turn on the AI assistant/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Attach file' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Explain my medications/i })).not.toBeInTheDocument();
    expect(invokeAiChatMock).not.toHaveBeenCalled();
  });

  it('sends a new question and appends the assistant reply', async () => {
    const refetch = vi.fn();

    usePatientAiChatMock.mockReturnValue({
      data: {
        sessionId: null,
        sessions: [],
        messages: [],
        contextSummary: {
          conditionsCount: 2,
          allergiesCount: 1,
          activeMedicationCount: 1,
          recentAppointmentsCount: 2,
          labResultCount: 2,
        },
        nextAppointment: {
          id: 'appointment-1',
          scheduledAt: '2026-03-22T09:00:00Z',
          chiefComplaint: 'Cholesterol review',
          doctorName: 'Doctor 1',
        },
      },
      loading: false,
      error: null,
      refetch,
    });
    invokeAiChatMock.mockResolvedValue({
      sessionId: 'session-2',
      assistantMessage: {
        id: 'assistant-1',
        content: 'Your record shows hypertension and type 2 diabetes. Keep asking your doctor about blood pressure and glucose follow-up.',
        createdAt: '2026-03-21T10:15:00Z',
        attachments: [
          {
            type: 'response_metadata',
            intent: 'history_summary',
            usedPatientContext: true,
            mode: 'chat',
            recommendedSpecialty: null,
            evidence: [
              {
                sourceType: 'condition',
                sourceId: 'condition-1',
                title: 'Hypertension',
                excerpt: 'Active condition',
                eventDate: '2024-09-14',
                tags: ['hypertension'],
                score: 32,
                whyRelevant: 'Matched hypertension',
              },
            ],
            suggestedActions: [
              {
                type: 'navigate',
                label: 'Book an appointment',
                href: '/patient/appointments/book?reason=Summarize%20my%20history',
              },
            ],
            nextAppointmentId: null,
            nextAppointmentLabel: null,
          },
        ],
      },
      contextSummary: {
        conditionsCount: 2,
        allergiesCount: 1,
        activeMedicationCount: 1,
        recentAppointmentsCount: 2,
        labResultCount: 2,
      },
    });

    render(<PatientAIChat />);

    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: /Review my health history/i })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Ask about your health/i), 'Summarize my history');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(invokeAiChatMock).toHaveBeenCalledWith({
        message: 'Summarize my history',
        sessionId: null,
        attachments: [],
        usePatientContext: true,
        mode: 'chat',
      });
    });

    expect(screen.getByText('Summarize my history')).toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByText(
          'Your record shows hypertension and type 2 diabetes. Keep asking your doctor about blood pressure and glucose follow-up.'
        )
      ).toBeInTheDocument();
    });

    expect(screen.getByText('Used: Hypertension')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book an appointment' })).toBeInTheDocument();
    // The first send creates a new session; the patient chat now refetches
    // its session list so the brand-new session shows up in the sidebar.
    await waitFor(() => {
      expect(refetch).toHaveBeenCalled();
    });
  });

  describe('when the AI content filter blocks the reply', () => {
    const blockedTurn = {
      sessionId: 'session-blocked',
      userMessage: {
        id: '4b0e6d6c-1111-4f2b-9a77-1d5e0f9c0a01',
        createdAt: '2026-12-21T10:00:00Z',
        attachments: [{ type: 'ai_reply_blocked' as const, reason: 'content_filtered' as const }],
      },
    };

    beforeEach(() => {
      usePatientAiChatMock.mockReturnValue({
        data: {
          sessionId: null,
          sessions: [],
          messages: [],
          contextSummary: {
            conditionsCount: 0,
            allergiesCount: 0,
            activeMedicationCount: 0,
            recentAppointmentsCount: 0,
            labResultCount: 0,
          },
          nextAppointment: null,
        },
        loading: false,
        error: null,
        refetch: vi.fn(),
      });
      invokeAiChatMock.mockRejectedValue(new AiChatReplyBlockedError('blocked', blockedTurn));
    });

    afterEach(async () => {
      await i18n.changeLanguage('en');
    });

    it('keeps the patient message and shows the safety notice instead of a reply', async () => {
      render(<PatientAIChat />);
      const user = userEvent.setup();
      const input = screen.getByPlaceholderText(/Ask about your health/i);
      await user.type(input, 'A question the filter blocks');
      await user.click(screen.getByRole('button', { name: 'Send' }));

      const notice = await screen.findByTestId('ai-reply-blocked');
      expect(notice).toHaveTextContent("The assistant can't answer this message");
      expect(notice).toHaveTextContent(
        "An automatic content safety filter stopped the assistant's reply to this message. Your message is saved."
      );
      expect(notice).toHaveTextContent(
        'If this is urgent or about your safety, contact your doctor now, or call 998 (ambulance) or 999 (police) in the UAE.'
      );
      expect(screen.getByText('A question the filter blocks')).toBeInTheDocument();
      expect(input).toHaveValue('');
      expect(invokeAiChatMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Unable to send your question right now.')).not.toBeInTheDocument();
    });

    it('shows the notice in Arabic', async () => {
      await i18n.changeLanguage('ar');
      const { container } = render(<PatientAIChat />);
      const textarea = container.querySelector('textarea');
      expect(textarea).not.toBeNull();
      fireEvent.change(textarea as HTMLTextAreaElement, { target: { value: 'سؤال' } });
      fireEvent.submit((textarea as HTMLTextAreaElement).closest('form') as HTMLFormElement);

      const notice = await screen.findByTestId('ai-reply-blocked');
      expect(notice).toHaveTextContent('لا يستطيع المساعد الرد على هذه الرسالة');
      expect(notice).toHaveTextContent('رسالتك محفوظة');
      expect(notice).toHaveTextContent('998 (الإسعاف) أو 999 (الشرطة)');
      expect(screen.getByText('سؤال')).toBeInTheDocument();
    });
  });

  it('shows pending chat-derived record updates for the active session', async () => {
    usePatientAiChatMock.mockReturnValue({
      data: {
        sessionId: 'session-1',
        sessions: [
          {
            id: 'session-1',
            startedAt: '2026-03-21T09:00:00Z',
            lastMessageAt: '2026-03-21T09:30:00Z',
            preview: 'I moved to Abu Dhabi.',
          },
        ],
        messages: [
          {
            id: 'assistant-1',
            role: 'assistant',
            content: 'Thanks, I noted that for review.',
            createdAt: '2026-03-21T09:30:00Z',
            attachments: [],
          },
        ],
        contextSummary: {
          conditionsCount: 0,
          allergiesCount: 0,
          activeMedicationCount: 0,
          recentAppointmentsCount: 0,
          labResultCount: 0,
        },
        nextAppointment: null,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    useQueryMock.mockReturnValue({
      data: [
        {
          id: 'update-1',
          patientId: 'patient-1',
          sourceKind: 'ai_chat_message',
          sourceRecordId: 'message-1',
          targetField: 'profile.address',
          displayLabel: 'Address',
          applyStrategy: 'user_profile_scalar',
          currentValue: { value: 'Dubai Marina' },
          proposedValue: { value: 'Abu Dhabi' },
          status: 'pending',
          requiresDoctorReview: false,
          metadata: {
            sessionId: 'session-1',
            messagePreview: 'I moved to Abu Dhabi.',
          },
          confirmedAt: null,
          appliedAt: null,
          dismissedAt: null,
          createdAt: '2026-03-21T09:30:00Z',
          updatedAt: '2026-03-21T09:30:00Z',
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    render(<PatientAIChat />);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Chats/i }));
    await user.click(screen.getByTitle('I moved to Abu Dhabi.'));

    expect(await screen.findByText('Review updates from this chat')).toBeInTheDocument();
    expect(screen.getByText('Address')).toBeInTheDocument();
    expect(screen.getByText('Dubai Marina')).toBeInTheDocument();
    expect(screen.getByText('Abu Dhabi')).toBeInTheDocument();
  });
  it('rates a saved reply, asks the last question again and exports the chat (QA-074)', async () => {
    const userMessageId = '0a000000-0000-4000-8000-000000000001';
    const assistantMessageId = '0b000000-0000-4000-8000-000000000002';
    const savedMessages = [
      {
        id: userMessageId,
        role: 'user' as const,
        content: 'What does my HbA1c mean?',
        createdAt: '2026-03-21T09:29:00Z',
        attachments: [],
      },
      {
        id: assistantMessageId,
        role: 'assistant' as const,
        content: 'HbA1c shows your average blood sugar over about three months.',
        createdAt: '2026-03-21T09:30:00Z',
        attachments: [],
      },
    ];
    const chatData = (messages: typeof savedMessages) => ({
      data: {
        sessionId: 'session-1',
        sessions: [
          {
            id: 'session-1',
            startedAt: '2026-03-21T09:00:00Z',
            lastMessageAt: '2026-03-21T09:30:00Z',
            preview: 'What does my HbA1c mean?',
          },
        ],
        messages,
        contextSummary: {
          conditionsCount: 0,
          allergiesCount: 0,
          activeMedicationCount: 0,
          recentAppointmentsCount: 0,
          labResultCount: 0,
        },
        nextAppointment: null,
      },
      loading: false,
      error: null,
      refetch,
    });
    // After sending, the real page reloads the chat; here the reload returns the new question and answer.
    const refetch = vi.fn(async () => {
      usePatientAiChatMock.mockReturnValue(
        chatData([
          ...savedMessages,
          { ...savedMessages[0], id: '0d000000-0000-4000-8000-000000000004', createdAt: '2026-03-21T09:31:00Z' },
          { ...savedMessages[1], id: '0c000000-0000-4000-8000-000000000003', content: 'A fresh answer.', createdAt: '2026-03-21T09:31:30Z' },
        ])
      );
    });
    usePatientAiChatMock.mockReturnValue(chatData(savedMessages));
    invokeAiChatMock.mockResolvedValue({
      sessionId: 'session-1',
      assistantMessage: {
        id: '0c000000-0000-4000-8000-000000000003',
        content: 'A fresh answer.',
        createdAt: '2026-03-21T09:31:00Z',
        attachments: [],
      },
      contextSummary: {
        conditionsCount: 0,
        allergiesCount: 0,
        activeMedicationCount: 0,
        recentAppointmentsCount: 0,
        labResultCount: 0,
      },
    });

    render(<PatientAIChat />);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Chats/i }));
    await user.click(screen.getByTitle('What does my HbA1c mean?'));
    expect(await screen.findByText(/average blood sugar/)).toBeInTheDocument();

    // No "Coming soon" placeholders or AI settings button. No microphone here: this browser cannot record (QA-644).
    expect(screen.queryByText('Coming soon')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Voice input' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'AI settings' })).not.toBeInTheDocument();

    const helpful = screen.getByRole('button', { name: 'Helpful' });
    await user.click(helpful);
    await waitFor(() => expect(setAiChatMessageFeedback).toHaveBeenCalledWith(assistantMessageId, 1));
    expect(helpful).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Thanks for your feedback')).toBeInTheDocument();

    await user.click(helpful);
    await waitFor(() => expect(setAiChatMessageFeedback).toHaveBeenLastCalledWith(assistantMessageId, null));
    expect(helpful).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(shareOrCopyText).toHaveBeenCalledWith(expect.stringContaining('average blood sugar'), expect.any(String))
    );

    await user.click(screen.getByRole('button', { name: 'Export chat' }));
    await waitFor(() => expect(buildAiChatTranscript).toHaveBeenCalled());
    expect(vi.mocked(buildAiChatTranscript).mock.calls[0][0]).toHaveLength(2);
    expect(shareOrCopyText).toHaveBeenLastCalledWith('TRANSCRIPT', expect.any(String));
    expect(await screen.findByText(/Conversation copied/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ask again' }));
    await waitFor(() =>
      expect(invokeAiChatMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'What does my HbA1c mean?', sessionId: 'session-1' })
      )
    );
    expect(await screen.findByText('A fresh answer.')).toBeInTheDocument();
    // "Ask again" keeps both answers (Parnia, 24 Dec 2026).
    expect(screen.getByText(/average blood sugar/)).toBeInTheDocument();
  });

  describe('Delete chat (QA-643, B-M08)', () => {
    const refetch = vi.fn();
    const chat = (id: string, preview: string) => ({
      id,
      startedAt: '2026-12-14T09:00:00Z',
      lastMessageAt: '2026-12-14T09:00:00Z',
      preview,
    });
    beforeEach(() => {
      refetch.mockReset();
      // The same object for the same chat, like the real hook (a new one on every render never settles).
      const answers = new Map<string | null, unknown>();
      usePatientAiChatMock.mockImplementation((_user, activeId = null) => {
        if (!answers.has(activeId)) {
          answers.set(activeId, {
            data: {
              sessionId: activeId,
              sessions: [chat('session-1', 'Is my blood pressure OK?'), chat('session-2', 'What is HbA1c?')],
              messages: activeId
                ? [{ id: 'm-1', role: 'user', content: `Question in ${activeId}`, createdAt: '2026-12-14T09:00:00Z', attachments: [] }]
                : [],
              contextSummary: null,
              nextAppointment: null,
            },
            loading: false,
            error: null,
            refetch,
          });
        }
        return answers.get(activeId) as never;
      });
      vi.mocked(hideAiChat).mockResolvedValue(undefined);
    });
    const openChats = async () => userEvent.click(screen.getByRole('button', { name: /Chats/i }));

    it('deletes the open chat after a clear question, then starts a new one', async () => {
      render(<PatientAIChat />);
      expect(screen.queryByRole('button', { name: 'Clear chat' })).not.toBeInTheDocument();
      // Nothing is open yet, so there is nothing to delete.
      expect(screen.getByTestId('ai-delete-open-chat')).toBeDisabled();
      await openChats();
      await userEvent.click(screen.getByTitle('What is HbA1c?'));
      expect(await screen.findByText('Question in session-2')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('ai-delete-open-chat'));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('What is HbA1c?');
      expect(dialog).toHaveTextContent('It disappears from your chats at once');
      // It says that a hidden copy is kept, and never "permanently".
      expect(dialog).toHaveTextContent('CeenAiX keeps a hidden copy');
      expect(dialog).not.toHaveTextContent(/permanent|for good|forever/i);
      expect(hideAiChat).not.toHaveBeenCalled();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete chat' }));
      expect(await screen.findByText('Chat deleted.')).toBeInTheDocument();
      expect(hideAiChat).toHaveBeenCalledTimes(1);
      expect(hideAiChat).toHaveBeenCalledWith('session-2');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText('Question in session-2')).not.toBeInTheDocument();
      expect(refetch).toHaveBeenCalled();
    });

    it('deletes another chat from the list and keeps the open one', async () => {
      render(<PatientAIChat />);
      await openChats();
      await userEvent.click(screen.getByTitle('What is HbA1c?'));
      await openChats();
      await userEvent.click(screen.getByRole('button', { name: 'Delete chat: Is my blood pressure OK?' }));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete chat' }));
      await waitFor(() => expect(hideAiChat).toHaveBeenCalledWith('session-1'));
      expect(await screen.findByText('Question in session-2')).toBeInTheDocument();
    });

    it('keeps the chat when the patient cancels, or when the database refuses', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(hideAiChat).mockRejectedValue(new Error('permission denied for function x'));
      render(<PatientAIChat />);
      await openChats();
      await userEvent.click(screen.getByTitle('What is HbA1c?'));
      await userEvent.click(screen.getByTestId('ai-delete-open-chat'));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(hideAiChat).not.toHaveBeenCalled();
      await userEvent.click(screen.getByTestId('ai-delete-open-chat'));
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete chat' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent("The chat couldn't be deleted. Please try again.");
      expect(dialog).not.toHaveTextContent('permission denied');
      expect(screen.queryByText('Chat deleted.')).not.toBeInTheDocument();
      expect(screen.getByText('Question in session-2')).toBeInTheDocument();
    });

    it('closes the full-screen chat list on a phone, so the question is not behind it', async () => {
      const restore = mockScreen(true);
      render(<PatientAIChat />);
      await openChats();
      expect(screen.getByTestId('ai-chats-panel')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Delete chat: What is HbA1c?' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('What is HbA1c?');
      expect(screen.queryByTestId('ai-chats-panel')).not.toBeInTheDocument();
      restore();
    });

    it('works in Arabic', async () => {
      await i18n.changeLanguage('ar');
      render(<PatientAIChat />);
      await userEvent.click(screen.getByRole('button', { name: /المحادثات/ }));
      await userEvent.click(screen.getByRole('button', { name: 'حذف المحادثة: What is HbA1c?' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('تختفي من محادثاتك فورًا');
    });
  });
});
