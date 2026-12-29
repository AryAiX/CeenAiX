import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppLook } from '../../lib/app-look';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Info,
  Loader2,
  Moon,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  Share2,
  ShieldAlert,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useNavigate } from 'react-router-dom';
import { usePatientPreVisitAssessments, usePatientDashboard } from '../../hooks';
import { usePatientAiChat } from '../../hooks/use-patient-ai-chat';
import { useIsPhone } from '../../hooks/use-is-phone';
import { useQuery } from '../../hooks/use-query';
import { canRecordVoice, useVoiceMessage } from '../../hooks/use-voice-message';
import {
  type AiChatAssistantMetadata,
  invokeAiChat,
  type AiChatFileAttachment,
  type AiChatStoredAttachment,
  removeAiChatAttachments,
  uploadAiChatAttachment,
} from '../../lib/ai';
import { AiChatReplyBlockedError, isAiChatReplyBlocked } from '../../lib/ai-content-filter';
import {
  type AiChatFeedbackRating,
  buildAiChatTranscript,
  copyText,
  fetchAiChatMessageFeedback,
  hideAiChat,
  setAiChatMessageFeedback,
  shareOrCopyText,
} from '../../lib/ai-chat-actions';
import { useAuth } from '../../lib/auth-context';
import { hasAiDataConsent, withdrawAiDataConsent } from '../../lib/ai-consent';
import { selectMedicalCitations } from '../../lib/medical-citations';
import { AiDataConsentCard } from '../../components/ai/AiDataConsentCard';
import { MedicalSources } from '../../components/ai/MedicalSources';
import { VoiceMessageButton, VoiceMessagePanel } from '../../components/ai/VoiceMessage';
import { BotFace } from '../../components/ai/BotFace';
import { APP_DIAL_SMALL } from '../../components/app-shell/app-art-data';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { ui } from '../../components/patient-ui/ui';
import { dateTimeFormatWithNumerals, formatLocaleDecimal, formatLocaleDigits, localePercentSign, localeUnit, resolveLocale } from '../../lib/i18n-ui';
import {
  applyCanonicalUpdateRequests,
  dismissCanonicalUpdateRequests,
  fetchCanonicalUpdateRequests,
  formatCanonicalValueForReview,
} from '../../lib/canonical-record-updates';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';

const AI_SAFETY_SEEN_KEY = 'ceenaix.ai.safetySeen';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  attachments: AiChatStoredAttachment[];
}

const PATIENT_AI_STARTER_ID = 'patient-ai-starter';
// Only replies saved in the database have a real id (the greeting and messages still being sent do not), and only those can be rated.
const SAVED_MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Ask CeenAI light / dark switch (rezhina, 3 Dec 2026): dark by default, remembered in this browser only (never saved to the account).
const AI_THEME_STORAGE_KEY = 'ceenaix.askCeenai.theme';

