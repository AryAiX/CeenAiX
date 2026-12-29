import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import i18n from 'i18next';
import type { Conversation, Message } from '../types';
import {
  buildDirectParticipantIds,
  ConversationListItem,
  getDefaultCareConversationSubject,
  getMessagePreviewText,
  getConversationCounterpartyId,
  isClinicStaffView,
  isMissingMessagingRpcError,
  isUnreadForViewer,
  trimMessageDraft,
} from '../lib/messaging';
import { supabase } from '../lib/supabase';
import {
  messageAttachmentErrorKey,
  sendMessageWithAttachments,
  uploadMessageAttachment,
  type UploadedMessageAttachment,
} from '../lib/message-attachments';
import { announceMessagesRead } from '../lib/notification-events';

const careTeamFallback = () => i18n.t('messaging.careTeamFallback', { defaultValue: 'Care team' });
const errStartConversation = () =>
  i18n.t('messaging.errStartConversation', { defaultValue: 'Unable to start this conversation.' });
const errSendMessage = () =>
  i18n.t('messaging.errSendMessage', { defaultValue: 'Unable to send message.' });
const errLoadConversations = () =>
  i18n.t('messaging.errLoadConversations', { defaultValue: 'Unable to load conversations.' });
const errLoadMessages = () =>
  i18n.t('messaging.errLoadMessages', { defaultValue: 'Unable to load messages.' });
const errDeleteMessage = () =>
  i18n.t('messaging.errDeleteMessage', { defaultValue: 'Unable to delete message.' });
const errEditMessage = () =>
  i18n.t('messaging.errEditMessage', { defaultValue: 'Unable to edit message.' });
const errRestoreMessage = () =>
  i18n.t('messaging.errRestoreMessage', { defaultValue: 'Unable to restore the message.' });
const errAssign = () =>
  i18n.t('messaging.errAssign', { defaultValue: 'Unable to assign this conversation.' });
const errStartNotAllowed = () =>
  i18n.t('messaging.errStartNotAllowed', {
    defaultValue: 'You can only start a conversation with someone in your care team.',
  });

/**
 * QA-219: the message shown on screen is always a plain one in the UI language. Supabase errors are
 * Error objects too, so `error instanceof Error ? error.message : …` used to show the raw database
 * text (in English, even in Arabic). The details stay in the console.
 */
const plainError = (error: unknown, fallback: () => string, context: string): string => {
  console.warn(`[messaging] ${context}`, error);
  return fallback();
};

interface UserProfileRow {
  user_id: string;
  full_name: string | null;
}

interface ClinicDetailsRow {
  conversation_id: string;
  facility_id: string;
  facility_name: string | null;
  assigned_staff_id: string | null;
  assigned_staff_name: string | null;
}

interface MessagePreviewRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  sent_at: string;
  read_at: string | null;
}

interface EnsureConversationResult {
  conversationId: string | null;
  created: boolean;
}

