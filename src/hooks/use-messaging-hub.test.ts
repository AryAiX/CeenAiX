import { act, renderHook, waitFor } from '@testing-library/react';
import { PostgrestError } from '@supabase/postgrest-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { MESSAGES_READ_EVENT } from '../lib/notification-events';
import { MessageAttachmentError, sendMessageWithAttachments, uploadMessageAttachment } from '../lib/message-attachments';
import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import { useMessagingHub } from './use-messaging-hub';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../lib/message-attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/message-attachments')>()),
  uploadMessageAttachment: vi.fn(),
  sendMessageWithAttachments: vi.fn(),
}));

/** Supabase errors are real Error objects (PostgrestError extends Error). */
const dbError = (message: string, code = 'XX000') => new PostgrestError({ message, code, details: '', hint: '' });

const CONVERSATION = {
  id: 'conv-1',
  created_by: 'me',
  participant_ids: ['me', 'other'],
  subject: 'Care conversation',
  created_at: '2026-11-19T08:00:00Z',
  last_message_at: '2026-11-19T09:00:00Z',
};

let rpcResults: Record<string, { data: unknown; error: unknown }>;
let messageInsertError: unknown;
let conversationUpdateError: unknown;
let conversationsLoadError: unknown;
let conversationsData: unknown[];
let messagesData: unknown[];

const mockSupabase = () => {
  vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
    Promise.resolve(rpcResults[name] ?? { data: null, error: null })) as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table === 'conversations') {
      const builder = createSupabaseQueryBuilder({
        data: conversationsLoadError ? null : conversationsData,
        error: conversationsLoadError,
      });
      builder.update = vi.fn(() => createSupabaseQueryBuilder({ data: null, error: conversationUpdateError }));
      return builder;
    }
    const builder = createSupabaseQueryBuilder({ data: messagesData, error: null });
    builder.insert = vi.fn(() => createSupabaseQueryBuilder({ data: null, error: messageInsertError }));
    return builder;
  }) as never);
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  rpcResults = {
    get_conversation_counterparty_profiles: { data: [{ user_id: 'other', full_name: 'Other Person' }], error: null },
  };
  messageInsertError = null;
  conversationUpdateError = null;
  conversationsLoadError = null;
  conversationsData = [CONVERSATION];
  messagesData = [];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockSupabase();
});

afterEach(async () => {
  vi.mocked(supabase.from).mockReset();
  vi.mocked(supabase.rpc).mockReset();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const loaded = async () => {
  const hook = renderHook(() => useMessagingHub('me', 'conv-1'));
  await waitFor(() => expect(hook.result.current.loadingConversations).toBe(false));
  return hook;
};

describe('useMessagingHub error messages (QA-219)', () => {
  it('shows a plain message, not the database text, when a message cannot be sent', async () => {
    messageInsertError = dbError('new row violates row-level security policy for table "messages"', '42501');
    const { result } = await loaded();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendMessage('Hello');
    });
    expect(sent).toBe(false);
    expect(result.current.actionError).toBe('Unable to send message.');
  });

  it('says why a conversation cannot be started when the person is not in the care team', async () => {
    rpcResults.get_or_create_direct_conversation = {
      data: null,
      error: dbError('You can only start a conversation with your care team.', '42501'),
    };
    const { result } = await loaded();

    await act(async () => {
      await result.current.ensureDirectConversation('stranger');
    });
    expect(result.current.actionError).toBe('You can only start a conversation with someone in your care team.');
  });

  it('uses a general message for other start failures', async () => {
    rpcResults.get_or_create_direct_conversation = { data: null, error: dbError('connection reset by peer') };
    const { result } = await loaded();

    await act(async () => {
      await result.current.ensureDirectConversation('someone');
    });
    expect(result.current.actionError).toBe('Unable to start this conversation.');
  });

  it('shows the message in Arabic when the portal is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    messageInsertError = dbError('permission denied for table messages', '42501');
    const { result } = await loaded();

    await act(async () => {
      await result.current.sendMessage('مرحبا');
    });
    expect(result.current.actionError).toBe('تعذّر إرسال الرسالة.');
  });

  it('shows no error when the message was sent and only the conversation time could not be updated', async () => {
    conversationUpdateError = dbError('permission denied for table conversations', '42501');
    const { result } = await loaded();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendMessage('Hello');
    });
    expect(sent).toBe(true);
    expect(result.current.actionError).toBeNull();
  });

  it('keeps the database text out of the conversation list error too', async () => {
    conversationsLoadError = dbError('relation "public.conversations" does not exist', '42P01');
    const { result } = await loaded();
    expect(result.current.conversationError).toBe('Unable to load conversations.');
  });
});

describe('useMessagingHub read announcements (QA-220)', () => {
  it('announces that messages were read when a conversation is opened, so badges can update', async () => {
    const listener = vi.fn();
    window.addEventListener(MESSAGES_READ_EVENT, listener);
    try {
      await loaded();
      await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('mark_conversation_messages_read', { p_conversation_id: 'conv-1' }));
      await waitFor(() => expect(listener).toHaveBeenCalled());
    } finally {
      window.removeEventListener(MESSAGES_READ_EVENT, listener);
    }
  });

  it('does not announce anything when marking as read fails', async () => {
    rpcResults.mark_conversation_messages_read = { data: null, error: dbError('permission denied', '42501') };
    const listener = vi.fn();
    window.addEventListener(MESSAGES_READ_EVENT, listener);
    try {
      await loaded();
      await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('mark_conversation_messages_read', { p_conversation_id: 'conv-1' }));
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(MESSAGES_READ_EVENT, listener);
    }
  });
});

