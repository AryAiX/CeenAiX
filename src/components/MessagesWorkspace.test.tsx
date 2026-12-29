import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { useDoctorPatients, useMessagingHub } from '../hooks';
import { useClinicMessageDoctors, useClinicMessagePatients } from '../hooks/use-clinic-message-contacts';
import { useMessageAttachments } from '../hooks/use-message-attachments';
import { MessageAttachmentError, openMessageAttachmentLink, startAttachmentDownload } from '../lib/message-attachments';
import { useAuth } from '../lib/auth-context';
import { MessagesWorkspace } from './MessagesWorkspace';

vi.mock('../hooks', () => ({ useMessagingHub: vi.fn(), useDoctorPatients: vi.fn() }));
vi.mock('../hooks/use-patient-care-team', () => ({
  usePatientCareTeam: () => ({ data: [], loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/use-message-attachments', () => ({ useMessageAttachments: vi.fn(() => ({})) }));
vi.mock('../lib/message-attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/message-attachments')>()),
  openMessageAttachmentLink: vi.fn(),
  startAttachmentDownload: vi.fn(),
}));
vi.mock('../hooks/use-clinic-message-contacts', () => ({
  MIN_PATIENT_SEARCH_LENGTH: 2,
  useClinicMessageDoctors: vi.fn(),
  useClinicMessagePatients: vi.fn(),
}));

const chip = (kind: string, href: string) =>
  `[[ceenaix-action:${encodeURIComponent(JSON.stringify({ kind, href }))}]]`;

const conversation = {
  id: 'conv-1',
  subject: 'Care conversation',
  createdAt: '2026-11-19T08:00:00Z',
  lastMessageAt: '2026-11-19T09:00:00Z',
  lastMessagePreview: 'Hello',
  unreadCount: 0,
  counterpart: { id: 'other-1', name: 'Other Person', email: null },
};

const hub = (messages: Array<{ id: string; sender_id: string; body: string; edited_at?: string | null }>) => ({
  conversations: [conversation],
  activeConversation: conversation,
  activeConversationId: 'conv-1',
  messages: messages.map((message) => ({ ...message, conversation_id: 'conv-1', sent_at: '2026-11-19T09:00:00Z', read_at: null })),
  loadingConversations: false,
  loadingMessages: false,
  working: false,
  conversationError: null,
  threadError: null,
  actionError: null,
  ensureDirectConversation: vi.fn(),
  sendMessage: vi.fn(),
  deleteMessage: vi.fn().mockResolvedValue(true),
  restoreMessage: vi.fn().mockResolvedValue(true),
  updateMessage: vi.fn(),
  refresh: vi.fn(),
});

let landedAt = '';
const Probe = () => {
  const location = useLocation();
  landedAt = `${location.pathname}${location.search}`;
  return null;
};

const renderAs = (role: 'patient' | 'doctor' | 'pharmacy' | 'clinic' | 'lab', path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={`/${role}/messages/:conversationId`} element={<MessagesWorkspace role={role} />} />
        <Route path="*" element={<Probe />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(async () => {
  await i18n.changeLanguage('en');
  landedAt = '';
  vi.mocked(useDoctorPatients).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
});

describe('MessagesWorkspace chip links (QA-152)', () => {
  it('does not make a forged chip from the other person clickable', () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(
      hub([{ id: 'm1', sender_id: 'other-1', body: `Please sign in ${chip('booking_link', 'https://evil.example/login')}` }]) as never
    );
    renderAs('doctor', '/doctor/messages/conv-1');
    expect(screen.getByText(/\[Link removed\]/)).toBeInTheDocument();
    expect(document.querySelector('a[href*="evil.example"]')).toBeNull();
  });

  it('opens a genuine chip inside the app, even if it was saved with another address', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(
      hub([{ id: 'm2', sender_id: 'other-1', body: `See your records ${chip('records_link', 'http://192.168.1.20:5173/patient/records')}` }]) as never
    );
    renderAs('patient', '/patient/messages/conv-1');
    const link = document.querySelector('a[href="/patient/records"]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('target')).toBeNull();
    await userEvent.click(link);
    expect(landedAt).toBe('/patient/records');
  });
});

describe('MessagesWorkspace files in messages (QA-622)', () => {
  const pdf = (name = 'results.pdf', size = 2048) => {
    const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: size });
    return file;
  };
  const attachment = (id: string, scan_status: string, file_name = 'results.pdf') => ({
    id,
    message_id: 'm1',
    file_name,
    mime_type: 'application/pdf',
    size_bytes: 2048,
    scan_status,
    created_at: '2026-11-19T09:00:00Z',
  });
  const setup = (role: 'doctor' | 'patient') => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: `${role}-1` } } as never);
    const state = hub([{ id: 'm1', sender_id: 'other-1', body: 'Here you go' }]);
    vi.mocked(useMessagingHub).mockReturnValue(state as never);
    return state;
  };

  beforeEach(() => {
    vi.mocked(useMessageAttachments).mockReturnValue({});
    vi.mocked(openMessageAttachmentLink).mockReset();
    vi.mocked(startAttachmentDownload).mockReset();
    vi.stubEnv('VITE_MESSAGE_ATTACHMENTS_ENABLED', 'true');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(['doctor', 'patient'] as const)('hides the attach button from the %s until file sharing is switched on', (role) => {
    vi.stubEnv('VITE_MESSAGE_ATTACHMENTS_ENABLED', '');
    setup(role);
    renderAs(role, `/${role}/messages/conv-1`);
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach a file' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('message-attachment-input')).not.toBeInTheDocument();
  });

  it.each(['doctor', 'patient'] as const)('lets the %s attach files and send them without text', async (role) => {
    const state = setup(role);
    state.sendMessage.mockResolvedValue(true);
    const user = userEvent.setup();
    renderAs(role, `/${role}/messages/conv-1`);

    const input = screen.getByTestId('message-attachment-input') as HTMLInputElement;
    expect(input.accept).toContain('.heic');
    expect(screen.getByRole('button', { name: 'Attach a file' })).toBeEnabled();
    await user.upload(input, [pdf('a.pdf'), pdf('b.pdf')]);

    const chosen = screen.getByRole('list', { name: 'Files to send' });
    expect(within(chosen).getByText('a.pdf')).toBeInTheDocument();
    expect(within(chosen).getAllByText('2 KB')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(state.sendMessage).toHaveBeenCalledWith('', [expect.objectContaining({ name: 'a.pdf' }), expect.objectContaining({ name: 'b.pdf' })], expect.any(Function));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Files to send' })).not.toBeInTheDocument());
  });

  it('keeps the limits: 5 files, 10 MB, and only PDF, JPG, PNG or HEIC', async () => {
    setup('patient');
    const user = userEvent.setup({ applyAccept: false });
    renderAs('patient', '/patient/messages/conv-1');
    const input = screen.getByTestId('message-attachment-input');

    await user.upload(input, ['1', '2', '3', '4', '5', '6'].map((name) => pdf(`${name}.pdf`)));
    expect(within(screen.getByRole('list', { name: 'Files to send' })).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByRole('alert')).toHaveTextContent('You can send up to 5 files in one message.');
    expect(screen.getByRole('button', { name: 'Attach a file' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove 1.pdf' }));
    await user.upload(input, [pdf('huge.pdf', 10 * 1024 * 1024 + 1)]);
    expect(screen.getByRole('alert')).toHaveTextContent('Each file can be at most 10 MB.');

    await user.upload(input, [new File(['MZ'], 'setup.exe')]);
    expect(screen.getByRole('alert')).toHaveTextContent('Only PDF, JPG, PNG or HEIC files can be sent.');
    expect(within(screen.getByRole('list', { name: 'Files to send' })).getAllByRole('listitem')).toHaveLength(4);
  });

  it('shows the upload progress while sending', async () => {
    const state = setup('doctor');
    state.sendMessage.mockImplementation(async (_body: string, _files: File[], onProgress: (value: unknown) => void) => {
      onProgress({ done: 0, total: 2 });
      return new Promise(() => undefined);
    });
    const user = userEvent.setup();
    renderAs('doctor', '/doctor/messages/conv-1');
    await user.upload(screen.getByTestId('message-attachment-input'), [pdf('a.pdf'), pdf('b.pdf')]);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Uploading file 1 of 2…');
  });

  it.each(['doctor', 'patient'] as const)('shows the %s each file of a message, locked until it is scanned', async (role) => {
    setup(role);
    vi.mocked(useMessageAttachments).mockReturnValue({
      m1: [attachment('a1', 'pending', 'waiting.pdf'), attachment('a2', 'clean', 'clean.pdf'), attachment('a3', 'infected', 'virus.pdf')],
    } as never);
    vi.mocked(openMessageAttachmentLink).mockResolvedValue('https://files.example/signed?token=1');
    const user = userEvent.setup();
    renderAs(role, `/${role}/messages/conv-1`);

    const files = screen.getByRole('list', { name: 'Files' });
    const [pending, clean, infected] = within(files).getAllByRole('listitem');
    expect(pending).toHaveTextContent('waiting.pdf');
    expect(pending).toHaveTextContent('Waiting for virus scan');
    expect(within(pending).queryByRole('button')).toBeNull();
    expect(infected).toHaveTextContent('Blocked by virus scan');
    expect(within(infected).queryByRole('button')).toBeNull();

    await user.click(within(clean).getByRole('button', { name: 'Download clean.pdf' }));
    expect(openMessageAttachmentLink).toHaveBeenCalledWith('a2');
    expect(startAttachmentDownload).toHaveBeenCalledWith('https://files.example/signed?token=1');
  });

  it('says why a file cannot be opened yet', async () => {
    setup('patient');
    vi.mocked(useMessageAttachments).mockReturnValue({ m1: [attachment('a2', 'clean')] } as never);
    vi.mocked(openMessageAttachmentLink).mockRejectedValue(new MessageAttachmentError('locked', 'scan_pending'));
    const user = userEvent.setup();
    renderAs('patient', '/patient/messages/conv-1');
    await user.click(screen.getByRole('button', { name: 'Download results.pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This file is still waiting for its virus scan.');
    expect(startAttachmentDownload).not.toHaveBeenCalled();
  });

  it('shows the file labels in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setup('patient');
    vi.mocked(useMessageAttachments).mockReturnValue({ m1: [attachment('a1', 'pending')] } as never);
    renderAs('patient', '/patient/messages/conv-1');
    expect(screen.getByRole('button', { name: 'إرفاق ملف' })).toBeInTheDocument();
    const files = screen.getByRole('list', { name: 'الملفات' });
    expect(files).toHaveTextContent('بانتظار الفحص من الفيروسات');
    expect(files).toHaveTextContent('٢ كيلوبايت');
  });
});

describe('MessagesWorkspace delete and undo (QA-154)', () => {
  const ownMessage = () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    const state = hub([{ id: 'mine', sender_id: 'doctor-1', body: 'Please ignore this' }]);
    vi.mocked(useMessagingHub).mockReturnValue(state as never);
    return state;
  };

  it('deletes straight away, so leaving the page cannot cancel it', async () => {
    const state = ownMessage();
    const { unmount } = renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.delete') }));
    expect(state.deleteMessage).toHaveBeenCalledWith('mine');
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('messaging.messageDeleted'));
    unmount();
    expect(state.restoreMessage).not.toHaveBeenCalled();
  });

  it('puts the message back with Undo', async () => {
    const state = ownMessage();
    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.delete') }));
    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.undo') }));
    expect(state.restoreMessage).toHaveBeenCalledWith('mine');
    expect(screen.getByText('Please ignore this')).toBeInTheDocument();
  });

  it('shows the message again if the delete failed', async () => {
    const state = ownMessage();
    state.deleteMessage.mockResolvedValue(false);
    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.delete') }));
    expect(await screen.findByText('Please ignore this')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('MessagesWorkspace new conversation for doctors (QA-155)', () => {
  const setup = (patients: Array<{ id: string; name: string }>) => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    const state = hub([{ id: 'm1', sender_id: 'other-1', body: 'Hello' }]);
    state.ensureDirectConversation.mockResolvedValue({ conversationId: 'conv-new' });
    vi.mocked(useMessagingHub).mockReturnValue(state as never);
    vi.mocked(useDoctorPatients).mockImplementation(
      (userId) => ({ data: userId ? patients : [], loading: false, error: null, refetch: vi.fn() }) as never
    );
    return state;
  };

  it('opens the existing conversation with a patient', async () => {
    setup([{ id: 'other-1', name: 'Other Person' }, { id: 'patient-2', name: 'Second Patient' }]);
    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('doctor.messages.newMessage') }));
    const dialog = screen.getByRole('dialog', { name: i18n.t('doctor.messages.pickerTitle') });
    expect(within(dialog).getByText(i18n.t('doctor.messages.openExisting'))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Other Person/ }));
    expect(landedAt).toBe('');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('starts a new conversation with a patient who has none yet', async () => {
    const state = setup([{ id: 'patient-2', name: 'Second Patient' }]);
    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('doctor.messages.newMessage') }));
    await userEvent.click(screen.getByRole('button', { name: /Second Patient/ }));
    expect(state.ensureDirectConversation).toHaveBeenCalledWith('patient-2', expect.any(String));
  });

  it('filters the patient list by name', async () => {
    setup([{ id: 'p1', name: 'Amal Hassan' }, { id: 'p2', name: 'Omar Khalid' }]);
    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('doctor.messages.newMessage') }));
    await userEvent.type(screen.getByPlaceholderText(i18n.t('doctor.messages.pickerSearch')), 'omar');
    expect(screen.getByRole('button', { name: /Omar Khalid/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Amal Hassan/ })).not.toBeInTheDocument();
  });

  it('only loads the patients while the picker is open', async () => {
    setup([{ id: 'p1', name: 'Amal Hassan' }]);
    vi.mocked(useDoctorPatients).mockClear();
    renderAs('doctor', '/doctor/messages/conv-1');
    expect(vi.mocked(useDoctorPatients).mock.calls.every(([userId]) => userId == null)).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: i18n.t('doctor.messages.newMessage') }));
    expect(vi.mocked(useDoctorPatients)).toHaveBeenLastCalledWith('doctor-1');
  });

  it('keeps the care-team picker for patients', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(hub([{ id: 'm1', sender_id: 'other-1', body: 'Hello' }]) as never);
    renderAs('patient', '/patient/messages/conv-1');
    await userEvent.click(screen.getByTestId('messages-new-conversation'));
    expect(screen.getByTestId('care-team-picker')).toBeInTheDocument();
    expect(screen.queryByTestId('patient-picker')).not.toBeInTheDocument();
  });
});

