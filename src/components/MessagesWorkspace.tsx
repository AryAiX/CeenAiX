import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  ChevronRight,
  ClipboardList,
  FileText,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  PenLine,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { useDoctorPatients, useMessagingHub } from '../hooks';
import { useClinicInboxStaff } from '../hooks/use-clinic-inbox-staff';
import { ClinicThreadAssignment } from './clinic/ClinicThreadAssignment';
import { usePatientCareTeam } from '../hooks/use-patient-care-team';
import { useAuth } from '../lib/auth-context';
import { dateTimeFormatWithNumerals, formatRelativeTime, resolveLocale } from '../lib/i18n-ui';
import {
  type MessageBodyPart,
  type MessageActionKind,
  type MessageActionPayload,
  MESSAGE_DRAFT_MAX_LENGTH,
  buildMessageActionPath,
  parseMessageBodyParts,
  serializeMessageBodyParts,
  trimMessageDraft,
} from '../lib/messaging';
import { Skeleton } from './Skeleton';
import { AttachedFiles, AttachFileButton, MessageAttachmentList } from './messages/MessageAttachments';
import { useMessageAttachments } from '../hooks/use-message-attachments';
import { isMessageAttachmentsEnabled, type MessageAttachmentPickProblem } from '../lib/message-attachments';
import { ClinicContactPicker } from './ClinicContactPicker';
import { appointmentUi, initialsOf, ui } from './patient-ui/ui';
import { specialtyLabel } from '../lib/specialty-label';

interface MessagesWorkspaceProps {
  // QA-606 (B-L02): lab staff read and answer the messages they sent to ordering doctors.
  role: 'patient' | 'doctor' | 'pharmacy' | 'clinic' | 'lab';
}

const AVATAR_GRADIENTS: readonly string[] = [
  'from-slate-800 to-teal-700',
  'from-emerald-700 to-teal-600',
  'from-blue-700 to-indigo-600',
  'from-rose-600 to-pink-600',
  'from-amber-600 to-orange-500',
  'from-violet-700 to-fuchsia-600',
  'from-cyan-700 to-sky-600',
  'from-slate-700 to-slate-500',
];

function avatarInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '•';
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function avatarGradient(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

/** Patient redesign (rezhina, Messages demo v21): soft initials circles instead of bright gradients. */
const PATIENT_AVATAR_TONES: readonly string[] = [
  'bg-[#DCE7F5] text-[#1E4E8C]',
  'bg-[#F3E8D8] text-[#7A5223]',
  'bg-[#E2EEE6] text-[#2F6B47]',
  'bg-[#EFE4EE] text-[#7A3E6E]',
  'bg-[#E4ECF1] text-[#2E5468]',
];

function patientAvatarTone(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return PATIENT_AVATAR_TONES[hash % PATIENT_AVATAR_TONES.length];
}

/** Messages blue (sky) for the patient Messages page; teal stays for anything that goes to Appointments. */
const PATIENT_MSG = {
  /** White with a blue outline, like New message on the Dashboard (rezhina's pick B). */
  newMessage:
    'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-[#8DBAF0] bg-white px-3.5 text-sm font-semibold text-[#1A5CB8] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition hover:bg-[#F1F7FE] outline-none focus-visible:ring-[3px] focus-visible:ring-[#E3EFFD]',
  /** Solid sky, no gradient. */
  primary:
    'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] bg-[#1E6FD9] px-4 text-sm font-semibold text-white shadow-[0_6px_14px_-8px_rgba(30,111,217,0.75)] transition hover:bg-[#1A5CB8] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none outline-none focus-visible:ring-[3px] focus-visible:ring-[#E3EFFD]',
  secondary:
    'inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#E3EFFD]',
  card: 'flex min-h-0 flex-col overflow-hidden rounded-[20px] border border-slate-900/[0.04] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]',
};

/** A plain boolean (not a type guard), so the other portals' layout below keeps its own role checks unchanged. */
const usesPatientLayout = (role: MessagesWorkspaceProps['role']): boolean => role === 'patient';

export const MessagesWorkspace = ({ role }: MessagesWorkspaceProps) => {
  const navigate = useNavigate();
  const { conversationId } = useParams<{ conversationId?: string }>();
  const [searchParams] = useSearchParams();
  const { t, i18n } = useTranslation('common');
  const { user } = useAuth();
  const namespace =
    role === 'patient'
      ? 'patient.messages'
      : role === 'pharmacy'
        ? 'pharmacy.messages'
        : role === 'clinic'
          ? 'clinic.messages'
          : role === 'lab'
            ? 'lab.messages'
            : 'doctor.messages';
  const pharmacyParam = searchParams.get('pharmacy');
  const composeParam = role === 'patient'
    ? 'doctor'
    : role === 'pharmacy'
      ? 'patient'
      : role === 'clinic'
        ? (searchParams.get('doctor') ? 'doctor' : 'patient')
        : 'patient';
  // QA-606: the lab starts a conversation only from a lab order (lab_message_order_doctor), never from the URL.
  const composeTargetId = role === 'lab'
    ? null
    : role === 'patient'
      ? (pharmacyParam ?? searchParams.get('doctor'))
      : searchParams.get(composeParam);
  const draftParam = searchParams.get('draft');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [doctorComposerBody, setDoctorComposerBody] = useState('');
  const [doctorComposerFocused, setDoctorComposerFocused] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageText, setEditingMessageText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletedMessageIds, setDeletedMessageIds] = useState<Set<string>>(new Set());
  const [undoMessageId, setUndoMessageId] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  // Patient layout only: which of your own messages has its Edit / Delete row open.
  const [messageMenuId, setMessageMenuId] = useState<string | null>(null);
  const patientThreadRef = useRef<HTMLDivElement | null>(null);
  const undoTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const bootstrappedTargetRef = useRef<string | null>(null);
  const draftPrefillRef = useRef<string | null>(null);
  const doctorComposerRef = useRef<HTMLDivElement | null>(null);
  const doctorComposerSelectionRef = useRef<Range | null>(null);
  const locale = resolveLocale(i18n.language);
  const {
    conversations,
    activeConversation,
    activeConversationId,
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
  } = useMessagingHub(user?.id, conversationId ?? null);

  // QA-622 / B-D02: files for the next message, and the files of sent messages.
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachProblem, setAttachProblem] = useState<MessageAttachmentPickProblem | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const messageIds = useMemo(() => messages.map((message) => message.id), [messages]);
  const attachmentsByMessage = useMessageAttachments(activeConversationId, messageIds);
  useEffect(() => {
    setAttachedFiles([]);
    setAttachProblem(null);
  }, [activeConversationId]);
  const pickFiles = (files: File[], problem: MessageAttachmentPickProblem | null) => {
    setAttachedFiles(files);
    setAttachProblem(problem);
  };
  const removeAttachedFile = (index: number) => {
    setAttachedFiles((current) => current.filter((_, position) => position !== index));
    setAttachProblem(null);
  };

  // QA-014: patients start a conversation from here by picking a doctor from their care team.
  const isPatient = role === 'patient';
  const [careTeamOpen, setCareTeamOpen] = useState(false);
  const [careTeamBusyId, setCareTeamBusyId] = useState<string | null>(null);
  const [careTeamError, setCareTeamError] = useState<string | null>(null);
  const [patientPickerOpen, setPatientPickerOpen] = useState(false);
  const [patientPickerQuery, setPatientPickerQuery] = useState('');
  const careTeam = usePatientCareTeam(isPatient ? user?.id : null);

  // QA-155: doctors can start a conversation here too, by picking one of their patients. The list
  // only loads while the picker is open.
  const isDoctor = role === 'doctor';
  // QA-218: clinics start conversations too, with their doctors or patients with a visit there.
  const isClinic = role === 'clinic';
  const canStartConversations = isPatient || isDoctor || isClinic;
  // CLN-06: shared clinic inbox (assignment and colleague names).
  const clinicStaff = useClinicInboxStaff(isClinic && Boolean(user?.id));
  const clinicStaffNames = useMemo(
    () => new Map((clinicStaff.data ?? []).map((member) => [member.userId, member.fullName])),
    [clinicStaff.data]
  );
  const doctorPatients = useDoctorPatients(isDoctor && patientPickerOpen ? user?.id : null);
  const pickerPatients = useMemo(() => {
    const query = patientPickerQuery.trim().toLowerCase();
    const all = doctorPatients.data ?? [];
    return query ? all.filter((patient) => patient.name.toLowerCase().includes(query)) : all;
  }, [doctorPatients.data, patientPickerQuery]);
  const newConversationLabel = isPatient
    ? t('patient.messages.careTeam.newMessage')
    : isClinic
      ? t('clinic.messages.picker.newMessage')
      : t('doctor.messages.newMessage');

  const openCareTeam = () => {
    setCareTeamError(null);
    setCareTeamOpen(true);
  };

  const openNewConversation = () => {
    if (isPatient) {
      openCareTeam();
      return;
    }
    setCareTeamError(null);
    setPatientPickerQuery('');
    setPatientPickerOpen(true);
  };

  const closePickers = () => {
    setCareTeamOpen(false);
    setPatientPickerOpen(false);
  };

  /** Opens the existing conversation with this person, or starts one (patients pick doctors, doctors pick patients). */
  const startConversationWith = async (counterpartId: string) => {
    const existing = conversations.find((conversation) => conversation.counterpart.id === counterpartId);
    if (existing) {
      closePickers();
      navigate(`/${role}/messages/${existing.id}`);
      return;
    }
    setCareTeamBusyId(counterpartId);
    setCareTeamError(null);
    const { conversationId: nextConversationId } = await ensureDirectConversation(
      counterpartId,
      t(`${namespace}.defaultSubject`)
    );
    setCareTeamBusyId(null);
    if (nextConversationId) {
      closePickers();
      navigate(`/${role}/messages/${nextConversationId}`);
    } else {
      setCareTeamError(
        isPatient
          ? t('patient.messages.careTeam.startError')
          : isClinic
            ? t('clinic.messages.picker.startError')
            : t('doctor.messages.startError')
      );
    }
  };

  useEffect(() => {
    if (!composeTargetId || !user?.id) {
      return;
    }

    const bootstrapKey = `${composeParam}:${composeTargetId}`;
    if (bootstrappedTargetRef.current === bootstrapKey) {
      return;
    }

    bootstrappedTargetRef.current = bootstrapKey;

    void (async () => {
      const { conversationId: nextConversationId } = await ensureDirectConversation(
        composeTargetId,
        t(`${namespace}.defaultSubject`)
      );

      if (nextConversationId) {
        // QA-274: searchParams.get() gives the decoded text, so it must be encoded again before it
        // goes back into the address ("1% cream", "A & B" or "#2" used to break or crash the page).
        const draftValue = searchParams.get('draft');
        const target = draftValue
          ? `/${role}/messages/${nextConversationId}?draft=${encodeURIComponent(draftValue)}`
          : `/${role}/messages/${nextConversationId}`;
        navigate(target, { replace: true });
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composeParam, composeTargetId, ensureDirectConversation, namespace, navigate, role, t, user?.id]);

  useEffect(() => {
    if (!draftParam || !activeConversationId) return;
    if (draftPrefillRef.current === activeConversationId) return;
    draftPrefillRef.current = activeConversationId;
    // QA-274: already decoded by searchParams.get(); decoding a second time threw on a "%" in the text.
    const decoded = draftParam;
    if (role === 'doctor') {
      setDoctorComposerBody(decoded);
      setTimeout(() => {
        if (doctorComposerRef.current) {
          doctorComposerRef.current.innerText = decoded;
        }
      }, 100);
    } else {
      setDraft(decoded);
    }
  }, [draftParam, activeConversationId, role]);

  // Only hides the Undo banner: the delete itself already happened (QA-154).
  useEffect(() => {
    const timers = undoTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  // Patient layout: a conversation opens at its newest message and follows new ones (as in the approved demo).
  useEffect(() => {
    if (role !== 'patient' || loadingMessages) return;
    const node = patientThreadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [role, loadingMessages, messages.length, activeConversationId]);

  const filteredConversations = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (!normalizedQuery) {
      return conversations;
    }

    return conversations.filter((conversation) => {
      const haystacks = [
        conversation.counterpart.name,
        conversation.counterpart.email ?? '',
        conversation.subject ?? '',
        conversation.lastMessagePreview ?? '',
      ];

      return haystacks.some((value) => value.toLowerCase().includes(normalizedQuery));
    });
  }, [conversations, searchQuery]);

  const doctorQuickActions = useMemo(() => {
    if (role !== 'doctor' || !user?.id || !activeConversation) {
      return [];
    }

    // QA-152: chips store a path inside the app, never this browser's web address.
    const bookingLink = buildMessageActionPath('booking_link', user.id);

    return [
      {
        id: 'booking-link',
        label: t('doctor.messages.quickActions.bookingLink'),
        icon: CalendarPlus,
        action: {
          kind: 'booking_link' as const,
          href: bookingLink,
        },
      },
      {
        id: 'intake-reminder',
        label: t('doctor.messages.quickActions.intakeReminder'),
        icon: ClipboardList,
        action: {
          kind: 'appointments_link' as const,
          href: buildMessageActionPath('appointments_link'),
        },
      },
      {
        id: 'records-reminder',
        label: t('doctor.messages.quickActions.recordsReminder'),
        icon: FileText,
        action: {
          kind: 'records_link' as const,
          href: buildMessageActionPath('records_link'),
        },
      },
    ];
  }, [activeConversation, role, t, user?.id]);

  const getActionLabel = (kind: MessageActionKind) => {
    switch (kind) {
      case 'booking_link':
        return t('doctor.messages.actionLabels.bookingLink');
      case 'appointments_link':
        return t('doctor.messages.actionLabels.appointmentsLink');
      case 'records_link':
        return t('doctor.messages.actionLabels.recordsLink');
      default:
        return t('doctor.messages.actionLabels.bookingLink');
    }
  };

  const formatTimestamp = (value: string) =>
    new Date(value).toLocaleString(
      locale,
      dateTimeFormatWithNumerals(i18n.language, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    );

  const getCurrentComposerBody = () => (role === 'doctor' ? doctorComposerBody : draft);

  const submitCurrentComposer = async () => {
    const composerBody = getCurrentComposerBody();

    if (!trimMessageDraft(composerBody) && attachedFiles.length === 0) {
      return false;
    }

    const didSend =
      attachedFiles.length > 0
        ? await sendMessage(composerBody, attachedFiles, setUploadProgress)
        : await sendMessage(composerBody);

    if (didSend) {
      setAttachedFiles([]);
      setAttachProblem(null);
      setDraft('');
      setDoctorComposerBody('');
      doctorComposerSelectionRef.current = null;
      if (doctorComposerRef.current) {
        doctorComposerRef.current.innerHTML = '';
      }
    }

    return didSend;
  };

  const getCurrentSelectionRange = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return null;
    }

    const range = selection.getRangeAt(0);
    const root = doctorComposerRef.current;
    if (!root || !range.commonAncestorContainer) {
      return null;
    }

    const ancestor =
      range.commonAncestorContainer.nodeType === Node.TEXT_NODE
        ? range.commonAncestorContainer.parentNode
        : range.commonAncestorContainer;

    if (ancestor && root.contains(ancestor)) {
      return range.cloneRange();
    }

    return null;
  };

  const updateStoredComposerSelection = () => {
    if (role !== 'doctor') {
      return;
    }

    const range = getCurrentSelectionRange();
    if (range) {
      doctorComposerSelectionRef.current = range;
    }
  };

  const createComposerActionChip = (action: MessageActionPayload) => {
    const chip = document.createElement('span');
    chip.contentEditable = 'false';
    chip.dataset.messageActionKind = action.kind;
    chip.dataset.messageActionHref = action.href;
    chip.className =
      'mx-1 inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 align-middle text-xs font-semibold text-emerald-800';

    const label = document.createElement('span');
    label.textContent = getActionLabel(action.kind);

    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className =
      'rounded-full text-emerald-900/80 transition hover:text-emerald-950';
    removeButton.setAttribute('aria-label', t('doctor.messages.removeAction'));
    removeButton.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true" class="h-3.5 w-3.5"><path fill="currentColor" d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7A1 1 0 0 0 5.7 7.11L10.59 12 5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4Z"></path></svg>';
    removeButton.addEventListener('click', (event) => {
      event.preventDefault();
      chip.remove();
      syncDoctorComposerState();
      doctorComposerRef.current?.focus();
    });

    chip.append(label, removeButton);
    return chip;
  };

  const serializeDoctorComposerDom = () => {
    const root = doctorComposerRef.current;
    if (!root) {
      return '';
    }

    const parts: MessageBodyPart[] = [];

    root.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push({ type: 'text', value: node.textContent ?? '' });
        return;
      }

      if (!(node instanceof HTMLElement)) {
        return;
      }

      if (node.dataset.messageActionKind && node.dataset.messageActionHref) {
        parts.push({
          type: 'action',
          action: {
            kind: node.dataset.messageActionKind as MessageActionKind,
            href: node.dataset.messageActionHref,
          },
        });
        return;
      }

      if (node.tagName === 'BR') {
        parts.push({ type: 'text', value: '\n' });
        return;
      }

      parts.push({ type: 'text', value: node.textContent ?? '' });
    });

    return serializeMessageBodyParts(parts);
  };

  const syncDoctorComposerState = () => {
    setDoctorComposerBody(serializeDoctorComposerDom());
    updateStoredComposerSelection();
  };

  const focusDoctorComposerAtEnd = () => {
    const root = doctorComposerRef.current;
    if (!root) {
      return null;
    }

    root.focus();
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    doctorComposerSelectionRef.current = range.cloneRange();
    return range;
  };

  const insertLineBreakIntoDoctorComposer = () => {
    const root = doctorComposerRef.current;
    if (!root) {
      return;
    }

    const range = doctorComposerSelectionRef.current ?? focusDoctorComposerAtEnd();
    if (!range) {
      return;
    }

    const br = document.createElement('br');
    range.deleteContents();
    range.insertNode(br);

    const spacer = document.createTextNode('');
    br.after(spacer);

    const nextRange = document.createRange();
    nextRange.setStart(spacer, 0);
    nextRange.collapse(true);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(nextRange);
    doctorComposerSelectionRef.current = nextRange.cloneRange();
    syncDoctorComposerState();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submitCurrentComposer();
  };

  const handleComposerKeyDown = async (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) {
      return;
    }

    event.preventDefault();

    if (!trimMessageDraft(draft) && attachedFiles.length === 0) {
      return;
    }

    await submitCurrentComposer();
  };

  const addQuickAction = (action: MessageActionPayload) => {
    if (role !== 'doctor') {
      return;
    }

    const root = doctorComposerRef.current;
    if (!root) {
      return;
    }

    const existingChip = root.querySelector(
      `[data-message-action-kind="${action.kind}"]`
    );
    if (existingChip) {
      return;
    }

    const chip = createComposerActionChip(action);
    const trailingSpace = document.createTextNode(' ');
    const range = doctorComposerSelectionRef.current ?? focusDoctorComposerAtEnd();

    if (!range) {
      return;
    }

    range.deleteContents();
    const fragment = document.createDocumentFragment();
    fragment.append(chip, trailingSpace);
    range.insertNode(fragment);

    const nextRange = document.createRange();
    nextRange.setStart(trailingSpace, trailingSpace.textContent?.length ?? 0);
    nextRange.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(nextRange);
    doctorComposerSelectionRef.current = nextRange.cloneRange();
    syncDoctorComposerState();
  };
  const handleEditMessage = (messageId: string, currentBody: string) => {
    setEditingMessageId(messageId);
    setEditingMessageText(currentBody);
  };

  const handleSaveEdit = async (messageId: string) => {
    if (!editingMessageText.trim()) return;
    setSavingEdit(true);
    const success = await updateMessage(messageId, editingMessageText);
    setSavingEdit(false);
    if (success) {
      setEditingMessageId(null);
      setEditingMessageText('');
    }
  };

  const handleCancelEdit = () => {
    setEditingMessageId(null);
    setEditingMessageText('');
  };

  // QA-154: the message is deleted straight away, and Undo (for 5 seconds) puts it back. It used to
  // wait 5 seconds before deleting, and leaving the page in that time silently cancelled the delete:
  // the message had vanished for the sender but the other person still saw it.
  const handleDeleteMessage = async (messageId: string) => {
    setDeletedMessageIds((prev) => new Set([...prev, messageId]));
    setUndoMessageId(messageId);
    if (undoTimers.current[messageId]) clearTimeout(undoTimers.current[messageId]);
    undoTimers.current[messageId] = setTimeout(() => {
      setUndoMessageId((current) => (current === messageId ? null : current));
      delete undoTimers.current[messageId];
    }, 5000);

    const deleted = await deleteMessage(messageId);
    if (!deleted) {
      // Nothing was deleted, so show the message again (the error banner explains).
      clearTimeout(undoTimers.current[messageId]);
      delete undoTimers.current[messageId];
      setUndoMessageId((current) => (current === messageId ? null : current));
      setDeletedMessageIds((prev) => {
        const next = new Set(prev);
        next.delete(messageId);
        return next;
      });
    }
  };

  const handleUndoDelete = async (messageId: string) => {
    if (undoTimers.current[messageId]) {
      clearTimeout(undoTimers.current[messageId]);
      delete undoTimers.current[messageId];
    }
    setUndoMessageId(null);
    const restored = await restoreMessage(messageId);
    if (restored) {
      setDeletedMessageIds((prev) => {
        const next = new Set(prev);
        next.delete(messageId);
        return next;
      });
    }
  };
  const renderInlineText = (text: string, isOwn: boolean) => {
    const linkClassName = isOwn
      ? 'font-semibold underline text-white'
      : 'font-semibold underline text-emerald-700';

    return text.split('\n').map((line, lineIndex, lines) => (
      <span key={`${lineIndex}-${line}`}>
        {line.split(/(https?:\/\/[^\s]+)/g).map((segment, segmentIndex) =>
          /^https?:\/\/[^\s]+$/.test(segment) ? (
            <a
              key={`${lineIndex}-${segmentIndex}-${segment}`}
              href={segment}
              target="_blank"
              rel="noreferrer"
              className={linkClassName}
            >
              {segment}
            </a>
          ) : (
            <span key={`${lineIndex}-${segmentIndex}`}>{segment}</span>
          )
        )}
        {lineIndex < lines.length - 1 ? <br /> : null}
      </span>
    ));
  };

  const renderActionBadge = (
    action: MessageActionPayload,
    options: {
      isOwn: boolean;
      removable?: boolean;
      onRemove?: () => void;
      insideComposer?: boolean;
    }
  ) => {
    const { isOwn, removable = false, onRemove, insideComposer = false } = options;
    const actionClassName = isOwn
      ? 'border-white/25 bg-white/15 text-white hover:bg-white/20'
      : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100';
    const spacingClassName = insideComposer ? '' : 'mx-1 align-middle';

    const content = (
      <>
        <span>{getActionLabel(action.kind)}</span>
        {removable ? (
          <button
            type="button"
            onClick={onRemove}
            className={`rounded-full transition ${isOwn ? 'text-white/80 hover:text-white' : 'text-emerald-900/80 hover:text-emerald-950'}`}
            aria-label={t('doctor.messages.removeAction')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </>
    );

    if (removable) {
      return (
        <span
          key={`${action.kind}-${action.href}`}
          className={`${spacingClassName} inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition ${actionClassName}`}
        >
          {content}
        </span>
      );
    }

    return (
      <a
        key={`${action.kind}-${action.href}`}
        href={action.href}
        onClick={(event) => {
          // QA-152: chips only open pages inside the app (checked in parseMessageBodyParts), in the same tab.
          event.preventDefault();
          navigate(action.href);
        }}
        className={`${spacingClassName} inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition ${actionClassName}`}
      >
        {content}
      </a>
    );
  };

  const renderMessageBody = (body: string, isOwn: boolean) => {
    const parts = parseMessageBodyParts(body);

    return parts.length > 0 ? (
      <div className="text-sm leading-6">
        {parts.map((part, index) =>
          part.type === 'text' ? (
            <span key={`text-${index}`}>{renderInlineText(part.value, isOwn)}</span>
          ) : (
            renderActionBadge(part.action, { isOwn })
          )
        )}
      </div>
    ) : null;
  };

  const theme =
    role === 'clinic'
      ? {
          selected: 'border-teal-200 bg-teal-50',
          badge: 'bg-teal-100 text-teal-700',
          button: 'from-teal-700 to-teal-500',
          composerBorder: 'focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-500/20',
          composerButton: 'bg-teal-600 hover:bg-teal-700',
          ownBubble: 'border-teal-200 bg-teal-600 text-white',
        }
      : role === 'doctor'
      ? {
          selected: 'border-emerald-200 bg-emerald-50',
          badge: 'bg-emerald-100 text-emerald-700',
          button: 'from-slate-900 to-emerald-700',
          composerBorder: 'focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20',
          composerButton: 'bg-emerald-600 hover:bg-emerald-700',
          ownBubble: 'border-emerald-200 bg-emerald-600 text-white',
        }
      : role === 'lab'
      ? {
          selected: 'border-indigo-200 bg-indigo-50',
          badge: 'bg-indigo-100 text-indigo-700',
          button: 'from-[#0f2d4a] to-indigo-600',
          composerBorder: 'focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20',
          composerButton: 'bg-indigo-600 hover:bg-indigo-700',
          ownBubble: 'border-indigo-200 bg-indigo-600 text-white',
        }
      : role === 'pharmacy'
      ? {
          selected: 'border-emerald-200 bg-emerald-50',
          badge: 'bg-emerald-100 text-emerald-700',
          button: 'from-emerald-800 to-emerald-600',
          composerBorder: 'focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20',
          composerButton: 'bg-emerald-600 hover:bg-emerald-700',
          ownBubble: 'border-emerald-200 bg-emerald-600 text-white',
        }
      : {
          selected: 'border-cyan-200 bg-cyan-50',
          badge: 'bg-cyan-100 text-cyan-700',
          button: 'from-ceenai-blue to-ceenai-cyan',
          composerBorder: 'focus-within:border-cyan-500 focus-within:ring-2 focus-within:ring-cyan-500/20',
          composerButton: 'bg-cyan-600 hover:bg-cyan-700',
          ownBubble: 'border-cyan-200 bg-cyan-600 text-white',
        };

  // ---------------------------------------------------------------------------
  // Patient Messages redesign (rezhina, approved demo v21, 3 Dec 2026). Doctor, pharmacy and clinic
  // portals keep the layout below this function exactly as before.
  // ---------------------------------------------------------------------------
  const dayLabel = (value: string) => {
    const date = new Date(value);
    const today = new Date();
    if (date.toDateString() === today.toDateString()) {
      return t('patientUi.when.today', { defaultValue: 'Today' });
    }
    return date.toLocaleDateString(
      locale,
      dateTimeFormatWithNumerals(i18n.language, { weekday: 'short', day: 'numeric', month: 'short' })
    );
  };

  const renderPatientActionChip = (action: MessageActionPayload, isOwn: boolean) => {
    const goesToAppointments = action.kind === 'booking_link' || action.kind === 'appointments_link';
    const tone = isOwn
      ? 'border-white/30 bg-white/15 text-white hover:bg-white/25'
      : goesToAppointments
        ? 'border-[#99DDD3] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#E6FAF6]'
        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50';
    return (
      <a
        key={`${action.kind}-${action.href}`}
        href={action.href}
        onClick={(event) => {
          // QA-152: chips only open pages inside the app (checked in parseMessageBodyParts), in the same tab.
          event.preventDefault();
          navigate(action.href);
        }}
        className={`mx-0.5 my-1 inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3 align-middle text-sm font-semibold no-underline transition ${tone}`}
      >
        <span>{getActionLabel(action.kind)}</span>
        <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden />
      </a>
    );
  };

  const renderPatientInlineText = (text: string, isOwn: boolean) =>
    text.split('\n').map((line, lineIndex, lines) => (
      <span key={`${lineIndex}-${line}`}>
        {line.split(/(https?:\/\/[^\s]+)/g).map((segment, segmentIndex) =>
          /^https?:\/\/[^\s]+$/.test(segment) ? (
            <a
              key={`${lineIndex}-${segmentIndex}-${segment}`}
              href={segment}
              target="_blank"
              rel="noreferrer"
              className={`font-semibold underline [overflow-wrap:anywhere] ${isOwn ? 'text-white' : 'text-[#0A6A96]'}`}
            >
              {segment}
            </a>
          ) : (
            <span key={`${lineIndex}-${segmentIndex}`}>{segment}</span>
          )
        )}
        {lineIndex < lines.length - 1 ? <br /> : null}
      </span>
    ));

  const renderPatientMessageBody = (body: string, isOwn: boolean) => {
    const parts = parseMessageBodyParts(body);
    return parts.length > 0 ? (
      <div className="text-sm leading-[1.55]">
        {parts.map((part, index) =>
          part.type === 'text' ? (
            <bdi key={`text-${index}`}>{renderPatientInlineText(part.value, isOwn)}</bdi>
          ) : (
            renderPatientActionChip(part.action, isOwn)
          )
        )}
      </div>
    ) : null;
  };

  const patientEmptyBox = (icon: ReactNode, title: string, body: string, action?: ReactNode) => (
    // Same empty-state look as the other patient pages (review 6A): 20px sky line icon, 16 bold title, one grey line.
    <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
      <span className="mb-2 text-[#1E6FD9] [&>svg]:h-5 [&>svg]:w-5" aria-hidden>
        {icon}
      </span>
      <p className="text-base font-bold leading-snug text-slate-900">{title}</p>
      <p className="mt-2 max-w-[300px] text-sm leading-normal text-slate-500 [text-wrap:balance]">{body}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );

  const renderPatientWorkspace = () => {
    const searching = Boolean(searchQuery.trim());
    const listLoading = loadingConversations && conversations.length === 0;
    let previousDay = '';

    return (
      <>
        {/* Phone: the list, or the open conversation filling the screen. Desktop: both side by side, the same height. */}
        <div className="grid gap-5 lg:h-[calc(100dvh-296px)] lg:min-h-[540px] lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className={`${PATIENT_MSG.card}${conversationId ? ' hidden lg:flex' : ''}`}>
            <div className="shrink-0 border-b border-[#EEF2F6] p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h2 className="text-[17px] font-bold leading-snug text-slate-900">{t(`${namespace}.conversations`)}</h2>
                  <span className="whitespace-nowrap text-[13px] font-medium text-slate-500">
                    {/* A grey bar while the list loads, not "0 threads" (review item 13). */}
                    {loadingConversations && conversations.length === 0 ? (
                      <span className="inline-block h-[0.9em] w-16 animate-pulse rounded-md bg-gray-200 align-middle" aria-hidden="true" />
                    ) : (
                      t(`${namespace}.conversationCount`, { count: conversations.length })
                    )}
                  </span>
                </div>
                {loadingConversations || conversations.length > 0 ? (
                  <button
                    type="button"
                    onClick={openNewConversation}
                    data-testid="messages-new-conversation"
                    className={PATIENT_MSG.newMessage}
                  >
                    <Plus className="h-[18px] w-[18px]" aria-hidden />
                    {newConversationLabel}
                  </button>
                ) : null}
              </div>
              <label className="relative mt-3.5 block">
                <Search className={ui.searchIcon} aria-hidden />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t('patient.messages.searchShort', { defaultValue: 'Search conversations' })}
                  aria-label={t(`${namespace}.searchPlaceholder`)}
                  className={`${ui.input.replace('focus:border-[#0A6A96]', 'focus:border-[#93C1F3]').replace('focus:ring-[#D3ECF7]', 'focus:ring-[#E3EFFD]')} ${ui.inputSearch}`}
                />
              </label>
            </div>

            <div
              className={`flex flex-1 flex-col p-2 lg:min-h-0 lg:overflow-y-auto${
                listLoading || filteredConversations.length === 0 ? ' min-h-[240px]' : ''
              }`}
            >
              {/* Grey rows only on the first load; a later reload keeps the list on screen (no flicker). */}
              {listLoading ? (
                <div className="space-y-2 p-1">
                  {Array.from({ length: 5 }).map((_, index) => (
                    <div key={index} className="rounded-[14px] p-3">
                      <Skeleton className="h-4 w-1/2" />
                      <Skeleton className="mt-3 h-3 w-5/6" />
                      <Skeleton className="mt-2 h-3 w-1/3" />
                    </div>
                  ))}
                </div>
              ) : filteredConversations.length === 0 ? (
                patientEmptyBox(
                  searching ? <Search className="h-6 w-6" /> : <Users className="h-[26px] w-[26px]" />,
                  searching ? t(`${namespace}.noResultsTitle`) : t(`${namespace}.noneTitle`),
                  searching ? t(`${namespace}.noResultsBody`) : t(`${namespace}.noneBody`),
                  !searching ? (
                    <button
                      type="button"
                      onClick={openNewConversation}
                      data-testid="messages-empty-new-conversation"
                      className={PATIENT_MSG.newMessage}
                    >
                      <Plus className="h-[18px] w-[18px]" aria-hidden />
                      {newConversationLabel}
                    </button>
                  ) : null
                )
              ) : (
                <div>
                  {filteredConversations.map((conversation, index) => {
                    const isActive = conversation.id === activeConversationId;
                    const unread = conversation.unreadCount > 0;
                    const previousActive = index > 0 && filteredConversations[index - 1].id === activeConversationId;

                    return (
                      <button
                        key={conversation.id}
                        type="button"
                        onClick={() => navigate(`/${role}/messages/${conversation.id}`)}
                        className={`relative grid w-full grid-cols-[40px_minmax(0,1fr)] gap-3 rounded-[14px] p-3 text-start transition ${
                          // The selected row is marked on desktop only: on a phone the list and the conversation are separate screens.
                          isActive ? 'hover:bg-slate-50 lg:bg-[#F1F7FE] lg:shadow-[inset_0_0_0_1px_#DCEAFB] lg:hover:bg-[#F1F7FE]' : 'hover:bg-slate-50'
                        }`}
                      >
                        {index > 0 && !(isActive || previousActive) ? (
                          <span className="absolute end-3 start-16 top-0 h-px bg-slate-100" aria-hidden />
                        ) : null}
                        <span
                          className={`grid h-10 w-10 place-items-center rounded-full text-sm font-bold ${patientAvatarTone(
                            conversation.counterpart.id ?? conversation.counterpart.name
                          )}`}
                          aria-hidden
                        >
                          {initialsOf(conversation.counterpart.name)}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-2">
                            <span className={`min-w-0 flex-1 truncate text-base text-slate-900 ${unread ? 'font-bold' : 'font-semibold'}`}>
                              {conversation.counterpart.name}
                            </span>
                            <span className={`shrink-0 whitespace-nowrap text-[13px] ${unread ? 'font-semibold text-[#1A5CB8]' : 'text-slate-500'}`}>
                              {conversation.lastMessageAt ? formatRelativeTime(t, conversation.lastMessageAt) : ''}
                            </span>
                          </span>
                          <span className={`mt-0.5 line-clamp-2 text-sm leading-snug ${unread ? 'text-slate-800' : 'text-slate-600'}`}>
                            <bdi>{conversation.lastMessagePreview ?? t(`${namespace}.emptyPreview`)}</bdi>
                          </span>
                          <span className="mt-1.5 flex items-center justify-between gap-2 text-[13px] text-slate-500">
                            <span className="min-w-0 truncate">{conversation.subject ?? t(`${namespace}.defaultSubject`)}</span>
                            {unread ? (
                              <span className="shrink-0 whitespace-nowrap rounded-full bg-[#1E6FD9] px-2.5 py-px font-semibold text-white">
                                {t(`${namespace}.unreadCount`, { count: conversation.unreadCount })}
                              </span>
                            ) : !conversation.lastMessageAt ? (
                              <span className="shrink-0">{t(`${namespace}.newConversation`)}</span>
                            ) : null}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Phone: an open conversation fills the screen under the top bar, edge to edge (the page padding is cancelled). */}
          <div
            className={`${PATIENT_MSG.card} ${
              conversationId
                ? '-mx-4 -mt-4 -mb-[calc(1rem+var(--safe-bottom))] h-[calc(100dvh-56px)] rounded-none border-0 shadow-none sm:-mx-6 sm:-mt-6 sm:-mb-[calc(1.5rem+var(--safe-bottom))] lg:mx-0 lg:my-0 lg:h-auto lg:rounded-[20px] lg:border lg:shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]'
                : 'hidden lg:flex'
            }`}
          >
            {conversationError ? (
              <div className="shrink-0 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{t(`${namespace}.loadError`)}</div>
            ) : null}
            {threadError ? (
              <div className="shrink-0 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{t(`${namespace}.threadError`)}</div>
            ) : null}
            {actionError ? (
              <div className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{actionError}</div>
            ) : null}

            {activeConversation ? (
              <>
                <div className="flex shrink-0 items-center gap-2 border-b border-slate-100 bg-white py-1.5 pe-1.5 ps-1 lg:gap-3 lg:px-4 lg:py-3.5">
                  <button
                    type="button"
                    onClick={() => navigate(`/${role}/messages`)}
                    aria-label={t('shared.backToConversations')}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-700 transition hover:bg-slate-100 lg:hidden"
                  >
                    <ArrowLeft className="h-[22px] w-[22px] rtl:rotate-180" />
                  </button>
                  <span
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-bold lg:h-10 lg:w-10 lg:text-sm ${patientAvatarTone(
                      activeConversation.counterpart.id ?? activeConversation.counterpart.name
                    )}`}
                    aria-hidden
                  >
                    {initialsOf(activeConversation.counterpart.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-slate-900">{activeConversation.counterpart.name}</p>
                    <p className="truncate text-[13px] text-slate-500">
                      {activeConversation.lastMessageAt
                        ? t(`${namespace}.lastUpdated`, { time: formatTimestamp(activeConversation.lastMessageAt) })
                        : t(`${namespace}.newConversation`)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    title={t('messaging.viewProfile')}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-0.5 rounded-[10px] pe-1 ps-2 text-sm font-semibold text-[#1A5CB8] transition hover:bg-[#F1F7FE] lg:pe-1.5 lg:ps-2.5"
                  >
                    {t('patient.messages.profileLink', { defaultValue: 'Profile' })}
                    <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
                  </button>
                </div>

                <div ref={patientThreadRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-slate-50 px-3 pb-2 pt-3 lg:px-5 lg:pt-4">
                  {loadingMessages ? (
                    <div className="space-y-4">
                      {Array.from({ length: 4 }).map((_, index) => (
                        <div key={index} className={index % 2 === 0 ? 'flex justify-end' : 'flex justify-start'}>
                          <div className="w-3/4 max-w-md rounded-2xl border border-slate-100 bg-white p-4">
                            <Skeleton className="h-4 w-1/3" />
                            <Skeleton className="mt-3 h-3 w-full" />
                            <Skeleton className="mt-2 h-3 w-2/3" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : messages.length === 0 ? (
                    patientEmptyBox(
                      <PenLine className="h-[26px] w-[26px]" />,
                      t(`${namespace}.threadEmptyTitle`),
                      t(`${namespace}.threadEmptyBody`)
                    )
                  ) : (
                    <>
                      {messages.map((message) => {
                        // Deleted messages are hidden; the Undo banner is shown below the list (QA-154).
                        if (deletedMessageIds.has(message.id)) {
                          return null;
                        }
                        const isOwn = message.sender_id === user?.id;
                        const day = new Date(message.sent_at).toDateString();
                        const showDay = day !== previousDay;
                        previousDay = day;
                        const menuOpen = messageMenuId === message.id;
                        const editedLabel =
                          message.edited_at && editingMessageId !== message.id ? (
                            <>
                              <span className="text-slate-300" aria-hidden>
                                ·
                              </span>
                              <span
                                title={new Date(message.edited_at).toLocaleString(
                                  locale,
                                  dateTimeFormatWithNumerals(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
                                )}
                              >
                                {t('messaging.edited')}
                              </span>
                            </>
                          ) : null;

                        return (
                          <div key={message.id} className="contents">
                            {showDay ? (
                              <div className="mb-3.5 mt-1.5 flex items-center gap-2.5 text-[13px] font-semibold text-slate-500 before:h-px before:flex-1 before:bg-slate-200 after:h-px after:flex-1 after:bg-slate-200">
                                {dayLabel(message.sent_at)}
                              </div>
                            ) : null}
                            <div
                              className={`mb-3.5 flex max-w-[84%] flex-col lg:max-w-[72%] ${
                                isOwn ? 'items-end self-end' : 'items-start self-start'
                              }`}
                            >
                              {isOwn && editingMessageId === message.id ? (
                                <div className="w-[min(420px,80vw)] rounded-[14px] border border-[#93C1F3] bg-white p-2 shadow-[0_0_0_3px_#E3EFFD]">
                                  <textarea
                                    value={editingMessageText}
                                    onChange={(event) => setEditingMessageText(event.target.value)}
                                    aria-label={t('messaging.edit')}
                                    className="min-h-[60px] w-full resize-none border-0 p-1 text-sm leading-normal text-slate-900 outline-none focus:ring-0"
                                    rows={3}
                                    autoFocus
                                  />
                                  <div className="flex justify-end gap-1.5">
                                    <button type="button" onClick={handleCancelEdit} className={PATIENT_MSG.secondary}>
                                      {t('messaging.cancel')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveEdit(message.id)}
                                      disabled={savingEdit || !editingMessageText.trim()}
                                      className={`${PATIENT_MSG.primary} min-h-[36px]`}
                                    >
                                      {savingEdit ? t('messaging.saving') : t('messaging.save')}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div
                                  className={`whitespace-pre-wrap break-words px-3.5 py-2.5 ${
                                    isOwn
                                      ? 'rounded-[16px_16px_4px_16px] bg-[#0891B2] text-white shadow-[0_6px_12px_-8px_rgba(8,145,178,0.7)] rtl:rounded-[16px_16px_16px_4px]'
                                      : 'rounded-[16px_16px_16px_4px] border border-slate-200 bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)] rtl:rounded-[16px_16px_4px_16px]'
                                  }`}
                                >
                                  {renderPatientMessageBody(message.body, isOwn)}
                                  <MessageAttachmentList attachments={attachmentsByMessage[message.id]} isOwn={isOwn} />
                                </div>
                              )}
                              {editingMessageId !== message.id ? (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
                                  {isOwn ? (
                                    <>
                                      <span>{formatTimestamp(message.sent_at)}</span>
                                      <span className="text-slate-300" aria-hidden>
                                        ·
                                      </span>
                                      {message.read_at ? (
                                        <span className="font-semibold text-[#1A5CB8]">✓✓ {t('messaging.read')}</span>
                                      ) : (
                                        <span>✓ {t('messaging.sent')}</span>
                                      )}
                                      {editedLabel}
                                      <button
                                        type="button"
                                        onClick={() => setMessageMenuId(menuOpen ? null : message.id)}
                                        aria-expanded={menuOpen}
                                        aria-label={t('patient.messages.messageOptions', { defaultValue: 'Message options' })}
                                        className={`grid h-8 w-9 place-items-center rounded-lg transition ${
                                          menuOpen ? 'bg-slate-200 text-slate-900' : 'text-slate-500 hover:bg-slate-200 hover:text-slate-900'
                                        }`}
                                      >
                                        <MoreHorizontal className="h-[18px] w-[18px]" />
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <span>{activeConversation.counterpart.name}</span>
                                      <span className="text-slate-300" aria-hidden>
                                        ·
                                      </span>
                                      <span>{formatTimestamp(message.sent_at)}</span>
                                      {editedLabel}
                                    </>
                                  )}
                                </div>
                              ) : null}
                              {isOwn && menuOpen && editingMessageId !== message.id ? (
                                <div
                                  className="mt-1.5 flex gap-1.5"
                                  ref={(node) => {
                                    // On a phone the row can open under the typing box, so bring it into view.
                                    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
                                  }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMessageMenuId(null);
                                      handleEditMessage(message.id, message.body);
                                    }}
                                    className={PATIENT_MSG.secondary}
                                  >
                                    <Pencil className="h-4 w-4" aria-hidden />
                                    {t('messaging.edit')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMessageMenuId(null);
                                      void handleDeleteMessage(message.id);
                                    }}
                                    className={`${PATIENT_MSG.secondary} text-[#B42318]`}
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden />
                                    {t('messaging.delete')}
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </>
                  )}
                  {undoMessageId ? (
                    <div
                      className="mb-3 flex items-center gap-3 self-end rounded-xl border border-slate-200 bg-white py-2 pe-2 ps-3.5 text-sm text-slate-700"
                      role="status"
                    >
                      <span>{t('messaging.messageDeleted')}</span>
                      <button
                        type="button"
                        onClick={() => void handleUndoDelete(undoMessageId)}
                        disabled={working}
                        className="min-h-[32px] rounded-lg px-2 text-sm font-bold text-[#1A5CB8] transition hover:bg-[#F1F7FE] disabled:opacity-60"
                      >
                        {t('messaging.undo')}
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* relative anchors the sr-only "Message draft" label to this form (see the note on the other layout). */}
                <form onSubmit={handleSubmit} className="safe-bottom relative shrink-0 border-t border-slate-100 bg-white px-2.5 pb-2.5 pt-2 lg:px-4 lg:py-3">
                  <label className="sr-only" htmlFor={`${role}-message-draft`}>
                    {t(`${namespace}.composerLabel`)}
                  </label>
                  <AttachedFiles files={attachedFiles} problem={attachProblem} progress={uploadProgress} onRemove={removeAttachedFile} />
                  <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white py-1.5 pe-1.5 ps-3.5 transition focus-within:border-[#93C1F3] focus-within:shadow-[0_0_0_3px_#E3EFFD]">
                    <textarea
                      id={`${role}-message-draft`}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      maxLength={MESSAGE_DRAFT_MAX_LENGTH}
                      rows={1}
                      placeholder={t(`${namespace}.composerPlaceholder`)}
                      className="max-h-[110px] min-h-[22px] flex-1 resize-none border-0 bg-transparent px-0 py-[9px] text-sm leading-normal text-slate-900 outline-none placeholder:text-slate-500 focus:outline-none focus:ring-0"
                    />
                    {/* QA-622: files are checked and stored on the server, then sent with the message. */}
                    {isMessageAttachmentsEnabled() ? <AttachFileButton files={attachedFiles} disabled={working} onChange={pickFiles} /> : null}
                    <button
                      type="submit"
                      disabled={working || (!trimMessageDraft(draft) && attachedFiles.length === 0)}
                      className={PATIENT_MSG.primary}
                    >
                      <Send className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
                      <span>{working ? t(`${namespace}.sending`) : t(`${namespace}.send`)}</span>
                    </button>
                  </div>
                </form>
              </>
            ) : (
              patientEmptyBox(
                <ArrowLeft className="h-[26px] w-[26px] rtl:rotate-180" />,
                t(`${namespace}.selectTitle`),
                t(`${namespace}.selectBody`)
              )
            )}
          </div>
        </div>

        {careTeamOpen
          ? createPortal(
              <div
                className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 sm:items-center sm:p-4"
                onClick={() => setCareTeamOpen(false)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="care-team-picker-title"
                  data-testid="care-team-picker"
                  className="sheet-panel flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-md sm:rounded-3xl"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 pb-3 pe-3 ps-5 pt-4">
                    <div className="min-w-0 pt-1">
                      <h3 id="care-team-picker-title" className="text-[17px] font-bold text-slate-900">
                        {t('patient.messages.careTeam.title')}
                      </h3>
                      <p className="mt-0.5 text-sm text-slate-500">{t('patient.messages.careTeam.subtitle')}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCareTeamOpen(false)}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
                      aria-label={t('shared.close')}
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  <div className="overflow-y-auto">
                    {careTeamError ? (
                      <p role="alert" className="mx-4 mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                        {careTeamError}
                      </p>
                    ) : null}
                    {careTeam.loading ? (
                      <div className="space-y-3 p-4">
                        {Array.from({ length: 3 }).map((_, index) => (
                          <Skeleton key={index} className="h-14 w-full" />
                        ))}
                      </div>
                    ) : careTeam.error ? (
                      <p className="px-5 py-6 text-center text-sm text-red-700">{t('patient.messages.careTeam.loadError')}</p>
                    ) : (careTeam.data ?? []).length === 0 ? (
                      <div className="flex flex-col items-center gap-1.5 px-5 pb-6 pt-7 text-center">
                        <Users className="mb-1 h-[26px] w-[26px] text-[#1E6FD9]" aria-hidden />
                        <p className="text-base font-bold text-slate-900">{t('patient.messages.careTeam.emptyTitle')}</p>
                        <p className="max-w-[300px] text-sm leading-relaxed text-slate-500">{t('patient.messages.careTeam.emptyBody')}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setCareTeamOpen(false);
                            navigate('/patient/appointments/book');
                          }}
                          className={`${appointmentUi.btnPrimary} mt-2.5`}
                        >
                          {t('patient.messages.careTeam.bookAppointment')}
                        </button>
                      </div>
                    ) : (
                      <ul className="grid gap-1 px-3 pb-4 pt-2">
                        {(careTeam.data ?? []).map((member) => {
                          const name = member.name ?? t('messaging.careTeamFallback');
                          const hasConversation = conversations.some((conversation) => conversation.counterpart.id === member.doctorId);
                          return (
                            <li key={member.doctorId}>
                              <button
                                type="button"
                                disabled={careTeamBusyId !== null}
                                onClick={() => void startConversationWith(member.doctorId)}
                                className="grid min-h-[60px] w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 rounded-[14px] px-2.5 py-2 text-start transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
                              >
                                <span
                                  className={`grid h-10 w-10 place-items-center rounded-full text-sm font-bold ${patientAvatarTone(member.doctorId)}`}
                                  aria-hidden
                                >
                                  {initialsOf(name)}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-base font-semibold text-slate-900">{name}</span>
                                  <span className="block truncate text-[13px] text-slate-500">
                                    {[member.specialty ? specialtyLabel(t, i18n.language, member.specialty) : null, hasConversation ? t('patient.messages.careTeam.openExisting') : null]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                </span>
                                {careTeamBusyId === member.doctorId ? (
                                  <span className="text-[13px] font-semibold text-slate-500">{t('patient.messages.careTeam.opening')}</span>
                                ) : (
                                  <ChevronRight className="h-[18px] w-[18px] text-slate-400 rtl:rotate-180" aria-hidden />
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </div>,
              document.body
            )
          : null}

        {showProfileModal && activeConversation
          ? createPortal(
              <div
                className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-0 sm:items-center sm:p-4"
                onClick={() => setShowProfileModal(false)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="messages-profile-title"
                  className="sheet-panel w-full overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-md sm:rounded-3xl"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 pe-3 ps-5 pt-4">
                    <h3 id="messages-profile-title" className="text-[17px] font-bold text-slate-900">
                      {t('patient.messages.profileTitle')}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowProfileModal(false)}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
                      aria-label={t('shared.close')}
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  <div className="flex flex-col items-center gap-1.5 px-5 pb-2 pt-5 text-center">
                    <span
                      className={`grid h-[72px] w-[72px] place-items-center rounded-full text-2xl font-bold ${patientAvatarTone(
                        activeConversation.counterpart.id ?? activeConversation.counterpart.name
                      )}`}
                      aria-hidden
                    >
                      {initialsOf(activeConversation.counterpart.name)}
                    </span>
                    <p className="text-base font-bold text-slate-900">{activeConversation.counterpart.name}</p>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[13px] font-semibold text-slate-700">
                      {t('messaging.roleDoctor')}
                    </span>
                  </div>

                  <div className="mx-5 mt-3 divide-y divide-[#EEF2F6] rounded-[14px] border border-[#EEF2F6] bg-slate-50">
                    {activeConversation.counterpart.email ? (
                      <div className="flex items-center justify-between gap-2.5 px-3.5 py-3 text-sm">
                        <span className="text-slate-500">{t('messaging.email')}</span>
                        <span className="max-w-[220px] truncate font-semibold text-slate-900">{activeConversation.counterpart.email}</span>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-2.5 px-3.5 py-3 text-sm">
                      <span className="text-slate-500">{t('messaging.role')}</span>
                      <span className="font-semibold text-slate-900">{t('messaging.roleHealthcareProvider')}</span>
                    </div>
                  </div>

                  <div className="px-5 pb-5 pt-4">
                    <button type="button" onClick={() => setShowProfileModal(false)} className={`${PATIENT_MSG.primary} min-h-[44px] w-full`}>
                      {t('messaging.messageButton')}
                    </button>
                  </div>
                </div>
              </div>,
              document.body
            )
          : null}
      </>
    );
  };

  if (usesPatientLayout(role)) {
    return renderPatientWorkspace();
  }

  return (
    <>
    {/* Below lg the screen shows either the list or the open conversation, because a conversation opened from the list used to appear below the whole list, off screen. From lg up both sit side by side, as before. */}
    <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className={`overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md${conversationId ? ' hidden lg:block' : ''}`}>
        <div className="border-b border-gray-100 px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-gray-900">{t(`${namespace}.conversations`)}</h2>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${theme.badge}`}>
              {t(`${namespace}.conversationCount`, { count: conversations.length })}
            </span>
          </div>
          {/* Own line under the title, because next to the title and count it ran past the card. Hidden while the empty list shows its own button. */}
          {canStartConversations && (loadingConversations || conversations.length > 0) ? (
            <button
              type="button"
              onClick={openNewConversation}
              data-testid="messages-new-conversation"
              className={`mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 ${theme.button}`}
            >
              <MessageSquarePlus className="h-4 w-4" />
              {newConversationLabel}
            </button>
          ) : null}
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 rtl:left-auto rtl:right-4" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t(`${namespace}.searchPlaceholder`)}
              className="w-full rounded-xl border border-gray-200 py-3 pl-11 pr-4 text-sm text-gray-700 outline-none transition focus:border-gray-300 focus:ring-2 focus:ring-gray-200 rtl:pl-4 rtl:pr-11"
            />
          </div>
        </div>

        <div className="max-h-[680px] overflow-y-auto p-3">
          {loadingConversations ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="rounded-2xl border border-gray-100 p-4">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="mt-3 h-3 w-5/6" />
                  <Skeleton className="mt-2 h-3 w-1/3" />
                </div>
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="px-3 py-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <MessageSquare className="h-7 w-7" />
              </div>
              <p className="mt-4 font-semibold text-gray-900">
                {searchQuery.trim() ? t(`${namespace}.noResultsTitle`) : t(`${namespace}.noneTitle`)}
              </p>
              <p className="mt-2 text-sm text-gray-600">
                {searchQuery.trim() ? t(`${namespace}.noResultsBody`) : t(`${namespace}.noneBody`)}
              </p>
              {canStartConversations && !searchQuery.trim() ? (
                <button
                  type="button"
                  onClick={openNewConversation}
                  data-testid="messages-empty-new-conversation"
                  className={`mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 ${theme.button}`}
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  {newConversationLabel}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredConversations.map((conversation) => {
                const isActive = conversation.id === activeConversationId;

                return (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => navigate(`/${role}/messages/${conversation.id}`)}
                    className={`w-full rounded-2xl border p-4 text-left transition hover:border-gray-300 hover:bg-slate-50 ${
                      isActive ? theme.selected : 'border-gray-100'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white shadow-sm ${avatarGradient(
                          conversation.counterpart.id ?? conversation.counterpart.name
                        )}`}
                      >
                        {avatarInitials(conversation.counterpart.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-gray-900">{conversation.counterpart.name}</p>
                            {/* patients skip the "No doctor email on file" line because it does not help them. */}
                            {conversation.counterpart.email || role !== 'patient' ? (
                              <p className="truncate text-xs text-gray-500">
                                {conversation.counterpart.email ?? t(`${namespace}.noEmail`)}
                              </p>
                            ) : null}
                            {conversation.clinic?.staffView ? (
                              <p className="truncate text-xs text-teal-700">
                                {conversation.clinic.assignedStaffId
                                  ? t('messaging.clinicInbox.assignedToName', {
                                      name:
                                        conversation.clinic.assignedStaffId === user?.id
                                          ? t('messaging.clinicInbox.you')
                                          : conversation.clinic.assignedStaffName ?? t('messaging.clinicInbox.formerStaff'),
                                    })
                                  : t('messaging.clinicInbox.unassigned')}
                              </p>
                            ) : null}
                          </div>
                          {conversation.unreadCount > 0 ? (
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${theme.badge}`}>
                              {t(`${namespace}.unreadCount`, { count: conversation.unreadCount })}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-2 line-clamp-2 text-sm text-gray-600">
                          {conversation.lastMessagePreview ?? t(`${namespace}.emptyPreview`)}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-gray-500">
                          <span className="truncate">{conversation.subject ?? t(`${namespace}.defaultSubject`)}</span>
                          <span className="shrink-0">
                            {conversation.lastMessageAt
                              ? formatRelativeTime(t, conversation.lastMessageAt)
                              : t(`${namespace}.newConversation`)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className={`${conversationId ? 'flex' : 'hidden lg:flex'} min-h-[520px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-md lg:min-h-[680px]`}>
        {conversationError ? (
          <div className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-700">
            {t(`${namespace}.loadError`)}
          </div>
        ) : null}
        {threadError ? (
          <div className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-700">
            {t(`${namespace}.threadError`)}
          </div>
        ) : null}
        {actionError ? (
          <div className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800">
            {actionError}
          </div>
        ) : null}

        {activeConversation ? (
          <>
            <div className="border-b border-gray-100 px-5 py-4">
              <button
                type="button"
                onClick={() => navigate(`/${role}/messages`)}
                className="mb-3 inline-flex items-center gap-1.5 rounded-lg py-1 text-sm font-semibold text-gray-600 transition hover:text-gray-900 lg:hidden"
              >
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
                {t('shared.backToConversations')}
              </button>
              <div className="flex items-start gap-4">
                <div
                  className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-base font-bold text-white shadow-sm ${avatarGradient(
                    activeConversation.counterpart.id ?? activeConversation.counterpart.name
                  )}`}
                >
                  {avatarInitials(activeConversation.counterpart.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-bold text-gray-900">{activeConversation.counterpart.name}</p>
                  {activeConversation.counterpart.email || role !== 'patient' ? (
                    <p className="truncate text-sm text-gray-500">
                      {activeConversation.counterpart.email ?? t(`${namespace}.noEmail`)}
                    </p>
                  ) : null}
                  {activeConversation.clinic?.staffView && user?.id ? (
                    <ClinicThreadAssignment
                      thread={activeConversation.clinic}
                      currentUserId={user.id}
                      staff={clinicStaff.data ?? []}
                      disabled={working}
                      onAssign={(staffUserId) => void assignConversation(activeConversation.id, staffUserId)}
                    />
                  ) : null}
                  <p className="mt-2 text-xs text-gray-500">
                    {activeConversation.lastMessageAt
                      ? t(`${namespace}.lastUpdated`, {
                          time: formatTimestamp(activeConversation.lastMessageAt),
                        })
                      : t(`${namespace}.newConversation`)}
                  </p>
                </div>
                <button
                  type='button'
                  onClick={() => setShowProfileModal(true)}
                  className='rounded-lg p-1 text-gray-300 transition hover:bg-gray-100 hover:text-gray-500'
                  title={t('messaging.viewProfile')}
                  aria-label={t('messaging.viewProfile')}
                >
                  <ChevronRight className='h-5 w-5 rtl:rotate-180' />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-slate-50/70 px-5 py-6">
              {loadingMessages ? (
                <div className="space-y-4">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <div key={index} className={index % 2 === 0 ? 'flex justify-end' : 'flex justify-start'}>
                      <div className="w-full max-w-md rounded-2xl border border-gray-100 bg-white p-4">
                        <Skeleton className="h-4 w-1/3" />
                        <Skeleton className="mt-3 h-3 w-full" />
                        <Skeleton className="mt-2 h-3 w-2/3" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                  <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-white text-slate-500 shadow-sm">
                    <MessageSquare className="h-8 w-8" />
                  </div>
                  <h3 className="mt-5 text-xl font-bold text-gray-900">{t(`${namespace}.threadEmptyTitle`)}</h3>
                  <p className="mt-2 max-w-md text-sm text-gray-600">{t(`${namespace}.threadEmptyBody`)}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {messages.map((message) => {
                    const isOwn = message.sender_id === user?.id;
                    // CLN-06: in a clinic thread a colleague's message is from the clinic side.
                    const isColleague =
                      !isOwn &&
                      Boolean(activeConversation.clinic?.staffView) &&
                      message.sender_id !== activeConversation.counterpart.id;

              // Deleted messages are hidden; the Undo banner is shown below the list (QA-154).
              if (deletedMessageIds.has(message.id)) {
                return null;
              }

              return (
                <div key={message.id} className={`flex ${isOwn || isColleague ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`w-full max-w-xl rounded-2xl border px-4 py-3 shadow-sm ${
                      isOwn ? theme.ownBubble : isColleague ? 'border-teal-100 bg-teal-50 text-gray-900' : 'border-gray-200 bg-white text-gray-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 text-xs">
                      <span className={isOwn ? 'text-white/85' : 'text-gray-500'}>
                        {isOwn
                          ? t(`${namespace}.you`)
                          : isColleague
                            ? clinicStaffNames.get(message.sender_id) ?? t('messaging.clinicInbox.formerStaff')
                            : activeConversation.counterpart.name}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className={isOwn ? 'text-white/80' : 'text-gray-400'}>
                          {formatTimestamp(message.sent_at)}
                        </span>
                        {isOwn ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleEditMessage(message.id, message.body)}
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white/70 transition hover:bg-white/20 hover:text-white"
                            >
                              {t('messaging.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(message.id)}
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-white/70 transition hover:bg-white/20 hover:text-white"
                            >
                              {t('messaging.delete')}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {editingMessageId === message.id ? (
                      <div className="mt-2">
                        <textarea
                          value={editingMessageText}
                          onChange={(e) => setEditingMessageText(e.target.value)}
                          className="w-full rounded-xl border border-white/30 bg-white/10 p-2 text-sm text-white outline-none placeholder:text-white/50 focus:border-white/50"
                          rows={3}
                          autoFocus
                        />
                        <div className="mt-2 flex items-center gap-2">
                          <button
                            type='button'
                            onClick={() => void handleSaveEdit(message.id)}
                            disabled={savingEdit || !editingMessageText.trim()}
                            className='rounded-lg bg-white/20 px-3 py-1 text-xs font-bold text-white transition hover:bg-white/30 disabled:opacity-60'
                          >
                            {savingEdit ? t('messaging.saving') : t('messaging.save')}
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelEdit}
                            className="rounded-lg px-3 py-1 text-xs font-medium text-white/70 transition hover:text-white"
                          >
                            {t('messaging.cancel')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2">
                        {renderMessageBody(message.body, isOwn)}
                        <MessageAttachmentList attachments={attachmentsByMessage[message.id]} isOwn={isOwn} />
                      </div>
                    )}
                    {/* QA-156: both sides can see that a message was changed after it was sent. */}
                    {message.edited_at && editingMessageId !== message.id ? (
                      <p
                        className={`mt-1 text-[10px] italic ${isOwn ? 'text-end text-white/70' : 'text-gray-400'}`}
                        title={new Date(message.edited_at).toLocaleString(
                          locale,
                          dateTimeFormatWithNumerals(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
                        )}
                      >
                        {t('messaging.edited')}
                      </p>
                    ) : null}
                    {isOwn && editingMessageId !== message.id ? (
                      <div className="mt-1 flex items-center justify-end gap-1">
                        {message.read_at ? (
                          <span className="text-[10px] text-white/70">✓✓ {t('messaging.read')}</span>
                        ) : (
                          <span className="text-[10px] text-white/60">✓ {t('messaging.sent')}</span>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
                  })}
                  <div ref={messagesEndRef} />
                </div>
              )}
                  {undoMessageId ? (
                    <div className="mt-4 flex justify-end" role="status">
                      <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                        <span className="text-sm text-amber-700">{t('messaging.messageDeleted')}</span>
                        <button
                          type="button"
                          onClick={() => void handleUndoDelete(undoMessageId)}
                          disabled={working}
                          className="text-sm font-bold text-amber-700 underline transition hover:text-amber-900 disabled:opacity-60"
                        >
                          {t('messaging.undo')}
                        </button>
                      </div>
                    </div>
                  ) : null}
            </div>

            {/* relative anchors the sr-only "Message draft" label to this form; without it the label is positioned against the whole page, sits below a long conversation and makes the document scroll into empty white space. */}
            <form onSubmit={handleSubmit} className="relative border-t border-gray-100 bg-white p-4">
              {doctorQuickActions.length > 0 ? (
                <div className="mb-3 flex flex-wrap gap-2">
                  {doctorQuickActions.map((action) => {
                    const Icon = action.icon;

                    return (
                      <button
                        key={action.id}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => addQuickAction(action.action)}
                        className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:border-emerald-300 hover:bg-emerald-100"
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{action.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <label className="sr-only" htmlFor={`${role}-message-draft`}>
                {t(`${namespace}.composerLabel`)}
              </label>
              <AttachedFiles files={attachedFiles} problem={attachProblem} progress={uploadProgress} onRemove={removeAttachedFile} />
              {role === 'doctor' ? (
                <div className={`relative w-full rounded-2xl border border-gray-200 px-4 py-3 transition ${theme.composerBorder}`}>
                  {!doctorComposerFocused && !doctorComposerBody ? (
                    <div className="pointer-events-none absolute left-4 right-4 top-3 text-sm text-gray-400 rtl:left-4 rtl:right-4">
                      {t(`${namespace}.composerPlaceholder`)}
                    </div>
                  ) : null}
                  <div
                    ref={doctorComposerRef}
                    id={`${role}-message-draft`}
                    contentEditable
                    suppressContentEditableWarning
                    role="textbox"
                    aria-multiline="true"
                    onFocus={() => {
                      setDoctorComposerFocused(true);
                      updateStoredComposerSelection();
                    }}
                    onBlur={() => {
                      setDoctorComposerFocused(false);
                    }}
                    onInput={syncDoctorComposerState}
                    onKeyUp={updateStoredComposerSelection}
                    onMouseUp={updateStoredComposerSelection}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        void submitCurrentComposer();
                        return;
                      }

                      if (event.key === 'Enter' && event.shiftKey) {
                        event.preventDefault();
                        insertLineBreakIntoDoctorComposer();
                      }
                    }}
                    className="min-h-[28px] whitespace-pre-wrap break-words text-sm leading-6 text-gray-700 outline-none"
                  />
                </div>
              ) : (
                <div className={`w-full rounded-2xl border border-gray-200 px-4 py-3 transition ${theme.composerBorder}`}>
                  <textarea
                    id={`${role}-message-draft`}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    maxLength={MESSAGE_DRAFT_MAX_LENGTH}
                    rows={1}
                    placeholder={t(`${namespace}.composerPlaceholder`)}
                    className="min-h-[28px] w-full resize-none border-0 bg-transparent p-0 text-sm leading-6 text-gray-700 outline-none focus:outline-none focus:ring-0"
                  />
                </div>
              )}

              <div className="mt-3 flex items-center justify-between gap-3">
                {/* QA-622: files are checked and stored on the server, then sent with the message. */}
                {isMessageAttachmentsEnabled() ? <AttachFileButton files={attachedFiles} disabled={working} onChange={pickFiles} /> : <span />}
                <button
                  type="submit"
                  disabled={working || (!trimMessageDraft(getCurrentComposerBody()) && attachedFiles.length === 0)}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${theme.composerButton}`}
                >
                  <Send className="h-4 w-4" />
                  <span>{working ? t(`${namespace}.sending`) : t(`${namespace}.send`)}</span>
                </button>
              </div>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className={`flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-r text-white ${theme.button}`}>
              <UserCircle2 className="h-10 w-10" />
            </div>
            <h3 className="mt-6 text-2xl font-bold text-gray-900">{t(`${namespace}.selectTitle`)}</h3>
            <p className="mt-3 max-w-md text-sm text-gray-600">{t(`${namespace}.selectBody`)}</p>
          </div>
        )}
      </div>
    </div>

    {isDoctor && patientPickerOpen
      ? createPortal(
          <div
            className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            onClick={() => setPatientPickerOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="patient-picker-title"
              data-testid="patient-picker"
              className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
                <div>
                  <h3 id="patient-picker-title" className="font-bold text-gray-900">
                    {t('doctor.messages.pickerTitle')}
                  </h3>
                  <p className="mt-1 text-sm text-gray-500">{t('doctor.messages.pickerSubtitle')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPatientPickerOpen(false)}
                  className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
                  aria-label={t('shared.close')}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="border-b border-gray-100 px-4 py-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="search"
                    value={patientPickerQuery}
                    onChange={(event) => setPatientPickerQuery(event.target.value)}
                    placeholder={t('doctor.messages.pickerSearch')}
                    aria-label={t('doctor.messages.pickerSearch')}
                    className="w-full rounded-xl border border-gray-200 py-2 pe-3 ps-9 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20"
                  />
                </div>
              </div>

              <div className="overflow-y-auto p-3">
                {careTeamError ? (
                  <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {careTeamError}
                  </p>
                ) : null}
                {doctorPatients.loading ? (
                  <div className="space-y-3 p-2">
                    {Array.from({ length: 3 }).map((_, index) => (
                      <Skeleton key={index} className="h-14 w-full" />
                    ))}
                  </div>
                ) : doctorPatients.error ? (
                  <p className="px-3 py-6 text-center text-sm text-red-700">{t('doctor.messages.pickerLoadError')}</p>
                ) : (doctorPatients.data ?? []).length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <p className="font-semibold text-gray-900">{t('doctor.messages.pickerEmptyTitle')}</p>
                    <p className="mt-2 text-sm text-gray-600">{t('doctor.messages.pickerEmptyBody')}</p>
                  </div>
                ) : pickerPatients.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-gray-500">{t('doctor.messages.pickerNoMatch')}</p>
                ) : (
                  <ul className="space-y-2">
                    {pickerPatients.map((patient) => {
                      const hasConversation = conversations.some((conversation) => conversation.counterpart.id === patient.id);
                      return (
                        <li key={patient.id}>
                          <button
                            type="button"
                            disabled={careTeamBusyId !== null}
                            onClick={() => void startConversationWith(patient.id)}
                            className="flex w-full items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 text-start transition hover:border-teal-200 hover:bg-teal-50 disabled:cursor-wait disabled:opacity-60"
                          >
                            <span
                              className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white ${avatarGradient(patient.id)}`}
                            >
                              {avatarInitials(patient.name)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold text-gray-900">{patient.name}</span>
                              {hasConversation ? (
                                <span className="block truncate text-xs text-gray-500">{t('doctor.messages.openExisting')}</span>
                              ) : null}
                            </span>
                            {careTeamBusyId === patient.id ? (
                              <span className="text-xs text-gray-500">{t('doctor.messages.opening')}</span>
                            ) : (
                              <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-400 rtl:rotate-180" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null}
    {isClinic && patientPickerOpen ? (
      <ClinicContactPicker
        userId={user?.id}
        busyId={careTeamBusyId}
        error={careTeamError}
        existingCounterpartIds={new Set(conversations.map((conversation) => conversation.counterpart.id))}
        onPick={(contactId) => void startConversationWith(contactId)}
        onClose={() => setPatientPickerOpen(false)}
      />
    ) : null}
    {isPatient && careTeamOpen
      ? createPortal(
          <div
            className="sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            onClick={() => setCareTeamOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="care-team-picker-title"
              data-testid="care-team-picker"
              className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-w-md sm:rounded-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
                <div>
                  <h3 id="care-team-picker-title" className="font-bold text-gray-900">
                    {t('patient.messages.careTeam.title')}
                  </h3>
                  <p className="mt-1 text-sm text-gray-500">{t('patient.messages.careTeam.subtitle')}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCareTeamOpen(false)}
                  className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
                  aria-label={t('shared.close')}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="overflow-y-auto p-3">
                {careTeamError ? (
                  <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {careTeamError}
                  </p>
                ) : null}
                {careTeam.loading ? (
                  <div className="space-y-3 p-2">
                    {Array.from({ length: 3 }).map((_, index) => (
                      <Skeleton key={index} className="h-14 w-full" />
                    ))}
                  </div>
                ) : careTeam.error ? (
                  <p className="px-3 py-6 text-center text-sm text-red-700">{t('patient.messages.careTeam.loadError')}</p>
                ) : (careTeam.data ?? []).length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <p className="font-semibold text-gray-900">{t('patient.messages.careTeam.emptyTitle')}</p>
                    <p className="mt-2 text-sm text-gray-600">{t('patient.messages.careTeam.emptyBody')}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setCareTeamOpen(false);
                        navigate('/patient/appointments/book');
                      }}
                      className={`mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 ${theme.button}`}
                    >
                      <CalendarPlus className="h-4 w-4" />
                      {t('patient.messages.careTeam.bookAppointment')}
                    </button>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {(careTeam.data ?? []).map((member) => {
                      const name = member.name ?? t('messaging.careTeamFallback');
                      const hasConversation = conversations.some((conversation) => conversation.counterpart.id === member.doctorId);
                      return (
                        <li key={member.doctorId}>
                          <button
                            type="button"
                            disabled={careTeamBusyId !== null}
                            onClick={() => void startConversationWith(member.doctorId)}
                            className="flex w-full items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 text-start transition hover:border-teal-200 hover:bg-teal-50 disabled:cursor-wait disabled:opacity-60"
                          >
                            <span
                              className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white ${avatarGradient(member.doctorId)}`}
                            >
                              {avatarInitials(name)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-semibold text-gray-900">{name}</span>
                              <span className="block truncate text-xs text-gray-500">
                                {[member.specialty, hasConversation ? t('patient.messages.careTeam.openExisting') : null]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </span>
                            {careTeamBusyId === member.doctorId ? (
                              <span className="text-xs text-gray-500">{t('patient.messages.careTeam.opening')}</span>
                            ) : (
                              <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-400 rtl:rotate-180" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null}

    {showProfileModal && activeConversation
      ? createPortal(
          <div
            className='fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm sheet-backdrop'
            onClick={() => setShowProfileModal(false)}
          >
            <div
              className='w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl sheet-panel'
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className='flex items-center justify-between border-b border-gray-100 px-5 py-4'>
                <h3 className='font-bold text-gray-900'>{t('messaging.profileTitle')}</h3>
                <button
                  type='button'
                  onClick={() => setShowProfileModal(false)}
                  className='rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600'
                  aria-label={t('shared.close')}
                >
                  <X className='h-5 w-5' />
                </button>
              </div>

              {/* Avatar + name */}
              <div className='flex flex-col items-center px-6 pt-8 pb-4'>
                <div
                  className={`flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br text-xl font-bold text-white shadow-md ${avatarGradient(
                    activeConversation.counterpart.id ?? activeConversation.counterpart.name
                  )}`}
                >
                  {avatarInitials(activeConversation.counterpart.name)}
                </div>
                <p className='mt-4 text-xl font-bold text-gray-900'>{activeConversation.counterpart.name}</p>
                {activeConversation.counterpart.email || role !== 'patient' ? (
                  <p className='mt-1 text-sm text-gray-500'>
                    {activeConversation.counterpart.email ?? t('messaging.noEmail')}
                  </p>
                ) : null}
                <span
                  className={`mt-3 rounded-full px-3 py-1 text-xs font-semibold ${
                    role === 'patient'
                      ? 'bg-teal-100 text-teal-700'
                      : role === 'pharmacy'
                      ? 'bg-emerald-100 text-emerald-700'
                      : role === 'lab'
                      ? 'bg-indigo-100 text-indigo-700'
                      : role === 'clinic'
                      ? 'bg-cyan-100 text-cyan-700'
                      : 'bg-blue-100 text-blue-700'
                  }`}
                >
                  {role === 'patient' || role === 'lab'
                    ? t('messaging.roleDoctor')
                    : role === 'clinic' || role === 'pharmacy'
                      ? t('messaging.roleContact')
                      : t('messaging.rolePatient')}
                </span>
              </div>

              {/* Details */}
              <div className='mx-6 mb-6 divide-y divide-gray-100 rounded-xl border border-gray-100 bg-gray-50'>
                {activeConversation.counterpart.email || role !== 'patient' ? (
                  <div className='flex items-center gap-3 px-4 py-3 text-sm'>
                    <Mail className='h-4 w-4 shrink-0 text-gray-400' aria-hidden='true' />
                    <span className='text-gray-500'>{t('messaging.email')}</span>
                    <span className='ms-auto font-medium text-gray-800 truncate max-w-[180px]'>
                      {activeConversation.counterpart.email ?? t('messaging.notAvailable')}
                    </span>
                  </div>
                ) : null}
                <div className='flex items-center gap-3 px-4 py-3 text-sm'>
                  <UserCircle2 className='h-4 w-4 shrink-0 text-gray-400' aria-hidden='true' />
                  <span className='text-gray-500'>{t('messaging.role')}</span>
                  <span className='ms-auto font-medium text-gray-800'>
                    {role === 'patient' || role === 'lab'
                      ? t('messaging.roleHealthcareProvider')
                      : role === 'clinic' || role === 'pharmacy'
                        ? t('messaging.roleContact')
                        : t('messaging.rolePatient')}
                  </span>
                </div>
              </div>

              {/* Action */}
              <div className='border-t border-gray-100 px-6 py-4'>
                <button
                  type='button'
                  onClick={() => setShowProfileModal(false)}
                  className={`w-full rounded-xl bg-gradient-to-r py-2.5 text-sm font-semibold text-white transition hover:opacity-90 ${theme.button}`}
                >
                  {t('messaging.messageButton')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null}
    </>
  );
};