const readStoredAiTheme = (): 'dark' | 'light' => {
  try {
    return window.localStorage.getItem(AI_THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
};

const formatTimestamp = (value: string, language: string) => {
  const locale = resolveLocale(language);
  return new Date(value).toLocaleTimeString(
    locale,
    dateTimeFormatWithNumerals(language, {
      hour: '2-digit',
      minute: '2-digit',
    })
  );
};

const formatShortDate = (value: string, language: string) => {
  const locale = resolveLocale(language);
  return new Date(value).toLocaleDateString(
    locale,
    dateTimeFormatWithNumerals(language, {
      month: 'short',
      day: 'numeric',
    })
  );
};

const getFileAttachments = (message: ChatMessage) =>
  message.attachments.filter((attachment) => attachment.type === 'uploaded_file') as AiChatFileAttachment[];

const getAssistantMetadata = (message: ChatMessage) =>
  message.attachments.find((attachment) => attachment.type === 'response_metadata') as
    | AiChatAssistantMetadata
    | undefined;

const getHistoryBadges = (message: ChatMessage) => {
  const metadata = getAssistantMetadata(message);

  if (!metadata?.usedPatientContext || metadata.evidence.length === 0) {
    return [];
  }

  return Array.from(new Set(metadata.evidence.map((evidence) => evidence.title.trim()).filter(Boolean))).slice(0, 3);
};

const getSuggestedActions = (message: ChatMessage) => getAssistantMetadata(message)?.suggestedActions ?? [];

const classifyHba1c = (latest: number | null | undefined, previous: number | null | undefined) => {
  if (latest === null || latest === undefined) {
    return null;
  }

  // First reading: we have nothing to compare against, so call it out as a
  // baseline rather than mislabelling it 'stable' (which implied a trend
  // when there was none).
  if (previous === null || previous === undefined) {
    return 'baseline' as const;
  }

  const delta = latest - previous;

  if (delta <= -0.2) {
    return 'improving' as const;
  }

  if (delta >= 0.2) {
    return 'rising' as const;
  }

  return 'stable' as const;
};

const classifyBloodPressure = (systolic: number | null | undefined, diastolic: number | null | undefined) => {
  if (!systolic || !diastolic) {
    return null;
  }

  if (systolic < 130 && diastolic < 85) {
    return 'controlled' as const;
  }

  if (systolic < 140 && diastolic < 90) {
    return 'elevated' as const;
  }

  return 'uncontrolled' as const;
};

export const PatientAIChat: React.FC = () => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language ?? 'en';

  const starterMessage = useMemo<ChatMessage>(
    () => ({
      id: PATIENT_AI_STARTER_ID,
      role: 'assistant',
      content: t('patient.aiChat.starterContent'),
      createdAt: new Date(0).toISOString(),
      attachments: [],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- include i18n.language so greeting updates on locale switch
    [t, i18n.language]
  );

  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const aiConsentGiven = hasAiDataConsent(user);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const { data, loading, error, refetch } = usePatientAiChat(user?.id, selectedSessionId);
  const { data: preVisitAssessmentsData } = usePatientPreVisitAssessments(user?.id);
  const { data: dashboardData } = usePatientDashboard(user?.id, lang);
  const preVisitAssessments = preVisitAssessmentsData ?? [];

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const [aiTheme, setAiTheme] = useState<'dark' | 'light'>(readStoredAiTheme);
  // App look (phone app): this page follows the app's own Dark mode setting (light by default), so the page's
  // sun / moon button is not shown there. On the website nothing changes.
  const appLook = useAppLook();
  // Phone app only (Parnia's review #20, #21, #23, #24, #32); the website keeps design-principles' look.
  const appMode = appLook.app;
  const isDarkTheme = appLook.look ? appLook.dark : aiTheme === 'dark';
  const toggleTheme = () => {
    const next = isDarkTheme ? 'light' : 'dark';
    setAiTheme(next);
    try {
      window.localStorage.setItem(AI_THEME_STORAGE_KEY, next);
    } catch {
      // Private browsing can block storage; the switch still works for this visit.
    }
  };
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  // It grows the message box with what the patient types, up to its 120px max, and shrinks it back after sending.
  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 120) + 'px';
  }, [input]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const isPhone = useIsPhone();
  // App look: Chats, delete and export sit in the app's top row beside the bell (the slot is in PortalShell),
  // so the page does not spend a second row on them. The slot only exists, and is only visible, in the phone app.
  const [appToolsSlot, setAppToolsSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!appLook.app) {
      setAppToolsSlot(null);
      return undefined;
    }
    const find = () => {
      const slot = document.getElementById('cx-app-top-tools');
      setAppToolsSlot(slot && slot.parentElement && slot.parentElement.offsetParent !== null ? slot : null);
    };
    find();
    window.addEventListener('resize', find);
    return () => window.removeEventListener('resize', find);
  }, [appLook.app]);
  // QA-643 (B-M08): the chat the patient is about to delete. It is hidden at once, not erased.
  const [chatToDelete, setChatToDelete] = useState<{ id: string; preview: string } | null>(null);
  const [isDeletingChat, setIsDeletingChat] = useState(false);
  const [deleteChatFailed, setDeleteChatFailed] = useState(false);
  const [recordUpdateFeedback, setRecordUpdateFeedback] = useState<string | null>(null);
  const [isApplyingRecordUpdates, setIsApplyingRecordUpdates] = useState(false);
  const [feedbackByMessageId, setFeedbackByMessageId] = useState<Record<string, AiChatFeedbackRating>>({});
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  // One short status line for copy, share, export and feedback results; a tooltip can't be seen on a phone.
  const [actionNotice, setActionNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const actionNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showActionNotice = (text: string, tone: 'ok' | 'error' = 'ok') => {
    if (actionNoticeTimer.current) clearTimeout(actionNoticeTimer.current);
    setActionNotice({ text, tone });
    actionNoticeTimer.current = setTimeout(() => setActionNotice(null), 3000);
  };

  useEffect(
    () => () => {
      if (actionNoticeTimer.current) clearTimeout(actionNoticeTimer.current);
    },
    []
  );

  const savedAssistantIds = useMemo(
    () =>
      messages
        .filter((message) => message.role === 'assistant' && SAVED_MESSAGE_ID.test(message.id))
        .map((message) => message.id),
    [messages]
  );
  const savedAssistantIdsKey = savedAssistantIds.join(',');

  useEffect(() => {
    if (!user || savedAssistantIds.length === 0) {
      return;
    }
    let cancelled = false;
    fetchAiChatMessageFeedback(savedAssistantIds)
      .then((ratings) => {
        if (!cancelled) setFeedbackByMessageId((current) => ({ ...current, ...ratings }));
      })
      .catch(() => {
        // Ratings are optional; if they can't load, the buttons simply start unselected.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- savedAssistantIdsKey stands for savedAssistantIds
  }, [user?.id, savedAssistantIdsKey]);

  const sessions = data?.sessions ?? [];
  // Empty when we have no name, so the greeting uses its own no-name wording instead of the English word "there" (which also showed in Arabic).
  const firstName = useMemo(() => {
    const fromProfile = profile?.first_name?.trim() || profile?.full_name?.trim().split(/\s+/)[0];
    const fromEmail = user?.email?.split('@')[0];
    return fromProfile || fromEmail || '';
  }, [profile?.first_name, profile?.full_name, user?.email]);

  const { data: pendingCanonicalUpdatesData, refetch: refetchCanonicalUpdates } = useQuery(
    async () => {
      if (!user?.id) {
        return [];
      }

      return fetchCanonicalUpdateRequests({
        patientId: user.id,
        sourceKind: 'ai_chat_message',
        status: 'pending',
      });
    },
    [user?.id ?? '', selectedSessionId ?? '']
  );
  const pendingCanonicalUpdates = (pendingCanonicalUpdatesData ?? []).filter((update) => {
    if (!selectedSessionId) {
      return false;
    }

    const sessionUserMessageIds = new Set(
      messages.filter((message) => message.role === 'user').map((message) => message.id)
    );

    if (sessionUserMessageIds.has(update.sourceRecordId)) {
      return true;
    }

    return (
      typeof update.metadata.sessionId === 'string' && update.metadata.sessionId === selectedSessionId
    );
  });

  // Track the last user-driven session selection so the "clear stale
  // messages" effect can fire on real session-switches (sidebar click) but
  // skip the synthetic session id change that happens inside
  // `handleSendMessage` when a brand-new session is created.
  const lastSelectedSessionRef = useRef<string | null>(null);
  useEffect(() => {
    if (isSending) {
      // Mid-send a new session id may be assigned by the server response;
      // keep the optimistic message + assistant reply visible until the
      // refetch lands.
      lastSelectedSessionRef.current = selectedSessionId;
      return;
    }
    if (selectedSessionId === null) {
      setMessages([starterMessage]);
      lastSelectedSessionRef.current = null;
      return;
    }
    if (lastSelectedSessionRef.current === selectedSessionId) {
      return;
    }
    lastSelectedSessionRef.current = selectedSessionId;
    // The user switched threads — wipe the previous transcript so no message
    // from the prior session leaks into the new one while the fetch is in
    // flight.
    setMessages([]);
  }, [isSending, selectedSessionId, starterMessage]);

  useEffect(() => {
    if (loading || isSending) {
      return;
    }

    if (selectedSessionId === null) {
      setMessages([starterMessage]);
      return;
    }

    if (data?.sessionId !== selectedSessionId) {
      return;
    }

    setMessages(data.messages.length > 0 ? data.messages : []);
  }, [data, isSending, loading, selectedSessionId, starterMessage]);

  // Phone app (Parnia's review #20): the safety note shows once per session (read once here, remembered below).
  // The website always shows the full note.
  const [showSafetyNote] = useState(() => {
    if (!appMode) return true;
    try {
      return window.sessionStorage.getItem(AI_SAFETY_SEEN_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [safetyExpanded, setSafetyExpanded] = useState(false);
  useEffect(() => {
    if (!appMode) return;
    try {
      window.sessionStorage.setItem(AI_SAFETY_SEEN_KEY, '1');
    } catch {
      /* the note simply shows again next time */
    }
  }, [appMode]);

  // A small round arrow button shows when the chat is scrolled up, and jumps to the newest message (like other chat apps).
  // Phone app (Parnia's review #21): only after the person has scrolled UP themselves, never just because the start
  // screen is longer than the phone (the arrow then sat on the suggested questions).
  const [showJumpToEnd, setShowJumpToEnd] = useState(false);
  const lastScrollTopRef = useRef(0);
  const scrolledUpRef = useRef(false);
  const updateJumpToEnd = () => {
    const area = scrollAreaRef.current;
    if (!area) return;
    const fromEnd = area.scrollHeight - area.scrollTop - area.clientHeight;
    if (!appMode) {
      setShowJumpToEnd(fromEnd > 40);
      return;
    }
    if (fromEnd <= 40) scrolledUpRef.current = false;
    else if (area.scrollTop < lastScrollTopRef.current - 4) scrolledUpRef.current = true;
    lastScrollTopRef.current = area.scrollTop;
    setShowJumpToEnd(scrolledUpRef.current && fromEnd > 40);
  };
  const jumpToEnd = () => {
    const area = scrollAreaRef.current;
    if (typeof area?.scrollTo === 'function') area.scrollTo({ top: area.scrollHeight, behavior: 'smooth' });
  };

  const scrollToTop = () => {
    if (typeof scrollAreaRef.current?.scrollTo === 'function') {
      scrollAreaRef.current.scrollTo({ top: 0 });
    }
  };

  useEffect(() => {
    // The start screen opens at the top, at "Hi …!" (demo v21); a conversation scrolls to its newest message.
    if (messages.length === 1 && messages[0]?.id === PATIENT_AI_STARTER_ID) {
      scrollToTop();
      return;
    }
    if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages]);

  // Re-check the arrow button when the content or the window size changes.
  useEffect(() => {
    updateJumpToEnd();
    window.addEventListener('resize', updateJumpToEnd);
    return () => window.removeEventListener('resize', updateJumpToEnd);
  });

  // After "I agree" the page opens at the top, not where the permission text was scrolled to.
  useEffect(() => {
    if (aiConsentGiven) scrollToTop();
  }, [aiConsentGiven]);

  const outstandingPreVisitAssessment =
    preVisitAssessments.find(
      (assessment) => assessment.status === 'not_started' || assessment.status === 'in_progress'
    ) ?? null;

  const showStarterOptions =
    !loading &&
    !error &&
    messages.length === 1 &&
    messages[0]?.id === PATIENT_AI_STARTER_ID &&
    !isSending;

  const startNewSession = () => {
    setSelectedSessionId(null);
    setMessages([starterMessage]);
    setInput('');
    setPendingFiles([]);
    setSendError(null);
    setIsHistoryOpen(false);
  };

  const handleFileSelection = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.target.files ?? []);

    if (selectedFiles.length === 0) {
      return;
    }

    setPendingFiles((currentFiles) => {
      const oversized = selectedFiles.find((file) => file.size > 10 * 1024 * 1024);
      if (oversized) {
        setSendError(
          t('ai.errors.attachmentTooLarge')
        );
        return currentFiles;
      }

      return [...currentFiles, ...selectedFiles].slice(0, 4);
    });
    event.target.value = '';
  };

  const handleRemovePendingFile = (fileName: string) => {
    setPendingFiles((currentFiles) => currentFiles.filter((file) => file.name !== fileName));
  };

  const handleSendMessage = async (options?: { submittedMessage?: string }) => {
    const nextMessage = (options?.submittedMessage ?? input).trim();

    if (!user) {
      setSendError(t('patient.aiChat.signInError'));
      return;
    }

    if (!nextMessage || isSending || !aiConsentGiven) {
      return;
    }

    let uploadedAttachments: AiChatFileAttachment[] = [];
    let invokeSucceeded = false;
    const attachmentsBeforeSend = pendingFiles;
    const optimisticUserMessageId = `temp-user-${Date.now()}`;
    try {
      setSendError(null);
      setIsSending(true);

      uploadedAttachments =
        pendingFiles.length > 0
          ? await Promise.all(pendingFiles.map((file) => uploadAiChatAttachment(user.id, file)))
          : [];

      const optimisticUserMessage: ChatMessage = {
        id: optimisticUserMessageId,
        role: 'user',
        content: nextMessage,
        createdAt: new Date().toISOString(),
        attachments: uploadedAttachments,
      };

      setMessages((currentMessages) => {
        const nextMessages =
          selectedSessionId === null
            ? currentMessages.filter((message) => message.id !== PATIENT_AI_STARTER_ID)
            : currentMessages;
        return [...nextMessages, optimisticUserMessage];
      });
      setInput('');
      setPendingFiles([]);

      const response = await invokeAiChat({
        message: nextMessage,
        sessionId: selectedSessionId,
        attachments: uploadedAttachments,
        usePatientContext: true,
        mode: 'chat',
      });
      invokeSucceeded = true;

      const previousSessionId = selectedSessionId;
      setSelectedSessionId(response.sessionId);
      setRecordUpdateFeedback(null);
      setMessages((currentMessages) => [
        ...currentMessages,
        {
          id: response.assistantMessage.id,
          role: 'assistant',
          content: response.assistantMessage.content,
          createdAt: response.assistantMessage.createdAt,
          attachments: response.assistantMessage.attachments,
        },
      ]);

      // Always refresh after a successful exchange: when previousSessionId was
      // null the call we just made *created* the session, so the session list
      // needs to pick it up. When it was not null we may also have advanced
      // the same thread; either way the panel should reload.
      if (previousSessionId !== null || response.sessionId) {
        await refetch();
      }

      await refetchCanonicalUpdates();
    } catch (sendFailure) {
      if (sendFailure instanceof AiChatReplyBlockedError) {
        // The message and its attachments are saved; only the AI reply was blocked.
        const turn = sendFailure.turn;
        setMessages((currentMessages) =>
          currentMessages.map((message) =>
            message.id === optimisticUserMessageId
              ? turn
                ? { ...message, ...turn.userMessage }
                : { ...message, attachments: [...message.attachments, { type: 'ai_reply_blocked', reason: 'content_filtered' }] }
              : message
          )
        );
        if (turn) {
          setSelectedSessionId(turn.sessionId);
          await refetch();
        }
        return;
      }
      setSendError(sendFailure instanceof Error ? sendFailure.message : t('patient.aiChat.sendError'));
      setMessages((currentMessages) =>
        currentMessages.filter((message) => !message.id.startsWith('temp-user-'))
      );
      if (!options?.submittedMessage) {
        setInput(nextMessage);
      }
      setPendingFiles(attachmentsBeforeSend);
      // The invoke or one of the surrounding writes failed after we already
      // pushed attachments into storage. Clean them up so we don't leak
      // orphan objects into the medical-files bucket.
      if (!invokeSucceeded && uploadedAttachments.length > 0) {
        await removeAiChatAttachments(uploadedAttachments);
      }
    } finally {
      setIsSending(false);
    }
  };

  // QA-644 (B-M05): the text of a voice message goes into the box. The patient checks it and sends it.
  const [voiceSupported] = useState(canRecordVoice);
  const voice = useVoiceMessage((text) => {
    setInput((current) => `${current.trimEnd()}${current.trim() ? ' ' : ''}${text}`.slice(0, FORM_FIELD_LIMITS.chatMessage));
    showActionNotice(t('patient.aiChat.voice.ready'));
    textareaRef.current?.focus();
  });

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await handleSendMessage();
  };

  const handleApplyPendingUpdates = async () => {
    try {
      setIsApplyingRecordUpdates(true);
      setRecordUpdateFeedback(null);
      await applyCanonicalUpdateRequests(pendingCanonicalUpdates.map((update) => update.id));
      setRecordUpdateFeedback(t('patient.aiChat.recordUpdateOk'));
      await refetchCanonicalUpdates();
      await refetch();
    } catch (applyError) {
      setRecordUpdateFeedback(
        applyError instanceof Error ? applyError.message : t('patient.aiChat.recordUpdateFail')
      );
    } finally {
      setIsApplyingRecordUpdates(false);
    }
  };

  const handleDismissPendingUpdates = async () => {
    try {
      setIsApplyingRecordUpdates(true);
      setRecordUpdateFeedback(null);
      await dismissCanonicalUpdateRequests(pendingCanonicalUpdates.map((update) => update.id));
      setRecordUpdateFeedback(t('patient.aiChat.dismissed'));
      await refetchCanonicalUpdates();
    } catch (dismissError) {
      setRecordUpdateFeedback(
        dismissError instanceof Error ? dismissError.message : t('patient.aiChat.dismissFail')
      );
    } finally {
      setIsApplyingRecordUpdates(false);
    }
  };

  const askToDeleteChat = (sessionId: string | null) => {
    if (!sessionId || isSending) return;
    setDeleteChatFailed(false);
    // On a phone the chat list covers the whole screen, and the question would open behind it.
    if (isPhone || appToolsSlot) setIsHistoryOpen(false);
    setChatToDelete({ id: sessionId, preview: sessions.find((session) => session.id === sessionId)?.preview ?? '' });
  };

  const handleDeleteChat = async () => {
    if (!chatToDelete || isDeletingChat) return;
    setIsDeletingChat(true);
    setDeleteChatFailed(false);
    try {
      await hideAiChat(chatToDelete.id);
    } catch (deleteError) {
      console.error('[ai-chat] delete failed:', deleteError);
      setDeleteChatFailed(true);
      return;
    } finally {
      setIsDeletingChat(false);
    }
    if (chatToDelete.id === selectedSessionId) startNewSession();
    setChatToDelete(null);
    showActionNotice(t('patient.aiChat.deleteChatDone'));
    void refetch();
    void refetchCanonicalUpdates();
  };

  const handleCopyMessage = async (message: ChatMessage) => {
    if (await copyText(message.content)) {
      setCopiedMessageId(message.id);
      setTimeout(() => setCopiedMessageId((current) => (current === message.id ? null : current)), 2000);
      showActionNotice(t('patient.aiChat.actionCopied'));
    } else {
      showActionNotice(t('patient.aiChat.copyFailed'), 'error');
    }
  };

  // Clicking the selected thumb again removes the rating. The choice shows at once and is undone if saving fails.
  const handleRateMessage = async (messageId: string, rating: AiChatFeedbackRating) => {
    const previous = feedbackByMessageId[messageId];
    const next = previous === rating ? null : rating;
    setFeedbackByMessageId((current) => {
      const updated = { ...current };
      if (next === null) delete updated[messageId];
      else updated[messageId] = next;
      return updated;
    });
    try {
      await setAiChatMessageFeedback(messageId, next);
      if (next !== null) showActionNotice(t('patient.aiChat.feedbackThanks'));
    } catch {
      setFeedbackByMessageId((current) => {
        const restored = { ...current };
        if (previous === undefined) delete restored[messageId];
        else restored[messageId] = previous;
        return restored;
      });
      showActionNotice(t('patient.aiChat.feedbackError'), 'error');
    }
  };

  const reportShareResult = (result: Awaited<ReturnType<typeof shareOrCopyText>>, copiedText: string) => {
    if (result === 'copied') showActionNotice(copiedText);
    else if (result === 'failed') showActionNotice(t('patient.aiChat.shareFailed'), 'error');
  };

  const handleShareMessage = async (message: ChatMessage) => {
    const text = `${message.content.trim()}\n\n${t('patient.aiChat.disclaimer')}`;
    reportShareResult(await shareOrCopyText(text, t('patient.aiChat.heroBrand')), t('patient.aiChat.shareCopied'));
  };

  // Only messages saved to the conversation are exported (not the greeting or a message still being sent).
  const exportableMessages = messages.filter(
    (message) => message.id !== PATIENT_AI_STARTER_ID && !message.id.startsWith('temp-')
  );

  const handleExportChat = async () => {
    if (exportableMessages.length === 0) return;
    const transcript = buildAiChatTranscript(exportableMessages, {
      title: t('patient.aiChat.exportTitle'),
      exportedOn: t('patient.aiChat.exportedOn', {
        date: new Date().toLocaleString(resolveLocale(lang), dateTimeFormatWithNumerals(lang, { dateStyle: 'medium', timeStyle: 'short' })),
      }),
      you: t('patient.aiChat.exportYou'),
      assistant: t('patient.aiChat.agentName'),
      disclaimer: t('patient.aiChat.disclaimer'),
      formatTime: (iso) => formatTimestamp(iso, lang),
    });
    reportShareResult(await shareOrCopyText(transcript, t('patient.aiChat.exportTitle')), t('patient.aiChat.exportCopied'));
  };

  // "Ask again" sends the patient's last question once more and adds a fresh answer below.
  const lastAssistantIndex = messages.reduce(
    (found, message, index) => (message.role === 'assistant' && message.id !== PATIENT_AI_STARTER_ID ? index : found),
    -1
  );
  const questionBeforeLastReply =
    lastAssistantIndex > 0 && messages[lastAssistantIndex - 1]?.role === 'user'
      ? messages[lastAssistantIndex - 1].content
      : null;

  const handleAskAgain = async () => {
    if (!questionBeforeLastReply || isSending || pendingFiles.length > 0) return;
    await handleSendMessage({ submittedMessage: questionBeforeLastReply });
  };

  const latestHba1c = dashboardData?.latestHba1c?.value ?? null;
  const previousHba1c = dashboardData?.previousHba1c?.value ?? null;
  const hba1cTrend = classifyHba1c(latestHba1c, previousHba1c);
  const latestBp = dashboardData?.latestBloodPressure ?? null;
  const bpClass = classifyBloodPressure(latestBp?.systolic ?? null, latestBp?.diastolic ?? null);
  const activeMedicationsCount = dashboardData?.medications?.length ?? 0;
  const nextAppointment = dashboardData?.nextAppointment ?? null;
  const allergyLabels = (dashboardData?.allergyAlerts ?? [])
    .map((allergy) => allergy.allergen)
    .filter(Boolean)
    .slice(0, 3);
  const allergyText =
    allergyLabels.length > 0
      ? t('patient.aiChat.allergyAlert', { allergens: allergyLabels.join(' · ') })
      : t('patient.aiChat.allergyNone');

  const hba1cStatusText =
    hba1cTrend === 'improving'
      ? `↓ ${t('patient.aiChat.hba1cImproving')}`
      : hba1cTrend === 'rising'
        ? `↑ ${t('patient.aiChat.hba1cRising')}`
        : hba1cTrend === 'stable'
          ? t('patient.aiChat.hba1cStable')
          : hba1cTrend === 'baseline'
            ? t('patient.aiChat.hba1cBaseline')
            : null;

  const bpStatusText =
    bpClass === 'controlled'
      ? t('patient.aiChat.bpControlled')
      : bpClass === 'elevated'
        ? t('patient.aiChat.bpElevated')
        : bpClass === 'uncontrolled'
          ? t('patient.aiChat.bpUncontrolled')
          : null;

  // The 8 questions, without emoji (rezhina's brief: few icons, no emoji).
  const suggestionPills = useMemo(
    () => [
      t('patient.aiChat.pillMedications'),
      t('patient.aiChat.pillDrugInteractions'),
      t('patient.aiChat.pillHba1c'),
      t('patient.aiChat.pillBloodPressure'),
      t('patient.aiChat.pillPrepareVisit'),
      t('patient.aiChat.pillReviewHistory'),
      t('patient.aiChat.pillLabResults'),
      t('patient.aiChat.pillLifestyle'),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- include i18n.language so the questions update on locale switch
    [t, i18n.language]
  );

  // Ask CeenAI redesign (rezhina, approved demo v21, 3 Dec 2026): dark by default in today's colours, with a
  // sun / moon switch to a light look. Light styles are the `ailt:` classes (tailwind.config.js), active under `.ai-lt`.
  const consentStatus = aiConsentGiven ? (
    <>
      {t('ai.consent.sharedWithAiProvider')}{' '}
      <button
        type="button"
        onClick={() => void withdrawAiDataConsent().catch(() => setSendError(t('ai.consent.saveError')))}
        className="text-sm font-semibold text-[#5EEAD4] underline ailt:text-[#0F766E]"
      >
        {t('ai.consent.withdraw')}
      </button>
    </>
  ) : null;

  const hba1cTone =
    hba1cTrend === 'improving'
      ? 'text-[#34D399] ailt:text-[#047857]'
      : hba1cTrend === 'rising'
        ? 'text-amber-300 ailt:text-amber-700'
        : 'text-white/55 ailt:text-slate-500';
  const bpTone =
    bpClass === 'controlled'
      ? 'text-[#34D399] ailt:text-[#047857]'
      : bpClass === 'elevated'
        ? 'text-amber-300 ailt:text-amber-700'
        : bpClass === 'uncontrolled'
          ? 'text-red-300 ailt:text-[#B42318]'
          : 'text-white/55 ailt:text-slate-500';
  const summaryValue = (empty: boolean) =>
    `my-0.5 block text-[22px] font-bold tracking-[-0.01em] ${empty ? 'text-white/35 ailt:text-slate-400' : 'text-[#5EEAD4] ailt:text-[#0F766E]'}`;

  const botAvatar = (
    <span
      className="mt-0.5 hidden h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-b from-[#0B4A75] to-[#0A3558] text-[#67E8F9] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] sm:grid"
      aria-hidden
    >
      <BotFace className="h-[18px] w-[18px]" />
    </span>
  );

  const iconButton =
    'grid h-9 w-[34px] shrink-0 place-items-center rounded-xl text-white/60 transition hover:text-white/90 disabled:cursor-not-allowed disabled:opacity-40 sm:h-10 sm:w-10 sm:border sm:border-white/10 ailt:text-slate-500 ailt:hover:text-slate-900 ailt:sm:border-slate-200 ailt:sm:bg-white';
  const actionIcon =
    'inline-flex h-[34px] min-w-[34px] items-center justify-center gap-1 rounded-[10px] px-1.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40';
  const actionIconIdle = 'text-white/50 hover:bg-white/5 hover:text-white/85 ailt:text-slate-500 ailt:hover:bg-slate-100 ailt:hover:text-slate-900';

  const headerTools = (
          <div className="col-start-3 row-start-1 flex shrink-0 items-center sm:gap-1.5">
            <button
              type="button"
              onClick={() => setIsHistoryOpen((value) => !value)}
              aria-expanded={isHistoryOpen}
              data-testid="ai-chats-button"
              className="me-0.5 inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/15 bg-white/5 px-2 text-sm font-semibold text-white/85 transition hover:bg-white/10 sm:me-0 sm:min-h-10 sm:rounded-[14px] sm:px-4 sm:text-sm ailt:border-slate-300 ailt:bg-white ailt:text-slate-900 ailt:hover:bg-slate-50"
            >
              {/* On a phone the label stays "Chats": the panel is full screen there and has its own close button. */}
              {isHistoryOpen ? (
                <>
                  <span className="md:hidden">{t('patient.aiChat.chats')}</span>
                  <span className="hidden md:inline">{t('patient.aiChat.hideChats', { defaultValue: 'Hide chats' })}</span>
                </>
              ) : (
                t('patient.aiChat.chats')
              )}
              {sessions.length > 0 ? (
                <span className="rounded-full bg-teal-500/20 px-[7px] py-px text-[13px] font-semibold text-[#99F6E4] ailt:bg-[#CCFBF1] ailt:text-[#115E59]">
                  {sessions.length}
                </span>
              ) : null}
            </button>
            {/* App look: delete, export (and the theme switch, which follows the app's Dark mode) are not in the top row;
                delete and export are in the Chats side panel with their names written out. */}
            {appToolsSlot ? null : (
            <>
            <button
              type="button"
              onClick={() => askToDeleteChat(selectedSessionId)}
              disabled={!selectedSessionId || isSending}
              className={iconButton}
              title={t('patient.aiChat.deleteChat')}
              aria-label={t('patient.aiChat.deleteChat')}
              data-testid="ai-delete-open-chat"
            >
              <Trash2 className="h-[18px] w-[18px]" />
            </button>
            {/* Export shares the conversation as text (or copies it), because a file download does not work inside the phone app. */}
            <button
              type="button"
              onClick={() => void handleExportChat()}
              disabled={exportableMessages.length === 0}
              className={iconButton}
              title={t('patient.aiChat.exportChat')}
              aria-label={t('patient.aiChat.exportChat')}
              data-testid="ai-export-chat"
            >
              <Download className="h-[18px] w-[18px]" />
            </button>
            {/* NEW (rezhina's ask, 3 Dec): light / dark switch. Dark by default; the choice is remembered in this browser only. */}
            {appLook.look ? null : (
            <button
              type="button"
              onClick={toggleTheme}
              className={iconButton}
              title={isDarkTheme ? t('patient.aiChat.lightMode', { defaultValue: 'Light mode' }) : t('patient.aiChat.darkMode', { defaultValue: 'Dark mode' })}
              aria-label={
                isDarkTheme
                  ? t('patient.aiChat.switchToLight', { defaultValue: 'Switch to light mode' })
                  : t('patient.aiChat.switchToDark', { defaultValue: 'Switch to dark mode' })
              }
              data-testid="ai-theme-toggle"
            >
              {isDarkTheme ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            )}
            </>
            )}
          </div>
  );

  return (
    <div className={`flex h-full w-full overflow-hidden ${isDarkTheme ? 'bg-slate-900 text-white' : 'ai-lt bg-slate-50 text-slate-900'}`}>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header. Phone: the bot spans two rows, "Ask CeenAI" and the buttons share the first, the subtitle goes under the title. */}
        <div
          className={`grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 border-b border-slate-400/[0.22] bg-[#0F172A] py-2.5 pe-2.5 ps-4 sm:flex sm:gap-3 sm:px-7 sm:py-4 ailt:border-slate-200 ailt:bg-white ${
            appToolsSlot ? '!hidden' : ''
          }`}
        >
          {appLook.look ? (
            // Website look: the same AI dial as the corner button and the app's bottom bar.
            <span
              className="cx-app-hide row-span-2 block h-11 w-11 shrink-0 rounded-full shadow-[0_8px_16px_-8px_rgba(10,53,88,0.6)] sm:h-14 sm:w-14 [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: APP_DIAL_SMALL }}
            />
          ) : (
            <span
              className="cx-app-hide row-span-2 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_32%_26%,#1FB6D4_0%,#0078A8_48%,#0A3558_100%)] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),inset_0_-4px_8px_rgba(10,53,88,0.45),0_0_14px_1px_rgba(0,180,204,0.45),0_0_4px_rgba(0,180,204,0.35),0_2px_4px_rgba(0,0,0,0.35)] sm:h-11 sm:w-11 ailt:shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),inset_0_-4px_8px_rgba(10,53,88,0.45),0_2px_6px_-1px_rgba(0,120,168,0.35)]"
              aria-hidden
            >
              <BotFace className="h-5 w-5 drop-shadow-[0_1.5px_1.5px_rgba(10,53,88,0.5)] sm:h-6 sm:w-6" />
            </span>
          )}
          <div className="contents sm:block sm:min-w-0 sm:flex-1">
            <h1 className="col-start-2 row-start-1 whitespace-nowrap text-[22px] font-bold leading-tight tracking-[-0.02em]">{t('patient.aiChat.heroBrand')}</h1>
            <p className="cx-app-hide col-span-2 col-start-2 row-start-2 mt-0.5 flex items-center gap-1.5 text-[13px] text-[#5EEAD4] ailt:text-[#0F766E]">
              <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[#22D3EE] ailt:bg-[#06B6D4]" aria-hidden />
              {t('patient.aiChat.heroSubtitle')}
            </p>
          </div>

          {appToolsSlot
            ? createPortal(<span className={isDarkTheme ? 'contents' : 'ai-lt contents'}>{headerTools}</span>, appToolsSlot)
            : headerTools}
        </div>

        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="relative flex min-h-0 flex-1 flex-col">
            <div ref={scrollAreaRef} onScroll={updateJumpToEnd} className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-[776px] px-3 py-3.5 sm:px-7 sm:py-6">
                {/* Phone app (Parnia's review #32): one loading style: grey shapes in the page's own layout (greeting,
                    summary card, suggested questions), not a spinner */}
                {loading && appMode ? (
                  <div aria-hidden="true" data-testid="ai-loading" className="animate-pulse space-y-3">
                    <div className="mx-auto h-5 w-32 rounded-md bg-white/10 ailt:bg-slate-200" />
                    <div className="mx-auto h-4 w-48 rounded-md bg-white/10 ailt:bg-slate-200" />
                    <div className="h-9 w-full rounded-[14px] bg-white/10 ailt:bg-slate-200" />
                    <div className="h-48 w-full rounded-[20px] bg-white/10 ailt:bg-slate-200" />
                    <div className="grid grid-cols-2 gap-2">
                      {[0, 1, 2, 3].map((index) => (
                        <div key={index} className="h-[52px] rounded-[14px] bg-white/10 ailt:bg-slate-200" />
                      ))}
                    </div>
                  </div>
                ) : loading ? (
                  <div className="flex h-full items-center justify-center py-16">
                    <Loader2 className="h-6 w-6 animate-spin text-teal-400 ailt:text-teal-600" />
                  </div>
                ) : null}

                {!loading && error ? (
                  <div className="mb-6 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200 ailt:text-red-700">
                    {t('patient.aiChat.loadHistoryError')}
                  </div>
                ) : null}

                {pendingCanonicalUpdates.length > 0 ? (
                  <section className="mb-[18px] rounded-[18px] border border-amber-500/30 bg-amber-500/10 p-4 ailt:border-[#FDE68A] ailt:bg-[#FFFBEB]">
                    <h3 className="flex items-center gap-2 text-base font-bold text-[#FEF3C7] ailt:text-slate-900">
                      <AlertCircle className="h-[18px] w-[18px] shrink-0 text-[#FCD34D] ailt:text-[#B45309]" aria-hidden />
                      {t('patient.aiChat.reviewUpdatesTitle')}
                    </h3>
                    <p className="mb-3 mt-1 text-sm text-[#FEF3C7]/80 ailt:text-slate-500">{t('patient.aiChat.reviewUpdatesBody')}</p>

                    <div className="grid gap-2">
                      {pendingCanonicalUpdates.map((update) => (
                        <article
                          key={update.id}
                          className="rounded-[14px] border border-amber-500/20 bg-[#0F172A] px-3.5 py-3 ailt:border-slate-200 ailt:bg-white"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-bold">{update.displayLabel}</h4>
                            {/* Doctor review is grey (violet is the Lab results colour). */}
                            <span
                              className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${
                                update.requiresDoctorReview
                                  ? 'bg-white/[0.08] text-slate-300 ailt:bg-slate-100 ailt:text-slate-700'
                                  : 'bg-emerald-500/[0.14] text-[#6EE7B7] ailt:bg-[#ECFDF5] ailt:text-[#047857]'
                              }`}
                            >
                              {update.requiresDoctorReview
                                ? t('patient.aiChat.badgeDoctorReview')
                                : t('patient.aiChat.badgeUpdateRecord')}
                            </span>
                          </div>
                          <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                            <div className="rounded-[10px] bg-white/5 px-2.5 py-2 text-sm ailt:bg-slate-100">
                              <p className="text-[13px] font-semibold text-white/60 ailt:text-slate-500">{t('patient.aiChat.fieldCurrent')}</p>
                              <p>{formatCanonicalValueForReview(update.currentValue)}</p>
                            </div>
                            <div className="rounded-[10px] bg-teal-500/10 px-2.5 py-2 text-sm ailt:bg-[#F0FDFA]">
                              <p className="text-[13px] font-semibold text-[#99F6E4] ailt:text-[#0F766E]">{t('patient.aiChat.fieldNew')}</p>
                              <p>{formatCanonicalValueForReview(update.proposedValue)}</p>
                            </div>
                          </div>
                          {typeof update.metadata.messagePreview === 'string' ? (
                            <p className="mt-2 text-[13px] text-white/60 ailt:text-slate-500">
                              {t('patient.aiChat.fromChat', { preview: update.metadata.messagePreview })}
                            </p>
                          ) : null}
                        </article>
                      ))}
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => void handleApplyPendingUpdates()}
                        disabled={isApplyingRecordUpdates}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[14px] bg-[#0D9488] px-[18px] text-sm font-semibold text-white shadow-[0_1px_2px_rgba(20,184,166,0.3),0_8px_18px_-10px_rgba(20,184,166,0.6)] transition hover:bg-[#14B8A6] disabled:cursor-not-allowed disabled:opacity-60 basis-full sm:basis-auto sm:flex-none ailt:hover:bg-[#0F766E]"
                      >
                        {isApplyingRecordUpdates ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                        {isApplyingRecordUpdates ? t('patient.aiChat.applying') : t('patient.aiChat.applyUpdates')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDismissPendingUpdates()}
                        disabled={isApplyingRecordUpdates}
                        className="inline-flex min-h-[44px] flex-1 basis-full items-center justify-center rounded-[14px] border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white/85 transition hover:bg-white/10 sm:flex-none sm:basis-auto ailt:border-slate-300 ailt:bg-white ailt:text-slate-900 ailt:hover:bg-slate-50"
                      >
                        {t('patient.aiChat.notNow')}
                      </button>
                    </div>
                    {recordUpdateFeedback ? (
                      <div className="mt-3 rounded-xl border border-amber-500/30 bg-[#0F172A]/60 px-3 py-2 text-[13px] text-amber-100 ailt:bg-white ailt:text-amber-900">
                        {recordUpdateFeedback}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {!loading && !aiConsentGiven ? (
                  <div className="mb-11">
                    <AiDataConsentCard onDecline={() => navigate('/patient/dashboard')} />
                  </div>
                ) : null}

                {showStarterOptions && aiConsentGiven ? (
                  <>
                    <div className="mb-3 text-center sm:mb-4 sm:mt-1">
                      <h2 className="text-[17px] font-bold">
                        {firstName ? t('patient.aiChat.greeting', { name: firstName }) : t('patient.aiChat.greetingNoName')}
                      </h2>
                      <p className="mt-0.5 text-sm text-white/70 sm:mt-1 ailt:text-slate-500">{t('patient.aiChat.howCanHelp')}</p>
                    </div>

                    {/* Phone app (Parnia's review #20): a one-line note with Learn more (the full text), shown once per
                        session. Every answer still ends with its own disclaimer line. The website keeps the full note. */}
                    {appMode ? (
                      showSafetyNote ? (
                        <div
                          data-testid="ai-safety-note"
                          className="mb-3 flex items-start gap-2 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] leading-normal text-[#FDE68A] sm:mb-3.5 sm:px-3.5 ailt:border-[#FDE68A] ailt:bg-[#FFFBEB] ailt:text-[#92400E]"
                        >
                          <AlertTriangle className="mt-[3px] h-3.5 w-3.5 shrink-0" aria-hidden />
                          <p className="min-w-0">
                            {safetyExpanded ? t('patient.aiChat.safety') : t('patient.aiChat.safetyShort')}{' '}
                            {safetyExpanded ? null : (
                              <button
                                type="button"
                                onClick={() => setSafetyExpanded(true)}
                                className="font-semibold underline underline-offset-2"
                              >
                                {t('patient.aiChat.safetyLearnMore')}
                              </button>
                            )}
                          </p>
                        </div>
                      ) : null
                    ) : (
                    <div className="mb-3 flex items-start gap-2.5 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[13px] leading-normal text-[#FDE68A] sm:mb-3.5 sm:px-3.5 sm:py-3 ailt:border-[#FDE68A] ailt:bg-[#FFFBEB] ailt:text-[#92400E]">
                      <AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden />
                      <p>{t('patient.aiChat.safety')}</p>
                    </div>
                    )}

                    <div className="mb-3 rounded-[20px] border border-white/10 bg-white/5 p-4 sm:mb-3.5 sm:p-5 ailt:border-slate-200 ailt:bg-white ailt:shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_16px_-8px_rgba(15,23,42,0.08)]">
                      <h2 className="text-base font-bold text-[#2DD4BF] ailt:text-[#0F766E]">{t('patient.aiChat.healthSummary')}</h2>
                      <div className="mt-3 grid grid-cols-2 overflow-hidden rounded-[14px] border border-white/10 md:grid-cols-4 ailt:border-slate-200">
                        <div className="px-3 py-2.5 md:px-3.5 md:py-3">
                          <small className="block text-[13px] text-white/55 ailt:text-slate-500">{t('patient.aiChat.labelHba1c')}</small>
                          <b className={summaryValue(latestHba1c === null)}>
                            {latestHba1c !== null
                              ? `${formatLocaleDecimal(latestHba1c, lang, 1)}${dashboardData?.latestHba1c?.unit ? (dashboardData.latestHba1c.unit.trim() === '%' ? localePercentSign(lang) : ` ${localeUnit(dashboardData.latestHba1c.unit, lang)}`) : localePercentSign(lang)}`
                              : t('patient.aiChat.metricNone')}
                          </b>
                          {hba1cStatusText ? <span className={`text-[13px] ${hba1cTone}`}>{hba1cStatusText}</span> : null}
                        </div>
                        <div className="border-s border-white/10 px-3 py-2.5 md:px-3.5 md:py-3 ailt:border-slate-200">
                          <small className="block text-[13px] text-white/55 ailt:text-slate-500">{t('patient.aiChat.labelBloodPressure')}</small>
                          <b className={summaryValue(!latestBp)}>
                            {latestBp
                              ? `${formatLocaleDigits(latestBp.systolic, lang)}/${formatLocaleDigits(latestBp.diastolic, lang)}`
                              : t('patient.aiChat.metricNone')}
                          </b>
                          {bpStatusText ? <span className={`text-[13px] ${bpTone}`}>{bpStatusText}</span> : null}
                        </div>
                        <div className="border-t border-white/10 px-3 py-2.5 md:border-s md:border-t-0 md:px-3.5 md:py-3 ailt:border-slate-200">
                          <small className="block text-[13px] text-white/55 ailt:text-slate-500">{t('patient.aiChat.labelMedications')}</small>
                          <b className={summaryValue(activeMedicationsCount === 0)}>{formatLocaleDigits(activeMedicationsCount, lang)}</b>
                          <span className="text-[13px] text-white/55 ailt:text-slate-500">
                            {activeMedicationsCount > 0 ? t('patient.aiChat.medsActive') : t('patient.aiChat.medsInactive')}
                          </span>
                        </div>
                        <div className="border-s border-t border-white/10 px-3 py-2.5 md:border-t-0 md:px-3.5 md:py-3 ailt:border-slate-200">
                          <small className="block text-[13px] text-white/55 ailt:text-slate-500">{t('patient.aiChat.labelNextVisit')}</small>
                          <b className={summaryValue(!nextAppointment)}>
                            {nextAppointment ? formatShortDate(nextAppointment.scheduledAt, lang) : t('patient.aiChat.metricNone')}
                          </b>
                          <span className="text-[13px] text-white/55 ailt:text-slate-500">
                            {nextAppointment
                              ? t('patient.aiChat.nextVisitWithDoctor', { name: nextAppointment.doctorName })
                              : t('patient.aiChat.nextVisitNone')}
                          </span>
                        </div>
                      </div>
                      {allergyLabels.length > 0 ? (
                        <p className="mt-3 flex items-start gap-2 text-[13px] font-semibold text-[#FCA5A5] ailt:text-[#B42318]">
                          <AlertTriangle className="mt-px h-[15px] w-[15px] shrink-0" aria-hidden />
                          {allergyText}
                        </p>
                      ) : (
                        <p className="mt-3 text-[13px] text-white/60 ailt:text-slate-500">{allergyText}</p>
                      )}
                    </div>

                    <p className="mb-2.5 mt-4 text-base font-bold text-white/75 sm:mt-5 ailt:text-slate-900">{t('patient.aiChat.tryAsking')}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {suggestionPills.map((pill, index) => (
                        <button
                          key={`${pill}-${index}`}
                          type="button"
                          onClick={() => void handleSendMessage({ submittedMessage: pill })}
                          className="flex min-h-[52px] items-center justify-between gap-2.5 rounded-[14px] border border-teal-500/30 bg-[#134E4A]/20 py-2 pe-2.5 ps-3 text-start text-sm font-semibold leading-snug text-[#99F6E4] transition hover:bg-[#134E4A]/30 hover:shadow-[0_10px_15px_-3px_rgba(20,184,166,0.1)] sm:min-h-[44px] sm:py-2.5 sm:pe-3 sm:ps-3.5 ailt:border-[#99F6E4] ailt:bg-[#F0FDFA] ailt:text-[#115E59] ailt:hover:bg-[#CCFBF1]"
                        >
                          <span>{pill}</span>
                          <ArrowRight className="h-4 w-4 shrink-0 text-[#5EEAD4] rtl:rotate-180 ailt:text-[#0D9488]" aria-hidden />
                        </button>
                      ))}
                      {outstandingPreVisitAssessment ? (
                        <button
                          type="button"
                          onClick={() => navigate(`/patient/pre-visit/${outstandingPreVisitAssessment.id}`)}
                          className="col-span-2 flex min-h-[52px] items-center justify-between gap-2.5 rounded-[14px] border border-cyan-400/40 bg-cyan-500/10 py-2 pe-2.5 ps-3 text-start text-sm font-semibold text-[#CFFAFE] transition hover:bg-cyan-500/20 sm:min-h-[44px] sm:pe-3 sm:ps-3.5 ailt:border-[#99DDD3] ailt:bg-[#F0FDFA] ailt:text-[#0F766E] ailt:hover:bg-[#E6FAF6]"
                        >
                          <span>{t('patient.aiChat.continuePreVisit')}</span>
                          <ArrowRight className="h-4 w-4 shrink-0 text-[#67E8F9] rtl:rotate-180 ailt:text-[#0F766E]" aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : null}

                {!loading &&
                  !error &&
                  !showStarterOptions &&
                  messages.map((message, index) => {
                    const isAssistant = message.role !== 'user';
                    const fileAttachments = getFileAttachments(message);
                    const historyBadges = getHistoryBadges(message);
                    const suggestedActions = getSuggestedActions(message);

                    if (isAssistant) {
                      return (
                        <div key={message.id} className="mb-[18px] flex items-start gap-2.5">
                          {botAvatar}
                          <div className="min-w-0 flex-1">
                            <div className="rounded-[4px_16px_16px_16px] border border-teal-500/20 bg-[#134E4A]/[0.12] px-4 py-3.5 text-sm leading-relaxed text-white/90 shadow-[0_10px_15px_-3px_rgba(20,184,166,0.05)] rtl:rounded-[16px_4px_16px_16px] ailt:border-teal-500/[0.28] ailt:bg-white ailt:text-slate-900 ailt:shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                              {index === 0 ? (
                                <p className="mb-1.5 text-[13px] text-white/60 ailt:text-slate-500">
                                  <b className="font-bold text-[#5EEAD4] ailt:text-[#0F766E]">{t('patient.aiChat.answerName', { defaultValue: 'CeenAI' })}</b>
                                  {' · '}
                                  {firstName ? t('patient.aiChat.personalizedFor', { name: firstName }) : t('patient.aiChat.personalizedForYou')}
                                </p>
                              ) : null}
                              {/* Each reply reads in its own language's direction, so an English reply in the Arabic layout no longer shows ".with your doctor". */}
                              <div dir="auto" className="whitespace-pre-line">
                                <ReactMarkdown
                                  remarkPlugins={[remarkGfm]}
                                  components={{
                                    p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
                                    ol: ({ children }) => <ol className="mt-2 list-decimal space-y-1 ps-5 first:mt-0">{children}</ol>,
                                    ul: ({ children }) => <ul className="mt-2 list-disc space-y-1 ps-5 first:mt-0">{children}</ul>,
                                    strong: ({ children }) => <strong className="font-bold text-white ailt:text-slate-900">{children}</strong>,
                                    a: ({ children, href }) => (
                                      <a href={href} target="_blank" rel="noreferrer noopener" className="font-semibold text-[#5EEAD4] underline ailt:text-[#0F766E]">
                                        {children}
                                      </a>
                                    ),
                                  }}
                                >
                                  {message.content}
                                </ReactMarkdown>
                              </div>
                              {fileAttachments.length > 0 || historyBadges.length > 0 ? (
                                <div className="mt-2.5 flex flex-wrap gap-1.5">
                                  {fileAttachments.map((attachment) => (
                                    <span
                                      key={attachment.path}
                                      className="rounded-full bg-white/10 px-2.5 py-[3px] text-[13px] font-semibold text-white/75 ailt:bg-slate-100 ailt:text-slate-500"
                                    >
                                      {attachment.fileName}
                                    </span>
                                  ))}
                                  {historyBadges.map((badge) => (
                                    <span
                                      key={badge}
                                      className="rounded-full bg-white/10 px-2.5 py-[3px] text-[13px] font-semibold text-white/75 ailt:bg-slate-100 ailt:text-slate-500"
                                    >
                                      {t('patient.aiChat.usedPrefix', { label: badge })}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                              {suggestedActions.length > 0 ? (
                                <div className="mt-3 flex flex-wrap gap-2.5">
                                  {suggestedActions.map((action) => (
                                    <button
                                      key={`${message.id}-${action.href}`}
                                      type="button"
                                      onClick={() => navigate(action.href)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[14px] border border-teal-500/30 bg-teal-500/10 px-3.5 text-sm font-semibold text-[#99F6E4] transition hover:bg-teal-500/[0.18] ailt:border-[#99F6E4] ailt:bg-[#F0FDFA] ailt:text-[#115E59] ailt:hover:bg-[#CCFBF1]"
                                    >
                                      {action.label}
                                      <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                              {message.id !== PATIENT_AI_STARTER_ID ? (
                                <MedicalSources
                                  variant="askCeenai"
                                  className="mt-3 border-t border-white/5 pt-2.5 ailt:border-slate-200"
                                  citations={selectMedicalCitations([
                                    messages[index - 1]?.role === 'user' ? messages[index - 1].content : '',
                                    message.content,
                                  ])}
                                />
                              ) : null}
                              <p className="mt-2.5 flex items-center gap-1.5 border-t border-white/5 pt-2.5 text-[13px] text-white/60 ailt:border-slate-200 ailt:text-slate-500">
                                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                {t('patient.aiChat.disclaimer')}
                              </p>
                            </div>
                            {/* The greeting is not a saved reply, so it only gets Copy. */}
                            <div className="mt-1.5 flex flex-wrap items-center gap-0.5" data-testid="ai-message-actions">
                              <button
                                type="button"
                                onClick={() => void handleCopyMessage(message)}
                                className={`${actionIcon} ${actionIconIdle}`}
                                aria-label={t('patient.aiChat.actionCopy')}
                                title={t('patient.aiChat.actionCopy')}
                              >
                                {copiedMessageId === message.id ? (
                                  <Check className="h-4 w-4 text-[#5EEAD4] ailt:text-[#0D9488]" />
                                ) : (
                                  <Copy className="h-4 w-4" />
                                )}
                              </button>
                              {SAVED_MESSAGE_ID.test(message.id) ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleRateMessage(message.id, 1)}
                                    aria-pressed={feedbackByMessageId[message.id] === 1}
                                    className={`${actionIcon} ${
                                      feedbackByMessageId[message.id] === 1 ? 'text-[#5EEAD4] ailt:text-[#0D9488]' : actionIconIdle
                                    }`}
                                    aria-label={t('patient.aiChat.actionHelpful')}
                                    title={t('patient.aiChat.actionHelpful')}
                                  >
                                    <ThumbsUp className="h-4 w-4" fill={feedbackByMessageId[message.id] === 1 ? 'currentColor' : 'none'} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleRateMessage(message.id, -1)}
                                    aria-pressed={feedbackByMessageId[message.id] === -1}
                                    className={`${actionIcon} ${
                                      feedbackByMessageId[message.id] === -1 ? 'text-[#FDA4AF] ailt:text-[#B42318]' : actionIconIdle
                                    }`}
                                    aria-label={t('patient.aiChat.actionNotHelpful')}
                                    title={t('patient.aiChat.actionNotHelpful')}
                                  >
                                    <ThumbsDown className="h-4 w-4" fill={feedbackByMessageId[message.id] === -1 ? 'currentColor' : 'none'} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleShareMessage(message)}
                                    className={`${actionIcon} ${actionIconIdle}`}
                                    aria-label={t('patient.aiChat.actionShare')}
                                    title={t('patient.aiChat.actionShare')}
                                  >
                                    <Share2 className="h-4 w-4" />
                                  </button>
                                  {index === lastAssistantIndex && questionBeforeLastReply ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleAskAgain()}
                                      disabled={isSending || pendingFiles.length > 0}
                                      className={`${actionIcon} ${actionIconIdle}`}
                                      title={t('patient.aiChat.actionRegenerate')}
                                    >
                                      <RotateCcw className="h-4 w-4" />
                                      <span>{t('patient.aiChat.actionRegenerate')}</span>
                                    </button>
                                  ) : null}
                                </>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={message.id} className="mb-[18px] flex flex-col items-end">
                        {fileAttachments.length > 0 ? (
                          <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
                            {fileAttachments.map((attachment) => (
                              <span
                                key={attachment.path}
                                className="rounded-full bg-white/10 px-2.5 py-[3px] text-[13px] font-semibold text-white/75 ailt:bg-slate-100 ailt:text-slate-500"
                              >
                                {attachment.fileName}
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <p
                          dir="auto"
                          className="max-w-[86%] whitespace-pre-wrap rounded-[16px_16px_4px_16px] bg-[#0D9488] px-3.5 py-2.5 text-sm leading-normal text-white shadow-[0_10px_15px_-3px_rgba(20,184,166,0.3),0_4px_6px_-4px_rgba(20,184,166,0.3)] sm:max-w-[78%] rtl:rounded-[16px_16px_16px_4px] ailt:shadow-[0_8px_14px_-8px_rgba(13,148,136,0.55)]"
                        >
                          {message.content}
                        </p>
                        <p className="mt-1 text-[13px] text-white/45 ailt:text-slate-500">{formatTimestamp(message.createdAt, lang)}</p>
                        {isAiChatReplyBlocked(message.attachments) ? (
                          <div
                            role="status"
                            data-testid="ai-reply-blocked"
                            className="mt-2.5 w-full rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-start text-sm text-amber-100 ailt:border-amber-200 ailt:bg-amber-50 ailt:text-amber-900"
                          >
                            <p className="flex items-center gap-2 font-semibold">
                              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
                              {t('ai.contentFiltered.chatReplyTitle')}
                            </p>
                            <p className="mt-1.5 leading-relaxed">{t('ai.contentFiltered.chatReply')}</p>
                            <p className="mt-1.5 font-semibold leading-relaxed">{t('ai.contentFiltered.chatReplySafety')}</p>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}

                {isSending ? (
                  <div className="mb-[18px] flex items-start gap-2.5">
                    {botAvatar}
                    <div className="rounded-[4px_16px_16px_16px] border border-teal-500/20 bg-[#134E4A]/[0.12] px-4 py-3.5 rtl:rounded-[16px_4px_16px_16px] ailt:border-teal-500/[0.28] ailt:bg-white">
                      <p className="flex items-center gap-2 text-[13px] text-teal-300/70 ailt:text-slate-500">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#22D3EE] ailt:bg-[#06B6D4]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#22D3EE] [animation-delay:200ms] ailt:bg-[#06B6D4]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#22D3EE] [animation-delay:400ms] ailt:bg-[#06B6D4]" />
                        {t('patient.aiChat.thinking')}
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* Phone: the AI-provider permission line sits at the end of the page, so the bottom bar stays small. */}
                {aiConsentGiven && !loading && !isSending ? (
                  <p className="mx-auto mb-1 mt-[18px] max-w-[560px] text-center text-[13px] leading-normal text-white/45 sm:hidden ailt:text-slate-500" data-testid="ai-consent-status-phone">
                    {consentStatus}
                  </p>
                ) : null}

                <div ref={messagesEndRef} />
              </div>
            </div>
            {/* Not while the permission card is showing: its own buttons sit where the arrow would be. */}
            {showJumpToEnd && aiConsentGiven ? (
              <button
                type="button"
                onClick={jumpToEnd}
                aria-label={t('patientUi.ai.scrollToBottom')}
                title={t('patientUi.ai.scrollToBottom')}
                data-testid="ai-jump-to-end"
                className="absolute bottom-3 left-1/2 z-10 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-white/15 bg-[#1E293B] text-white/80 shadow-[0_4px_12px_rgba(0,0,0,0.35)] transition hover:text-white ailt:border-slate-200 ailt:bg-white ailt:text-slate-600 ailt:shadow-[0_4px_12px_rgba(15,23,42,0.12)] ailt:hover:text-slate-900"
              >
                <ArrowDown className="h-[18px] w-[18px]" />
              </button>
            ) : null}
            </div>

            <div className="safe-bottom shrink-0 border-t border-white/5 bg-[#0F172A] px-2.5 pb-2.5 pt-2 sm:px-7 sm:py-3 ailt:border-slate-200 ailt:bg-white">
              <form onSubmit={handleSubmit} className="mx-auto max-w-[720px]">
                <div aria-live="polite" role="status">
                  {actionNotice ? (
                    <div
                      data-testid="ai-action-notice"
                      className={`mb-2 rounded-xl border px-3 py-2 text-[13px] ${
                        actionNotice.tone === 'error'
                          ? 'border-red-500/30 bg-red-500/10 text-red-200 ailt:text-red-700'
                          : 'border-teal-500/30 bg-teal-500/10 text-[#CCFBF1] ailt:border-[#99F6E4] ailt:bg-[#F0FDFA] ailt:text-[#115E59]'
                      }`}
                    >
                      {actionNotice.text}
                    </div>
                  ) : null}
                </div>
                {sendError ? (
                  <div className="mb-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-200 ailt:text-red-700" role="alert">
                    {sendError}
                  </div>
                ) : null}
                <VoiceMessagePanel voice={voice} />
                {recordUpdateFeedback && pendingCanonicalUpdates.length === 0 ? (
                  <div className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-100 ailt:text-amber-900">
                    {recordUpdateFeedback}
                  </div>
                ) : null}
                {pendingFiles.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {pendingFiles.map((file) => (
                      <button
                        key={`${file.name}-${file.size}`}
                        type="button"
                        onClick={() => handleRemovePendingFile(file.name)}
                        aria-label={`${t('messaging.removeAttachment')}: ${file.name}`}
                        className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-white/10 px-2.5 text-sm font-semibold text-white/85 transition hover:bg-white/20 ailt:border ailt:border-slate-200 ailt:bg-white ailt:text-slate-900"
                      >
                        {file.name}
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className={`flex items-end gap-1.5 rounded-2xl border border-white/10 bg-white/[0.06] p-1.5 transition${aiConsentGiven ? '' : ' opacity-50'} focus-within:border-cyan-400/50 focus-within:shadow-[0_0_0_3px_rgba(34,211,238,0.1)] ailt:border-slate-200 ailt:bg-slate-50 ailt:focus-within:border-[#67E8F9] ailt:focus-within:shadow-[0_0_0_3px_rgba(34,211,238,0.15)]`}>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!aiConsentGiven}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white/45 transition hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-60 ailt:text-slate-500 ailt:hover:text-slate-900"
                    title={t('patient.aiChat.attach')}
                    aria-label={t('patient.aiChat.attach')}
                  >
                    <Paperclip className="h-[18px] w-[18px]" />
                  </button>
                  {voiceSupported ? <VoiceMessageButton voice={voice} disabled={!aiConsentGiven || isSending} /> : null}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    onChange={handleFileSelection}
                  />

                  <label className="min-w-0 flex-1">
                    <span className="sr-only">{t('patient.aiChat.inputSrOnly')}</span>
                    <textarea
                      ref={textareaRef}
                      value={input}
                      maxLength={FORM_FIELD_LIMITS.chatMessage}
                      onChange={(event) => setInput(event.target.value)}
                      rows={1}
                      disabled={!aiConsentGiven}
                      placeholder={pendingFiles.length > 0 ? t('patient.aiChat.inputPhLong') : t('patient.aiChat.inputPh')}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          void handleSendMessage();
                        }
                      }}
                      className="block max-h-[120px] min-h-[40px] w-full resize-none border-0 bg-transparent px-1 py-[9px] text-sm leading-normal text-white outline-none placeholder:text-white/40 focus:ring-0 disabled:cursor-not-allowed ailt:text-slate-900 ailt:placeholder:text-slate-500"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={isSending || !input.trim() || !aiConsentGiven}
                    className="grid h-10 min-w-[44px] shrink-0 place-items-center rounded-[14px] bg-gradient-to-br from-[#0A3558] via-[#0078A8] to-[#00B4CC] px-3 text-white shadow-[0_10px_15px_-3px_rgba(0,180,204,0.35),0_4px_6px_-4px_rgba(0,180,204,0.35)] transition disabled:cursor-not-allowed disabled:from-white/[0.08] disabled:via-white/[0.08] disabled:to-white/[0.08] disabled:text-white/35 disabled:shadow-none ailt:shadow-[0_8px_14px_-6px_rgba(0,120,168,0.45)] ailt:disabled:shadow-none ailt:disabled:from-slate-200 ailt:disabled:via-slate-200 ailt:disabled:to-slate-200 ailt:disabled:text-slate-400"
                    aria-label={t('patient.aiChat.send')}
                  >
                    {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 rtl:-scale-x-100" />}
                  </button>
                </div>

                {/* QA-581 (A-013): no "private and encrypted" line. The chat is sent to the AI provider
                    (see the consent line below), so the claim said more than is true. */}
                {aiConsentGiven ? (
                  <p className="mt-0.5 hidden text-center text-[13px] leading-normal text-white/45 sm:block ailt:text-slate-500" data-testid="ai-consent-status">
                    {consentStatus}
                  </p>
                ) : null}
              </form>
            </div>
          </div>

          {/* Chat history. Desktop: a side panel. Phone: full screen over the chat, with its own close button. */}
          {isHistoryOpen && appToolsSlot ? (
            // App look: tapping the dimmed page beside the side panel closes it.
            <div
              data-dim-status-bar
              data-testid="ai-chats-backdrop"
              className="cx-ai-drawer-dim fixed inset-0 z-[69] bg-slate-900/45"
              onClick={() => setIsHistoryOpen(false)}
              aria-hidden="true"
            />
          ) : null}
          {isHistoryOpen ? (
            <aside
              data-dim-status-bar={appToolsSlot ? true : undefined}
              data-testid="ai-chats-panel"
              className={
                appToolsSlot
                  ? 'cx-ai-drawer safe-bottom fixed inset-y-0 end-0 z-[70] flex w-[86%] max-w-[340px] flex-col bg-[#0F172A] shadow-[0_0_40px_rgba(2,6,23,0.35)] ailt:bg-white'
                  : 'safe-bottom fixed inset-0 z-[60] flex flex-col bg-[#0F172A] md:static md:inset-auto md:z-auto md:w-[280px] md:shrink-0 md:border-s md:border-white/5 ailt:bg-white ailt:md:border-slate-200'
              }
            >
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b border-white/5 px-4 py-3.5 ailt:border-slate-200">
                <h3 className="text-base font-bold">{t('patient.aiChat.chats')}</h3>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={startNewSession}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[14px] bg-[#0D9488] pe-3.5 ps-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(20,184,166,0.3)] transition hover:bg-[#14B8A6] ailt:hover:bg-[#0F766E]"
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    {t('patient.aiChat.newChatShort')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsHistoryOpen(false)}
                    aria-label={t('shared.close')}
                    data-testid="ai-chats-close"
                    className="grid h-10 w-10 place-items-center rounded-xl text-white/60 transition hover:bg-white/10 hover:text-white md:hidden ailt:text-slate-500 ailt:hover:bg-slate-100 ailt:hover:text-slate-900"
                  >
                    <X className="h-[18px] w-[18px]" />
                  </button>
                </div>
                <p className="col-span-2 text-[13px] leading-snug text-white/60 ailt:text-slate-500">{t('patient.aiChat.chatsSub')}</p>
              </div>
              <div className="grid flex-1 content-start gap-1.5 overflow-y-auto p-2.5">
                {/* Phone app (Parnia's review #23): one New chat action (the + New button above); the website keeps this row */}
                {appMode ? null : (
                <button
                  type="button"
                  onClick={startNewSession}
                  className={`w-full rounded-[14px] border px-3 py-2.5 text-start transition ${
                    selectedSessionId === null
                      ? 'border-teal-500/40 bg-teal-500/10 ailt:border-[#5EEAD4] ailt:bg-[#F0FDFA]'
                      : 'border-white/10 bg-white/[0.04] hover:border-white/20 ailt:border-slate-200 ailt:bg-white ailt:hover:bg-slate-100'
                  }`}
                >
                  <p className="text-sm font-bold">{t('patient.aiChat.newChat')}</p>
                  <p className="mt-0.5 text-[13px] text-white/60 ailt:text-slate-500">{t('patient.aiChat.newChatSub')}</p>
                </button>
                )}
                {sessions.map((session) => {
                  const row = (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSessionId(session.id);
                        setSendError(null);
                        setIsHistoryOpen(false);
                      }}
                      title={session.preview}
                      className={`w-full rounded-[14px] border py-2.5 pe-12 ps-3 text-start transition ${
                        selectedSessionId === session.id
                          ? 'border-teal-500/40 bg-teal-500/10 ailt:border-[#5EEAD4] ailt:bg-[#F0FDFA]'
                          : 'border-white/10 bg-white/[0.04] hover:border-white/20 ailt:border-slate-200 ailt:bg-white ailt:hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-bold">{formatShortDate(session.lastMessageAt, lang)}</span>
                        <span className="text-[13px] text-white/60 ailt:text-slate-500">{t('patient.aiChat.previous')}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-[13px] text-white/60 ailt:text-slate-500">
                        <bdi>{session.preview}</bdi>
                      </span>
                    </button>
                  );
                  return (
                    <div key={session.id} className="relative">
                      {row}
                      <button
                        type="button"
                        onClick={() => askToDeleteChat(session.id)}
                        disabled={isSending}
                        aria-label={t('patient.aiChat.deleteChatNamed', { preview: session.preview })}
                        data-testid="ai-delete-chat"
                        className="absolute end-1 top-1/2 grid h-11 w-10 -translate-y-1/2 place-items-center rounded-xl text-white/60 transition hover:bg-white/10 hover:text-[#FCA5A5] disabled:opacity-40 ailt:text-slate-500 ailt:hover:bg-slate-100 ailt:hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </button>
                    </div>
                  );
                })}
                {!loading && sessions.length === 0 ? (
                  <p className="px-3 py-3.5 text-center text-sm text-white/60 ailt:text-slate-500">{t('patient.aiChat.noChats')}</p>
                ) : null}
              </div>
              {/* Parnia's review #24: the actions for the open chat show only when it has something to export or delete */}
              {appToolsSlot && exportableMessages.length > 0 ? (
                // App look: the two actions for the open chat, with their names written out.
                <div className="grid gap-0.5 border-t border-white/10 p-2.5 ailt:border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setIsHistoryOpen(false);
                      void handleExportChat();
                    }}
                    data-testid="ai-export-chat"
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-[12px] px-3 text-start text-sm font-semibold text-white/85 transition active:bg-slate-400/15 disabled:cursor-not-allowed disabled:opacity-40 ailt:text-slate-800"
                  >
                    <Download className="h-[18px] w-[18px] shrink-0 text-white/60 ailt:text-slate-500" aria-hidden />
                    {t('patient.aiChat.exportChat')}
                  </button>
                  <button
                    type="button"
                    onClick={() => askToDeleteChat(selectedSessionId)}
                    disabled={!selectedSessionId || isSending}
                    data-testid="ai-delete-open-chat"
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-[12px] px-3 text-start text-sm font-semibold text-[#FCA5A5] transition active:bg-red-400/15 disabled:cursor-not-allowed disabled:opacity-40 ailt:text-[#B91C1C]"
                  >
                    <Trash2 className="h-[18px] w-[18px] shrink-0" aria-hidden />
                    {t('patient.aiChat.clearChat')}
                  </button>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>
      </main>

      {/* Our own window instead of the browser's confirm box; same question, same result. */}
      {chatToDelete ? (
        <BottomSheet
          title={t('patient.aiChat.deleteChat')}
          onClose={() => {
            if (!isDeletingChat) setChatToDelete(null);
          }}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button type="button" onClick={() => setChatToDelete(null)} disabled={isDeletingChat} className={ui.btnSecondary}>
                {t('shared.cancel')}
              </button>
              <button type="button" onClick={() => void handleDeleteChat()} disabled={isDeletingChat} className={ui.btnDangerSolid}>
                {isDeletingChat ? t('patient.aiChat.deletingChat') : t('patient.aiChat.deleteChat')}
              </button>
            </div>
          }
        >
          <div className="grid gap-2 pb-3 text-sm leading-normal text-slate-600">
            {chatToDelete.preview ? (
              <p className="font-semibold text-slate-900">
                <bdi>{chatToDelete.preview}</bdi>
              </p>
            ) : null}
            <p>{t('patient.aiChat.deleteChatConfirm')}</p>
            <p>{t('patient.aiChat.deleteChatKept')}</p>
            {deleteChatFailed ? (
              <p role="alert" className="font-semibold text-red-700">
                {t('patient.aiChat.deleteChatFailed')}
              </p>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
};