describe('MessagesWorkspace edited label (QA-156)', () => {
  it('shows "Edited" on changed messages, for the sender and the other person', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(
      hub([
        { id: 'mine', sender_id: 'doctor-1', body: 'Take 2 tablets', edited_at: '2026-11-19T09:05:00Z' },
        { id: 'theirs', sender_id: 'other-1', body: 'OK, thanks', edited_at: '2026-11-19T09:06:00Z' },
        { id: 'plain', sender_id: 'other-1', body: 'See you', edited_at: null },
      ]) as never
    );
    renderAs('doctor', '/doctor/messages/conv-1');
    expect(screen.getAllByText(i18n.t('messaging.edited'))).toHaveLength(2);
  });

  it('shows it in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(
      hub([{ id: 'm', sender_id: 'other-1', body: 'تم التعديل', edited_at: '2026-11-19T09:05:00Z' }]) as never
    );
    renderAs('patient', '/patient/messages/conv-1');
    expect(screen.getByText('معدّلة')).toBeInTheDocument();
  });
});

describe('MessagesWorkspace labels for pharmacy and clinic (QA-157)', () => {
  it.each(['pharmacy', 'clinic'] as const)('shows real %s text in Arabic, not label names', async (role) => {
    await i18n.changeLanguage('ar');
    vi.mocked(useAuth).mockReturnValue({ user: { id: `${role}-1` } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(hub([{ id: 'm1', sender_id: 'other-1', body: 'مرحبا' }]) as never);
    const { container } = renderAs(role, `/${role}/messages/conv-1`);
    expect(container.textContent ?? '').not.toMatch(/\b(pharmacy|clinic)\.messages\./);
    expect(screen.getByPlaceholderText(i18n.t(`${role}.messages.searchPlaceholder`))).toBeInTheDocument();
    expect(i18n.t(`${role}.messages.searchPlaceholder`)).not.toContain(`${role}.messages`);
  });
});

describe('MessagesWorkspace new conversation for clinics (QA-218)', () => {
  const setup = (
    doctors: Array<{ id: string; name: string }>,
    patients: (query: string) => Array<{ id: string; name: string }> = () => [],
    conversations = [conversation]
  ) => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'clinic-1' } } as never);
    const state = { ...hub([]), conversations, activeConversation: null, activeConversationId: null };
    state.ensureDirectConversation.mockResolvedValue({ conversationId: 'conv-new' });
    vi.mocked(useMessagingHub).mockReturnValue(state as never);
    vi.mocked(useClinicMessageDoctors).mockImplementation(
      (userId) => ({ data: userId ? doctors : [], loading: false, error: false }) as never
    );
    vi.mocked(useClinicMessagePatients).mockImplementation(
      (query) => ({ data: query.trim().length >= 2 ? patients(query) : [], loading: false, error: false }) as never
    );
    return state;
  };

  const renderClinicList = () =>
    render(
      <MemoryRouter initialEntries={['/clinic/messages']}>
        <Routes>
          <Route path="/clinic/messages" element={<MessagesWorkspace role="clinic" />} />
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    );

  it('shows a New message button on an empty Messages page', async () => {
    setup([{ id: 'doctor-1', name: 'Sara Ali' }], () => [], []);
    renderClinicList();
    await userEvent.click(screen.getByTestId('messages-empty-new-conversation'));
    const dialog = screen.getByRole('dialog', { name: 'Start a conversation' });
    expect(within(dialog).getByRole('button', { name: /Dr\. Sara Ali/ })).toBeInTheDocument();
    expect(within(dialog).getByText('Type at least 2 letters of a name or phone number to find a patient.')).toBeInTheDocument();
  });

  it('starts a conversation with one of the clinic\'s doctors', async () => {
    const state = setup([{ id: 'doctor-1', name: 'Sara Ali' }]);
    renderClinicList();
    await userEvent.click(screen.getByRole('button', { name: 'New message' }));
    await userEvent.click(screen.getByRole('button', { name: /Dr\. Sara Ali/ }));
    expect(state.ensureDirectConversation).toHaveBeenCalledWith('doctor-1', expect.any(String));
    expect(landedAt).toBe('/clinic/messages/conv-new');
  });

  it('finds a patient by search and starts a conversation', async () => {
    const state = setup([], (query) => (query.toLowerCase().includes('am') ? [{ id: 'patient-9', name: 'Amal Hassan' }] : []));
    renderClinicList();
    await userEvent.click(screen.getByRole('button', { name: 'New message' }));
    const dialog = screen.getByRole('dialog', { name: 'Start a conversation' });
    expect(within(dialog).getByText('No doctors are linked to your clinic yet.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search doctors and patients' }), 'am');
    await userEvent.click(within(dialog).getByRole('button', { name: /Amal Hassan/ }));
    expect(state.ensureDirectConversation).toHaveBeenCalledWith('patient-9', expect.any(String));
  });

  it('opens the existing conversation instead of starting a new one', async () => {
    const state = setup([{ id: 'other-1', name: 'Other Person' }]);
    renderClinicList();
    await userEvent.click(screen.getByRole('button', { name: 'New message' }));
    const dialog = screen.getByRole('dialog', { name: 'Start a conversation' });
    expect(within(dialog).getByText('Open existing conversation')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Other Person/ }));
    expect(state.ensureDirectConversation).not.toHaveBeenCalled();
    expect(landedAt).toBe('/clinic/messages/conv-1');
  });

  it('shows a plain message when the conversation cannot be started', async () => {
    const state = setup([{ id: 'doctor-1', name: 'Sara Ali' }]);
    state.ensureDirectConversation.mockResolvedValue({ conversationId: null });
    renderClinicList();
    await userEvent.click(screen.getByRole('button', { name: 'New message' }));
    await userEvent.click(screen.getByRole('button', { name: /Dr\. Sara Ali/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This conversation could not be started. Please try again.');
  });

  it('only loads the doctors while the picker is open, and closes with Escape', async () => {
    setup([{ id: 'doctor-1', name: 'Sara Ali' }]);
    vi.mocked(useClinicMessageDoctors).mockClear();
    renderClinicList();
    expect(vi.mocked(useClinicMessageDoctors)).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'New message' }));
    expect(vi.mocked(useClinicMessageDoctors)).toHaveBeenLastCalledWith('clinic-1');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('works in Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    setup([{ id: 'doctor-1', name: 'Sara Ali' }]);
    renderClinicList();
    await userEvent.click(screen.getByRole('button', { name: 'رسالة جديدة' }));
    const dialog = screen.getByRole('dialog', { name: 'بدء محادثة' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(within(dialog).getByRole('button', { name: /د\. Sara Ali/ })).toBeInTheDocument();
  });
});

describe('MessagesWorkspace draft from a link (QA-274)', () => {
  const draftText = 'Regarding Hydrocortisone 1% cream & Zinc #2 + B: ';

  const renderFromLink = (role: 'pharmacy' | 'patient', path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={`/${role}/messages`} element={<MessagesWorkspace role={role} />} />
          <Route path={`/${role}/messages/:conversationId`} element={<MessagesWorkspace role={role} />} />
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>
    );

  it.each([
    ['pharmacy', `/pharmacy/messages?patient=patient-1&draft=${encodeURIComponent(draftText)}`],
    ['patient', `/patient/messages?doctor=doctor-1&draft=${encodeURIComponent(draftText)}`],
  ] as const)('keeps the whole %s draft, with %%, & , # and +, and does not crash', async (role, path) => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: `${role}-user` } } as never);
    const state = hub([]);
    state.ensureDirectConversation.mockResolvedValue({ conversationId: 'conv-1' });
    vi.mocked(useMessagingHub).mockReturnValue(state as never);

    renderFromLink(role, path);

    await waitFor(() => expect(document.getElementById(`${role}-message-draft`)).toHaveValue(draftText));
    expect(landedAt).toBe('');
    expect(state.ensureDirectConversation).toHaveBeenCalledTimes(1);
  });
});