describe('useMessagingHub shared clinic inbox (CLN-06)', () => {
  const CLINIC_THREAD = {
    ...CONVERSATION,
    id: 'clinic-thread',
    created_by: 'former-staff',
    participant_ids: ['former-staff', 'patient-1'],
    facility_id: 'f1',
    counterparty_user_id: 'patient-1',
    assigned_staff_id: 'me',
  };
  const MESSAGES = [
    { id: 'm2', conversation_id: 'clinic-thread', sender_id: 'colleague', body: 'We will call you', sent_at: '2026-11-19T09:00:00Z', read_at: null },
    { id: 'm1', conversation_id: 'clinic-thread', sender_id: 'patient-1', body: 'Hello', sent_at: '2026-11-19T08:30:00Z', read_at: null },
  ];
  const DETAILS = {
    data: [
      { conversation_id: 'clinic-thread', facility_id: 'f1', facility_name: 'Marina Clinic', assigned_staff_id: 'me', assigned_staff_name: 'Me Staff' },
    ],
    error: null,
  };

  it('shows staff the patient as the other side and counts only the patient as unread', async () => {
    conversationsData = [CLINIC_THREAD];
    messagesData = MESSAGES;
    rpcResults.get_conversation_clinic_details = DETAILS;
    rpcResults.get_conversation_counterparty_profiles = { data: [{ user_id: 'patient-1', full_name: 'Pat One' }], error: null };

    const { result } = renderHook(() => useMessagingHub('me', null));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    const [thread] = result.current.conversations;
    expect(thread.counterpart).toMatchObject({ id: 'patient-1', name: 'Pat One' });
    expect(thread.unreadCount).toBe(1);
    expect(thread.clinic).toMatchObject({ facilityName: 'Marina Clinic', assignedStaffName: 'Me Staff', staffView: true });
    expect(supabase.rpc).toHaveBeenCalledWith('get_conversation_clinic_details', { p_conversation_ids: ['clinic-thread'] });
  });

  it('shows the patient the clinic name, not the staff member who opened the thread', async () => {
    conversationsData = [CLINIC_THREAD];
    messagesData = MESSAGES;
    rpcResults.get_conversation_clinic_details = DETAILS;
    rpcResults.get_conversation_counterparty_profiles = { data: [{ user_id: 'former-staff', full_name: 'Former Staff' }], error: null };

    const { result } = renderHook(() => useMessagingHub('patient-1', null));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    const [thread] = result.current.conversations;
    expect(thread.counterpart.name).toBe('Marina Clinic');
    expect(thread.unreadCount).toBe(1);
    expect(thread.clinic?.staffView).toBe(false);
  });

  it('assigns through clinic_assign_conversation', async () => {
    conversationsData = [CLINIC_THREAD];
    rpcResults.get_conversation_clinic_details = DETAILS;
    const { result } = renderHook(() => useMessagingHub('me', null));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    await act(async () => {
      expect(await result.current.assignConversation('clinic-thread', 'colleague')).toBe(true);
    });
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_assign_conversation', {
      p_conversation_id: 'clinic-thread',
      p_staff_user_id: 'colleague',
    });
  });

  it('does not ask for clinic details when there are no clinic threads', async () => {
    const { result } = renderHook(() => useMessagingHub('me', null));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    expect(result.current.conversations[0].clinic).toBeNull();
    expect(supabase.rpc).not.toHaveBeenCalledWith('get_conversation_clinic_details', expect.anything());
  });
});

describe('useMessagingHub files in messages (QA-622)', () => {
  const file = (name: string) => new File(['x'], name, { type: 'application/pdf' });

  it('uploads each file, then sends the message with them, reporting progress', async () => {
    vi.mocked(uploadMessageAttachment).mockImplementation(async (_conversationId, picked) => ({
      path: `conv-1/me/${picked.name}`,
      name: picked.name,
    }));
    vi.mocked(sendMessageWithAttachments).mockResolvedValue('msg-1');
    const progress = vi.fn();
    const { result } = await loaded();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendMessage('  ', [file('a.pdf'), file('b.pdf')], progress);
    });

    expect(sent).toBe(true);
    expect(uploadMessageAttachment).toHaveBeenNthCalledWith(1, 'conv-1', expect.objectContaining({ name: 'a.pdf' }));
    expect(uploadMessageAttachment).toHaveBeenNthCalledWith(2, 'conv-1', expect.objectContaining({ name: 'b.pdf' }));
    expect(sendMessageWithAttachments).toHaveBeenCalledWith('conv-1', '', [
      { path: 'conv-1/me/a.pdf', name: 'a.pdf' },
      { path: 'conv-1/me/b.pdf', name: 'b.pdf' },
    ]);
    expect(progress.mock.calls.map(([value]) => value)).toEqual([
      { done: 0, total: 2 },
      { done: 1, total: 2 },
      { done: 2, total: 2 },
      null,
    ]);
  });

  it('does not send the message when a file is refused, and says why', async () => {
    vi.mocked(uploadMessageAttachment).mockRejectedValue(new MessageAttachmentError('bad', 'file_type'));
    const { result } = await loaded();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendMessage('See file', [file('a.pdf')]);
    });

    expect(sent).toBe(false);
    expect(sendMessageWithAttachments).not.toHaveBeenCalled();
    expect(result.current.actionError).toBe('Only PDF, JPG, PNG or HEIC files can be sent.');
  });

  it('shows "Sent a file" in the list for a message with only files', async () => {
    messagesData = [
      { id: 'm1', conversation_id: 'conv-1', sender_id: 'other', body: '', sent_at: '2026-11-19T09:00:00Z', read_at: null },
    ];
    const { result } = await loaded();
    await waitFor(() => expect(result.current.conversations[0]?.lastMessagePreview).toBe('Sent a file'));
  });
});