export function useMessagingHub(userId: string | null | undefined, selectedConversationId: string | null) {
  const loadMessagesRequestRef = useRef(0);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [working, setWorking] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const activeConversationId = useMemo(() => {
    if (
      selectedConversationId &&
      conversations.some((conversation) => conversation.id === selectedConversationId)
    ) {
      return selectedConversationId;
    }

    return conversations[0]?.id ?? null;
  }, [conversations, selectedConversationId]);

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [activeConversationId, conversations]
  );

  const conversationRequestIdRef = useRef(0);

  const loadConversations = useCallback(async () => {
    if (!userId) {
      setConversations([]);
      setMessages([]);
      setConversationError(null);
      setLoadingConversations(false);
      return;
    }

    const requestId = ++conversationRequestIdRef.current;
    setLoadingConversations(true);
    setConversationError(null);

    try {
      const { data: conversationRows, error: conversationsQueryError } = await supabase
        .from('conversations')
        .select('*')
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });

      if (conversationsQueryError) {
        throw conversationsQueryError;
      }

      const safeConversations = (conversationRows ?? []) as Conversation[];
      const conversationIds = safeConversations.map((conversation) => conversation.id);
      const counterpartIds = Array.from(
        new Set(
          safeConversations
            .map((conversation) => getConversationCounterpartyId(conversation, userId))
            .filter((value): value is string => Boolean(value))
        )
      );

      const clinicConversationIds = safeConversations
        .filter((conversation) => conversation.facility_id)
        .map((conversation) => conversation.id);

      const [{ data: counterpartProfiles, error: counterpartProfilesError }, messagePreviewsResult, clinicDetailsResult] =
        await Promise.all([
          counterpartIds.length > 0
            ? supabase
                .rpc('get_conversation_counterparty_profiles', {
                  p_user_ids: counterpartIds,
                })
            : Promise.resolve({ data: [] as UserProfileRow[], error: null }),
          conversationIds.length > 0
            ? supabase
                .from('messages')
                .select('id, conversation_id, sender_id, body, sent_at, read_at')
                .in('conversation_id', conversationIds)
                .order('sent_at', { ascending: false })
            : Promise.resolve({ data: [] as MessagePreviewRow[], error: null }),
          clinicConversationIds.length > 0
            ? supabase.rpc('get_conversation_clinic_details', { p_conversation_ids: clinicConversationIds })
            : Promise.resolve({ data: [] as ClinicDetailsRow[], error: null }),
        ]);

      if (counterpartProfilesError) {
        throw counterpartProfilesError;
      }

      if (messagePreviewsResult.error) {
        throw messagePreviewsResult.error;
      }

      if (clinicDetailsResult.error) {
        throw clinicDetailsResult.error;
      }

      const clinicByConversationId = new Map<string, ClinicDetailsRow>(
        ((clinicDetailsResult.data ?? []) as ClinicDetailsRow[]).map((row) => [row.conversation_id, row])
      );
      const conversationById = new Map(safeConversations.map((conversation) => [conversation.id, conversation]));

      const profileById = new Map<string, { name: string; email: string | null }>(
        ((counterpartProfiles ?? []) as UserProfileRow[]).map((profile) => [
          profile.user_id,
          {
            name: profile.full_name?.trim() || careTeamFallback(),
            email: null,
          },
        ])
      );

      const lastMessageByConversationId = new Map<string, MessagePreviewRow>();
      const unreadCountByConversationId = new Map<string, number>();

      for (const preview of (messagePreviewsResult.data ?? []) as MessagePreviewRow[]) {
        if (!lastMessageByConversationId.has(preview.conversation_id)) {
          lastMessageByConversationId.set(preview.conversation_id, preview);
        }

        const previewConversation = conversationById.get(preview.conversation_id);
        if (previewConversation && isUnreadForViewer(previewConversation, preview, userId)) {
          unreadCountByConversationId.set(
            preview.conversation_id,
            (unreadCountByConversationId.get(preview.conversation_id) ?? 0) + 1
          );
        }
      }

      const nextConversations = safeConversations
        .map((conversation) => {
          const counterpartId = getConversationCounterpartyId(conversation, userId);
          const counterpart = counterpartId
            ? profileById.get(counterpartId) ?? { name: careTeamFallback(), email: null }
            : { name: careTeamFallback(), email: null };
          const lastMessage = lastMessageByConversationId.get(conversation.id);
          const clinicRow = clinicByConversationId.get(conversation.id);
          const staffView = isClinicStaffView(conversation, userId);
          const clinic = clinicRow
            ? {
                facilityId: clinicRow.facility_id,
                facilityName: clinicRow.facility_name?.trim() || careTeamFallback(),
                assignedStaffId: clinicRow.assigned_staff_id,
                assignedStaffName: clinicRow.assigned_staff_name?.trim() || null,
                staffView,
              }
            : null;
          // The patient or doctor sees the clinic, not whichever staff member opened the thread.
          const counterpartName = clinic && !staffView ? clinic.facilityName : counterpart.name;

          return {
            id: conversation.id,
            subject: conversation.subject,
            createdAt: conversation.created_at,
            lastMessageAt: lastMessage?.sent_at ?? conversation.last_message_at,
            lastMessagePreview: lastMessage
              ? getMessagePreviewText(lastMessage.body) ||
                // QA-622: a message with only files has no text.
                i18n.t('messageAttachments.previewOnlyFiles', { defaultValue: 'Sent a file' })
              : null,
            unreadCount: unreadCountByConversationId.get(conversation.id) ?? 0,
            counterpart: {
              id: counterpartId ?? '',
              name: counterpartName,
              email: counterpart.email,
            },
            clinic,
          };
        })
        .sort((left, right) => {
          const leftTime = new Date(left.lastMessageAt ?? left.createdAt).getTime();
          const rightTime = new Date(right.lastMessageAt ?? right.createdAt).getTime();
          return rightTime - leftTime;
        });

      if (requestId === conversationRequestIdRef.current) {
        setConversations(nextConversations);
      }
    } catch (error) {
      if (requestId === conversationRequestIdRef.current) {
        setConversationError(plainError(error, errLoadConversations, 'load conversations failed'));
      }
    } finally {
      if (requestId === conversationRequestIdRef.current) {
        setLoadingConversations(false);
      }
    }
  }, [userId]);

  const markConversationRead = useCallback(
    async (conversationId: string) => {
      const { error } = await supabase.rpc('mark_conversation_messages_read', {
        p_conversation_id: conversationId,
      });

      if (error) {
        if (!isMissingMessagingRpcError(error)) {
          setThreadError(plainError(error, errLoadMessages, 'mark as read failed'));
        }
        return;
      }

      announceMessagesRead();
      await loadConversations();
    },
    [loadConversations]
  );

  const loadMessages = useCallback(
    async (conversationId: string | null) => {
      if (!userId || !conversationId) {
        setMessages([]);
        setThreadError(null);
        setLoadingMessages(false);
        return;
      }

      const requestId = loadMessagesRequestRef.current + 1;
      loadMessagesRequestRef.current = requestId;
      setLoadingMessages(true);
      setThreadError(null);

      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .eq('is_deleted', false)
          .order('sent_at', { ascending: true });

        if (error) {
          throw error;
        }

        if (loadMessagesRequestRef.current !== requestId) {
          return;
        }

        setMessages((data ?? []) as Message[]);
        void markConversationRead(conversationId);
      } catch (error) {
        if (loadMessagesRequestRef.current === requestId) {
          setThreadError(plainError(error, errLoadMessages, 'load messages failed'));
        }
      } finally {
        if (loadMessagesRequestRef.current === requestId) {
          setLoadingMessages(false);
        }
      }
    },
    [markConversationRead, userId]
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    void loadMessages(activeConversationId);
  }, [activeConversationId, loadMessages]);

  const ensureDirectConversation = useCallback(
    async (otherUserId: string, subject?: string | null): Promise<EnsureConversationResult> => {
      if (!userId || !otherUserId) {
        return {
          conversationId: null,
          created: false,
        };
      }

      setWorking(true);
      setActionError(null);

      try {
        const effectiveSubject = subject?.trim() || getDefaultCareConversationSubject();
        const { data, error } = await supabase.rpc('get_or_create_direct_conversation', {
          p_other_user_id: otherUserId,
          p_subject: effectiveSubject,
        });

        if (error && !isMissingMessagingRpcError(error)) {
          throw error;
        }

        if (typeof data === 'string' && data) {
          await loadConversations();
          return {
            conversationId: data,
            created: false,
          };
        }

        const participantIds = buildDirectParticipantIds(userId, otherUserId);

        const { data: existingRows, error: existingRowsError } = await supabase
          .from('conversations')
          .select('id, participant_ids')
          .contains('participant_ids', participantIds)
          .order('created_at', { ascending: true })
          .limit(10);

        if (existingRowsError) {
          throw existingRowsError;
        }

        const existingConversationId =
          existingRows?.find((conversation) => {
            const ids = Array.isArray(conversation.participant_ids) ? conversation.participant_ids : [];
            return ids.length === participantIds.length && participantIds.every((participantId) => ids.includes(participantId));
          })?.id ?? null;

        if (existingConversationId) {
          await loadConversations();
          return {
            conversationId: existingConversationId,
            created: false,
          };
        }

        const { data: insertedConversation, error: insertConversationError } = await supabase
          .from('conversations')
          .insert({
            created_by: userId,
            participant_ids: participantIds,
            subject: effectiveSubject,
            last_message_at: null,
          })
          .select('id')
          .single();

        if (insertConversationError) {
          throw insertConversationError;
        }

        await loadConversations();

        return {
          conversationId: insertedConversation.id,
          created: true,
        };
      } catch (error) {
        // 42501: the database only allows a conversation with someone in the care team (QA-073)
        const notAllowed = (error as { code?: string } | null)?.code === '42501';
        setActionError(
          plainError(error, notAllowed ? errStartNotAllowed : errStartConversation, 'start conversation failed')
        );
        return {
          conversationId: null,
          created: false,
        };
      } finally {
        setWorking(false);
      }
    },
    [loadConversations, userId]
  );

  const sendMessage = useCallback(
    async (
      body: string,
      files: File[] = [],
      onUploadProgress?: (progress: { done: number; total: number } | null) => void
    ) => {
      if (!userId || !activeConversationId) {
        return false;
      }

      const trimmedBody = trimMessageDraft(body);
      if (!trimmedBody && files.length === 0) {
        return false;
      }

      setWorking(true);
      setActionError(null);

      // QA-622 / B-D02: with files, each one goes to the server first (type check, GPS removed),
      // then the message and its files are saved together.
      if (files.length > 0) {
        const conversationId = activeConversationId;
        try {
          const uploaded: UploadedMessageAttachment[] = [];
          for (const [index, file] of files.entries()) {
            onUploadProgress?.({ done: index, total: files.length });
            uploaded.push(await uploadMessageAttachment(conversationId, file));
          }
          onUploadProgress?.({ done: files.length, total: files.length });
          await sendMessageWithAttachments(conversationId, trimmedBody, uploaded);
          await Promise.all([loadConversations(), loadMessages(conversationId)]);
          return true;
        } catch (error) {
          setActionError(
            i18n.t(`messageAttachments.errors.${messageAttachmentErrorKey(error)}`, {
              defaultValue: errSendMessage(),
            })
          );
          return false;
        } finally {
          onUploadProgress?.(null);
          setWorking(false);
        }
      }

      try {
        const sentAt = new Date().toISOString();
        const { error: insertMessageError } = await supabase.from('messages').insert({
          conversation_id: activeConversationId,
          sender_id: userId,
          body: trimmedBody,
          sent_at: sentAt,
        });

        if (insertMessageError) {
          throw insertMessageError;
        }

        const { error: updateConversationError } = await supabase
          .from('conversations')
          .update({ last_message_at: sentAt })
          .eq('id', activeConversationId);

        if (updateConversationError) {
          // The message itself was inserted; the conversation timestamp
          // update is best-effort, but we expose a soft warning so callers
          // (and operators in the logs) can spot the inconsistency.
          console.warn(
            `[messaging] message sent but conversation timestamp update failed: ${updateConversationError.message}`
          );
          // QA-219: the message was sent, so no error is shown for this.
        }

        await Promise.all([loadConversations(), loadMessages(activeConversationId)]);
        return true;
      } catch (error) {
        setActionError(plainError(error, errSendMessage, 'send failed'));
        return false;
      } finally {
        setWorking(false);
      }
    },
    [activeConversationId, loadConversations, loadMessages, userId]
  );

  const deleteMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!userId) return false;
      setWorking(true);
      setActionError(null);
      try {
        const { error } = await supabase
          .from('messages')
          .update({ is_deleted: true })
          .eq('id', messageId)
          .eq('sender_id', userId);
        if (error) throw error;
        await Promise.all([loadConversations(), loadMessages(activeConversationId)]);
        return true;
      } catch (error) {
        setActionError(plainError(error, errDeleteMessage, 'delete failed'));
        return false;
      } finally {
        setWorking(false);
      }
    },
    [activeConversationId, loadConversations, loadMessages, userId]
  );

  /** QA-154: Undo after delete. Deleting is immediate, so Undo puts the message back. */
  const restoreMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!userId) return false;
      setWorking(true);
      setActionError(null);
      try {
        const { error } = await supabase
          .from('messages')
          .update({ is_deleted: false })
          .eq('id', messageId)
          .eq('sender_id', userId);
        if (error) throw error;
        await Promise.all([loadConversations(), loadMessages(activeConversationId)]);
        return true;
      } catch (error) {
        setActionError(plainError(error, errRestoreMessage, 'restore failed'));
        return false;
      } finally {
        setWorking(false);
      }
    },
    [activeConversationId, loadConversations, loadMessages, userId]
  );

  const updateMessage = useCallback(
    async (messageId: string, newBody: string): Promise<boolean> => {
      if (!userId) return false;
      const trimmedBody = trimMessageDraft(newBody);
      if (!trimmedBody) return false;
      setWorking(true);
      setActionError(null);
      try {
        const { error } = await supabase
          .from('messages')
          .update({ body: trimmedBody })
          .eq('id', messageId)
          .eq('sender_id', userId);
        if (error) throw error;
        await loadMessages(activeConversationId);
        return true;
      } catch (error) {
        setActionError(plainError(error, errEditMessage, 'edit failed'));
        return false;
      } finally {
        setWorking(false);
      }
    },
    [activeConversationId, loadMessages, userId]
  );

  /** CLN-06: assign a clinic thread to a staff member (null = unassigned). */
  const assignConversation = useCallback(
    async (conversationId: string, staffUserId: string | null): Promise<boolean> => {
      if (!userId) return false;
      setWorking(true);
      setActionError(null);
      try {
        const { error } = await supabase.rpc('clinic_assign_conversation', {
          p_conversation_id: conversationId,
          p_staff_user_id: staffUserId,
        });
        if (error) throw error;
        await loadConversations();
        return true;
      } catch (error) {
        setActionError(plainError(error, errAssign, 'assign failed'));
        return false;
      } finally {
        setWorking(false);
      }
    },
    [loadConversations, userId]
  );

  return {
    conversations,
    activeConversationId,
    activeConversation,
    messages,
    loadingConversations,
    loadingMessages,
    working,
    conversationError,
    threadError,
    actionError,
    ensureDirectConversation,
    sendMessage,
    deleteMessage,
    restoreMessage,
    updateMessage,
    assignConversation,
    refresh: loadConversations,
  };
}