describe('MessagesWorkspace contact label for pharmacies (QA-278)', () => {
  it('calls the other person a contact, not always a patient, since pharmacies also talk to staff', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'pharmacy-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(hub([{ id: 'm1', sender_id: 'other-1', body: 'Hello' }]) as never);

    renderAs('pharmacy', '/pharmacy/messages/conv-1');
    // The conversation list does not assume a patient either.
    expect(screen.queryByText(/No patient email/)).not.toBeInTheDocument();
    expect(screen.getAllByText('No email on file').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.viewProfile') }));

    expect(screen.getAllByText('Contact')).toHaveLength(2);
    expect(screen.queryByText('Patient')).not.toBeInTheDocument();
  });

  it('still shows "Patient" for a doctor', async () => {
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(hub([{ id: 'm1', sender_id: 'other-1', body: 'Hello' }]) as never);

    renderAs('doctor', '/doctor/messages/conv-1');
    await userEvent.click(screen.getByRole('button', { name: i18n.t('messaging.viewProfile') }));

    expect(screen.getAllByText('Patient').length).toBeGreaterThan(0);
  });
});

describe('MessagesWorkspace for the lab (QA-606)', () => {
  it.each(['en', 'ar'] as const)('shows real lab text (%s), not label names', async (language) => {
    await i18n.changeLanguage(language);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'lab-user-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue(hub([{ id: 'm1', sender_id: 'other-1', body: 'Thanks, re-ordered.' }]) as never);
    const { container } = renderAs('lab', '/lab/messages/conv-1');
    expect(container.textContent ?? '').not.toMatch(/\blab\.messages\./);
    expect(screen.getByPlaceholderText(i18n.t('lab.messages.searchPlaceholder'))).toBeInTheDocument();
    expect(i18n.t('lab.messages.searchPlaceholder')).not.toContain('lab.messages');
    expect(screen.getByText('Thanks, re-ordered.')).toBeInTheDocument();
  });

  it('never starts a conversation from the address (only from a lab order)', async () => {
    const ensureDirectConversation = vi.fn();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'lab-user-1' } } as never);
    vi.mocked(useMessagingHub).mockReturnValue({ ...hub([]), ensureDirectConversation } as never);
    renderAs('lab', '/lab/messages/conv-1?patient=patient-9&doctor=doctor-9');
    await screen.findByPlaceholderText(i18n.t('lab.messages.searchPlaceholder'));
    expect(ensureDirectConversation).not.toHaveBeenCalled();
  });
});
