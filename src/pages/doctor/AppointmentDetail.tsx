import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ClipboardList,
  Loader2,
  MessageSquare,
  Pill,
  Save,
  Sparkles,
  TestTube2,
  User,
  Video,
  X,
} from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { useConsultationScribeController } from '../../hooks/use-consultation-scribe-controller';
import {
  AiScribePanel,
  BlockedNoteTranscript,
  LiveSessionPanel,
  RecordingControlBar,
} from '../../components/consultation';
import type { AppliedSoap } from '../../components/consultation';
import { LabTestNameDisplay } from '../../components/LabTestNameDisplay';
import { useDoctorAppointmentDetail, useQuery } from '../../hooks';
import { canDoctorSetStatus, getDoctorAppointmentActions } from '../../lib/appointment-actions';
import { createNotePersister } from '../../lib/consultation-note-persister';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import {
  appointmentStatusLabel,
  appointmentTypeLabel,
  dateTimeFormatWithNumerals,
  labOrderStatusLabel,
  prescriptionStatusLabel,
  preVisitStatusLabel,
  resolveLocale,
} from '../../lib/i18n-ui';
import { formatCanonicalValueForReview } from '../../lib/canonical-record-updates';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { formatMedicationDetailLine } from '../../lib/medication-display';

interface ConsultationNoteDraft {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  doctorApproved: boolean;
}

const EMPTY_NOTE: ConsultationNoteDraft = {
  subjective: '',
  objective: '',
  assessment: '',
  plan: '',
  doctorApproved: false,
};

const toReviewValue = (value: unknown): Parameters<typeof formatCanonicalValueForReview>[0] =>
  value && typeof value === 'object'
    ? (value as Parameters<typeof formatCanonicalValueForReview>[0])
    : { value: null };

const PRE_VISIT_STATUS_ICON: Record<string, string> = {
  completed: '✅',
  reviewed: '👁️',
  in_progress: '⏳',
  not_started: '🔘',
};

type ConsultationNotePayload = {
  appointment_id: string;
  doctor_id: string;
  subjective: string | null;
  objective: string | null;
  assessment: string | null;
  plan: string | null;
  doctor_approved: boolean;
  is_deleted: boolean;
};

export const DoctorAppointmentDetail: React.FC = () => {
  const { t, i18n } = useTranslation('common');
  const { appointmentId } = useParams();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { data, loading, error, refetch } = useDoctorAppointmentDetail(user?.id, appointmentId);

  // QA-120: one note per appointment. Fresh persister per appointment; it remembers the
  // note id after the first insert and serialises saves (autosave, manual save, scribe).
  const notePersister = useMemo(
    () =>
      createNotePersister<ConsultationNotePayload>({
        insert: async (payload) => {
          const { data: row, error: insertError } = await supabase
            .from('consultation_notes')
            .insert(payload)
            .select('id')
            .single();
          return { id: row?.id ?? null, error: insertError };
        },
        update: async (id, payload) => {
          const { error: updateError } = await supabase.from('consultation_notes').update(payload).eq('id', id);
          return { error: updateError };
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new persister per appointment is the point
    [appointmentId]
  );
  const loadedNoteId = data?.consultationNote?.id;
  useEffect(() => {
    notePersister.adoptNoteId(loadedNoteId);
  }, [notePersister, loadedNoteId]);

  const scribe = useConsultationScribeController({
    appointmentId,
    doctorId: user?.id,
    patientId: data?.appointment.patient_id ?? null,
    clinicId: data?.appointment.facility_id ?? null,
  });
  const [workspaceTab, setWorkspaceTab] = useState<'workspace' | 'scribe'>('workspace');

  const prescriptionIds = useMemo(
    () => (data?.prescriptions ?? []).map((p) => p.id),
    [data?.prescriptions]
  );

  const { data: prescriptionItemsData } = useQuery(
    async () => {
      if (prescriptionIds.length === 0) return [];
      const { data: items, error: itemsError } = await supabase
        .from('prescription_items')
        .select('id, prescription_id, medication_name, dosage, frequency, duration')
        .in('prescription_id', prescriptionIds);
      if (itemsError) throw itemsError;
      return items ?? [];
    },
    [prescriptionIds.join(',')]
  );

  const prescriptionItemsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof prescriptionItemsData>>();
    for (const item of prescriptionItemsData ?? []) {
      const existing = map.get(item.prescription_id) ?? [];
      map.set(item.prescription_id, [...existing, item]);
    }
    return map;
  }, [prescriptionItemsData]);

  const locale = resolveLocale(i18n.language);
  const uiLang = i18n.language ?? 'en';
  const dtOpts = (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(uiLang, options);
  const [noteDraft, setNoteDraft] = useState<ConsultationNoteDraft>(EMPTY_NOTE);
  const [hasHydratedNote, setHasHydratedNote] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveIdleTimer = useRef<number | null>(null);
  const noteSavedTimer = useRef<number | null>(null);
  const manualNoteRef = useRef<HTMLDivElement | null>(null);
  const [manualNoteScrollPending, setManualNoteScrollPending] = useState(false);
  const [updatingAppointment, setUpdatingAppointment] = useState(false);
  const [reviewingAssessment, setReviewingAssessment] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancellingAppointment, setCancellingAppointment] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Reset SOAP draft when navigating between appointments in the SPA.
  useEffect(() => {
    setHasHydratedNote(false);
    setNoteDraft(EMPTY_NOTE);
    setFeedback(null);
    setAutoSaveStatus('idle');
    setNoteSaved(false);
    setShowCancelModal(false);
    setWorkspaceTab('workspace');
  }, [appointmentId]);

  const applySoapFromScribe = useCallback(
    (soap: AppliedSoap) => {
      setNoteDraft((current) => ({
        ...current,
        subjective: soap.subjective,
        objective: soap.objective,
        assessment: soap.assessment,
        plan: soap.plan,
      }));
      setWorkspaceTab('workspace');
      setFeedback({ type: 'success', message: t('doctor.consultationScribe.scribe.soapApplied') });
    },
    [t]
  );

  const approveAndSaveFromScribe = useCallback(
    async (soap: AppliedSoap) => {
      if (!data || !user?.id) return;
      const payload: ConsultationNotePayload = {
        appointment_id: data.appointment.id,
        doctor_id: user.id,
        subjective: soap.subjective.trim() || null,
        objective: soap.objective.trim() || null,
        assessment: soap.assessment.trim() || null,
        plan: soap.plan.trim() || null,
        doctor_approved: true,
        is_deleted: false,
      };
      const noteError = await notePersister.save(payload);
      if (noteError) {
        setFeedback({ type: 'error', message: noteError.message });
        return;
      }
      setNoteDraft({
        subjective: soap.subjective,
        objective: soap.objective,
        assessment: soap.assessment,
        plan: soap.plan,
        doctorApproved: true,
      });
      await scribe.markApproved();
      setFeedback({ type: 'success', message: t('doctor.consultationScribe.scribe.approvedSaved') });
      refetch();
    },
    [data, user?.id, scribe, t, refetch, notePersister]
  );

  const openManualNote = useCallback(() => {
    setWorkspaceTab('workspace');
    setManualNoteScrollPending(true);
  }, []);

  // A block that just happened in this session takes the doctor to the transcript and the SOAP editor.
  useEffect(() => {
    if (scribe.noteBlocked && scribe.feedback?.type === 'warning') openManualNote();
  }, [scribe.noteBlocked, scribe.feedback, openManualNote]);

  useEffect(() => {
    if (!manualNoteScrollPending || workspaceTab !== 'workspace' || !manualNoteRef.current) return;
    manualNoteRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setManualNoteScrollPending(false);
  }, [manualNoteScrollPending, workspaceTab, scribe.noteBlocked]);

  useEffect(() => {
    if (!data || hasHydratedNote) {
      return;
    }

    setNoteDraft({
      subjective: data.consultationNote?.subjective ?? '',
      objective: data.consultationNote?.objective ?? '',
      assessment: data.consultationNote?.assessment ?? '',
      plan: data.consultationNote?.plan ?? '',
      doctorApproved: data.consultationNote?.doctor_approved ?? false,
    });
    setHasHydratedNote(true);
  }, [data, hasHydratedNote]);

  const autoSaveNote = useCallback(
    async (draft: ConsultationNoteDraft) => {
      if (!data || !user?.id) return;
      setAutoSaveStatus('saving');
      const payload: ConsultationNotePayload = {
        appointment_id: data.appointment.id,
        doctor_id: user.id,
        subjective: draft.subjective.trim() || null,
        objective: draft.objective.trim() || null,
        assessment: draft.assessment.trim() || null,
        plan: draft.plan.trim() || null,
        doctor_approved: draft.doctorApproved,
        is_deleted: false,
      };
      const noteError = await notePersister.save(payload);
      if (!noteError) {
        setAutoSaveStatus('saved');
        if (autoSaveIdleTimer.current) clearTimeout(autoSaveIdleTimer.current);
        autoSaveIdleTimer.current = window.setTimeout(() => setAutoSaveStatus('idle'), 2500);
      } else {
        setAutoSaveStatus('idle');
        setFeedback({ type: 'error', message: noteError.message });
      }
    },
    [data, user?.id, notePersister]
  );

  useEffect(() => {
    if (!hasHydratedNote) return;
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      void autoSaveNote(noteDraft);
    }, 3000);
    return () => {
      if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    };
  }, [noteDraft, hasHydratedNote, autoSaveNote]);

  useEffect(() => {
    return () => {
      if (autoSaveIdleTimer.current) clearTimeout(autoSaveIdleTimer.current);
      if (noteSavedTimer.current) clearTimeout(noteSavedTimer.current);
    };
  }, []);

  const patientName = data?.patientProfile?.full_name?.trim() || t('shared.patient');
  const doctorName = profile?.full_name?.trim() || t('shared.doctor', { defaultValue: 'Doctor' });

  const noteCompletion = useMemo(() => {
    if (!data) {
      return 0;
    }

    return [noteDraft.subjective, noteDraft.objective, noteDraft.assessment, noteDraft.plan].filter((value) =>
      value.trim()
    ).length;
  }, [data, noteDraft]);

  const updateAppointmentStatus = async (status: 'in_progress' | 'completed' | 'no_show') => {
    if (!data || !user?.id) {
      return;
    }
    // QA-121: the buttons are disabled when a change isn't allowed; this is the backstop.
    if (!canDoctorSetStatus(data.appointment, status)) {
      return;
    }

    setFeedback(null);
    setUpdatingAppointment(true);

    const { error: updateError } = await supabase
      .from('appointments')
      .update({ status })
      .eq('id', data.appointment.id)
      .eq('doctor_id', user.id)
      .eq('is_deleted', false);

    setUpdatingAppointment(false);

    if (updateError) {
      setFeedback({ type: 'error', message: updateError.message });
      return;
    }

    setFeedback({ type: 'success', message: t('doctor.appointmentDetail.statusSaved') });
    refetch();
  };

  const handleCancelAppointment = async () => {
    if (!data) return;
    if (!getDoctorAppointmentActions(data.appointment).canCancel) {
      setShowCancelModal(false);
      return;
    }
    setFeedback(null);
    setCancellingAppointment(true);
    const { error: cancelError } = await supabase.rpc('cancel_doctor_appointment_with_reason', {
      p_appointment_id: data.appointment.id,
    });
    setCancellingAppointment(false);
    if (cancelError) {
      setFeedback({ type: 'error', message: cancelError.message });
      return;
    }
    setShowCancelModal(false);
    setFeedback({ type: 'success', message: t('doctor.appointmentDetail.cancelSuccess') });
    refetch();
  };

  const saveConsultationNote = async () => {
    if (!data || !user?.id) return;
    setFeedback(null);
    setSavingNote(true);
    const payload: ConsultationNotePayload = {
      appointment_id: data.appointment.id,
      doctor_id: user.id,
      subjective: noteDraft.subjective.trim() || null,
      objective: noteDraft.objective.trim() || null,
      assessment: noteDraft.assessment.trim() || null,
      plan: noteDraft.plan.trim() || null,
      doctor_approved: noteDraft.doctorApproved,
      is_deleted: false,
    };
    const noteError = await notePersister.save(payload);
    setSavingNote(false);
    if (noteError) {
      setFeedback({ type: 'error', message: noteError.message });
      return;
    }
    setNoteSaved(true);
    if (noteSavedTimer.current) clearTimeout(noteSavedTimer.current);
    noteSavedTimer.current = window.setTimeout(() => setNoteSaved(false), 3000);
    setFeedback({ type: 'success', message: t('doctor.appointmentDetail.noteSaved') });
    refetch();
  };

  const markPreVisitReviewed = async () => {
    if (!data?.preVisitAssessment) {
      return;
    }

    if (data.preVisitAssessment.status !== 'completed') {
      setFeedback({
        type: 'error',
        message: t('doctor.appointmentDetail.preVisitNotCompleted', {
          defaultValue: 'Pre-visit intake must be completed before it can be marked reviewed.',
        }),
      });
      return;
    }

    setFeedback(null);
    setReviewingAssessment(true);

    const { error: reviewError } = await supabase
      .from('appointment_pre_visit_assessments')
      .update({
        status: 'reviewed',
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', data.preVisitAssessment.id)
      .eq('doctor_id', user?.id ?? '');

    setReviewingAssessment(false);

    if (reviewError) {
      setFeedback({ type: 'error', message: reviewError.message });
      return;
    }

    setFeedback({ type: 'success', message: t('doctor.appointmentDetail.preVisitReviewed') });
    refetch();
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-64 rounded-lg" />
        <Skeleton className="h-40 w-full rounded-2xl" />
        <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
          <Skeleton className="h-[520px] w-full rounded-2xl" />
          <Skeleton className="h-[520px] w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <>
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('doctor.appointmentDetail.titleFallback')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('doctor.appointmentDetail.loadError')}</p>
        </div>
        <div className="rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-700" role="alert">
          <p>{error ?? t('doctor.appointmentDetail.notFound')}</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-2 font-semibold text-amber-900 underline"
          >
            {t('shared.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      </>
    );
  }

  const actions = getDoctorAppointmentActions(data.appointment);

  const formatPreVisitAnswer = (answerText: string | null, answerJson: unknown): string => {
    if (Array.isArray(answerJson) && answerJson.length > 0) {
      return (answerJson as string[]).join(', ');
    }
    if (answerText === 'Yes' || answerText === 'No') {
      return answerText;
    }
    if (answerText && /^\d{4}-\d{2}-\d{2}$/.test(answerText)) {
      return new Date(answerText).toLocaleDateString(locale, dtOpts({ year: 'numeric', month: 'long', day: 'numeric' }));
    }
    if (answerText?.trim()) {
      return answerText.trim();
    }
    return 'No answer provided';
  };

  return (
    <>
      <div>
        <button
          type="button"
          onClick={() => navigate('/doctor/appointments')}
          className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-slate-500 transition hover:text-slate-900"
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
          {t('doctor.consultationWorkspace.actionBackAppointments')}
        </button>
        <h1 className="text-2xl font-bold text-slate-900">{t('doctor.appointmentDetail.title')}</h1>
        <p className="mt-1 text-sm text-slate-500">{patientName}</p>
      </div>

      <div className="mt-6 space-y-6">
        <RecordingControlBar controller={scribe} patientName={patientName} />
        <LiveSessionPanel controller={scribe} />

        {scribe.feedback ? (
          <div
            role="alert"
            className={`rounded-2xl border px-4 py-3 text-sm ${
              scribe.feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : scribe.feedback.type === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {scribe.feedback.message}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2 border-b border-slate-200">
          {(['workspace', 'scribe'] as const).map((tabId) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setWorkspaceTab(tabId)}
              className={`relative -mb-px px-4 py-3 text-sm font-semibold transition ${
                workspaceTab === tabId ? 'text-blue-600' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {tabId === 'scribe' ? <Sparkles className="h-4 w-4" /> : null}
                {tabId === 'workspace'
                  ? t('doctor.consultationScribe.tabWorkspace')
                  : t('doctor.consultationScribe.tabScribe')}
                {tabId === 'scribe' && scribe.data?.recording ? (
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                ) : null}
              </span>
              {workspaceTab === tabId ? (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />
              ) : null}
            </button>
          ))}
        </div>

        {workspaceTab === 'workspace' ? (
        <div className="space-y-6">
        {feedback ? (
          <div
            role="alert"
            className={`rounded-2xl border px-4 py-3 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="bg-gradient-to-r from-slate-900 to-emerald-800 p-6 text-white">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold uppercase tracking-[0.24em] text-white/70">
                  {t('doctor.appointmentDetail.visitWorkspace')}
                </p>
                <h2 className="mt-2 text-3xl font-bold">{patientName}</h2>
                <div className="mt-4 flex flex-wrap gap-3 text-sm text-white/90">
                  <span className="rounded-full bg-white/10 px-3 py-1">
                    {appointmentTypeLabel(t, data.appointment.type)}
                  </span>
                  <span className="rounded-full bg-white/10 px-3 py-1">
                    {appointmentStatusLabel(t, data.appointment.status)}
                  </span>
                  <span className="rounded-full bg-white/10 px-3 py-1">
                    {new Date(data.appointment.scheduled_at).toLocaleString(
                      locale,
                      dtOpts({
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })
                    )}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate(`/doctor/messages?patient=${data.appointment.patient_id}`)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
                >
                  <MessageSquare className="h-4 w-4" />
                  <span>{t('doctor.messages.messagePatient')}</span>
                </button>
                {data.appointment.type === 'virtual' ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/doctor/telemedicine/${data.appointment.id}`)}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
                  >
                    <Video className="h-4 w-4" />
                    <span>{t('doctor.appointmentDetail.joinVideoVisit')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/doctor/prescriptions/new?patient=${data.appointment.patient_id}&appointment=${data.appointment.id}`)
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
                >
                  <Pill className="h-4 w-4" />
                  <span>{t('doctor.appointmentDetail.createPrescription')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/doctor/lab-orders/new?patient=${data.appointment.patient_id}&appointment=${data.appointment.id}`)
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
                >
                  <TestTube2 className="h-4 w-4" />
                  <span>{t('doctor.appointmentDetail.createLabOrder')}</span>
                </button>
              </div>
            </div>
          </div>

          <div className={`grid gap-4 p-6 ${actions.canCancel ? 'md:grid-cols-6' : 'md:grid-cols-5'}`}>
            <button
              type="button"
              disabled={updatingAppointment || !actions.canStart}
              onClick={() => updateAppointmentStatus('in_progress')}
              className={`rounded-2xl border px-4 py-4 text-left transition disabled:opacity-60 ${
                data.appointment.status === 'in_progress'
                  ? 'border-teal-400 bg-teal-50 ring-2 ring-teal-400 disabled:cursor-default disabled:opacity-100'
                  : 'border-slate-200 bg-slate-50 hover:border-teal-200 hover:bg-teal-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2">
                {data.appointment.status === 'in_progress' ? (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-teal-500" />
                ) : null}
                <p className={`text-xs font-semibold uppercase tracking-wide ${
                  data.appointment.status === 'in_progress' ? 'text-teal-700' : 'text-slate-500'
                }`}>
                  {t('doctor.appointmentDetail.statusInProgress')}
                </p>
              </div>
              {data.appointment.status === 'in_progress' ? (
                <p className="mt-1 text-[10px] font-medium text-teal-600">● {t('doctor.appointmentDetail.currentlyActive')}</p>
              ) : null}
            </button>
            <button
              type="button"
              disabled={updatingAppointment || !actions.canComplete}
              onClick={() => updateAppointmentStatus('completed')}
              className={`rounded-2xl border px-4 py-4 text-left transition disabled:opacity-60 ${
                data.appointment.status === 'completed'
                  ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-400 disabled:cursor-default disabled:opacity-100'
                  : 'border-slate-200 bg-slate-50 hover:border-emerald-200 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2">
                {data.appointment.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : null}
                <p className={`text-xs font-semibold uppercase tracking-wide ${
                  data.appointment.status === 'completed' ? 'text-emerald-700' : 'text-slate-500'
                }`}>
                  {t('doctor.appointmentDetail.statusCompleted')}
                </p>
              </div>
              {data.appointment.status === 'completed' ? (
                <p className="mt-1 text-[10px] font-medium text-emerald-600">✓ {t('doctor.appointmentDetail.appointmentDone')}</p>
              ) : null}
            </button>
            <button
              type="button"
              disabled={updatingAppointment || !actions.canMarkNoShow}
              onClick={() => updateAppointmentStatus('no_show')}
              className={`rounded-2xl border px-4 py-4 text-left transition disabled:opacity-60 ${
                data.appointment.status === 'no_show'
                  ? 'border-red-400 bg-red-50 ring-2 ring-red-400 disabled:cursor-default disabled:opacity-100'
                  : 'border-slate-200 bg-slate-50 hover:border-red-200 hover:bg-red-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2">
                {data.appointment.status === 'no_show' ? (
                  <span className="h-2 w-2 rounded-full bg-red-500" />
                ) : null}
                <p className={`text-xs font-semibold uppercase tracking-wide ${
                  data.appointment.status === 'no_show' ? 'text-red-700' : 'text-slate-500'
                }`}>
                  {t('doctor.appointmentDetail.statusNoShow')}
                </p>
              </div>
              {data.appointment.status === 'no_show' ? (
                <p className="mt-1 text-[10px] font-medium text-red-600">✗ {t('doctor.appointmentDetail.patientDidNotAttend')}</p>
              ) : null}
            </button>
            {actions.canCancel ? (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                disabled={updatingAppointment}
                className="rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-left transition hover:border-red-400 hover:bg-red-100 disabled:opacity-60"
              >
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-red-600">
                    {t('doctor.appointments.cancel')}
                  </p>
                </div>
                <p className="mt-1 text-[10px] font-medium text-red-500">{t('doctor.appointmentDetail.cancelCardBody')}</p>
              </button>
            ) : null}
            <div className="rounded-2xl bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('doctor.appointmentDetail.noteCoverage')}
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">{noteCompletion}/4</p>
            </div>
            <div className="rounded-2xl bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('doctor.appointmentDetail.linkedActions')}
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {data.prescriptions.length + data.labOrders.length}
              </p>
            </div>
          </div>
        </section>

        <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
          <section className="space-y-6">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <User className="h-5 w-5 text-emerald-700" />
                  <h3 className="text-xl font-bold text-slate-900">{t('doctor.appointmentDetail.patientContext')}</h3>
                </div>
                <a
                  href={`/doctor/patients/${data.appointment.patient_id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100"
                >
                  <User className="h-4 w-4" />
                  {t('doctor.appointmentDetail.viewFullRecord')}{' '}
                  <span aria-hidden="true" className="inline-block rtl:-scale-x-100">↗</span>
                </a>
              </div>
              <div className="grid gap-4 text-sm text-slate-600 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('doctor.appointments.reason')}
                  </p>
                  <p className="mt-1 text-slate-900">
                    {data.appointment.chief_complaint?.trim() || t('doctor.appointments.noReason')}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('doctor.appointments.patientNotes')}
                  </p>
                  <p className="mt-1 text-slate-900">
                    {data.appointment.notes?.trim() || t('doctor.appointments.noNotes')}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('doctor.appointmentDetail.patientEmail')}
                  </p>
                  <p className="mt-1 text-slate-900">{data.patientProfile?.email ?? t('doctor.prescriptions.noEmail')}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('doctor.appointmentDetail.bloodType')}
                  </p>
                  <p className="mt-1 text-slate-900">
                    {data.patientExtensionProfile?.blood_type ?? t('doctor.patients.notProvided')}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ClipboardList className="h-5 w-5 text-cyan-700" />
                  <h3 className="text-xl font-bold text-slate-900">{t('doctor.appointmentDetail.preVisitTitle')}</h3>
                </div>
                {data.preVisitAssessment && data.preVisitAssessment.status !== 'reviewed' ? (
                  <button
                    type="button"
                    onClick={markPreVisitReviewed}
                    disabled={reviewingAssessment}
                    className="inline-flex items-center gap-2 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-2 text-sm font-semibold text-cyan-800 transition hover:bg-cyan-100 disabled:opacity-60"
                  >
                    {reviewingAssessment ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    <span>{t('doctor.appointmentDetail.markReviewed')}</span>
                  </button>
                ) : null}
              </div>

              {data.preVisitAssessment ? (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-slate-50 p-4">
                    <p className="text-sm font-semibold text-slate-900">
                      {t('doctor.appointmentDetail.preVisitStatus')}:{' '}
                      <span className={`font-semibold ${
                        data.preVisitAssessment.status === 'completed' ? 'text-emerald-700'
                        : data.preVisitAssessment.status === 'reviewed' ? 'text-blue-700'
                        : data.preVisitAssessment.status === 'in_progress' ? 'text-amber-700'
                        : 'text-slate-500'
                      }`}>
                        {`${PRE_VISIT_STATUS_ICON[data.preVisitAssessment.status] ?? ''} ${preVisitStatusLabel(t, data.preVisitAssessment.status)}`.trim()}
                      </span>
                    </p>
                    {data.preVisitSummary ? (
                      <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">
                        {data.preVisitSummary.summary_text}
                      </p>
                    ) : (
                      <p className="mt-3 text-sm text-slate-600">{t('doctor.appointments.preVisitPending')}</p>
                    )}
                  </div>

                  {data.preVisitAnswers.length > 0 ? (
                    <div className="rounded-2xl bg-slate-50 p-4">
                      <p className="text-sm font-semibold text-slate-900">{t('doctor.appointmentDetail.preVisitAnswers')}</p>
                      <div className="mt-3 space-y-3">
                        {data.preVisitAnswers.map((answer) => {
                          const badge = answer.question_type === 'boolean' ? (
                            <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-700">{t('doctor.appointmentDetail.questionTypeBoolean')}</span>
                          ) : answer.question_type === 'multi_select' ? (
                            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">{t('doctor.appointmentDetail.questionTypeMulti')}</span>
                          ) : answer.question_type === 'single_select' ? (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{t('doctor.appointmentDetail.questionTypeSingle')}</span>
                          ) : answer.question_type === 'date' ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{t('doctor.appointmentDetail.questionTypeDate')}</span>
                          ) : null;
                          return (
                            <div key={answer.id} className="rounded-xl bg-white px-3 py-3">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-semibold text-slate-900">{answer.question_label}</p>
                                {badge}
                              </div>
                              <p className="mt-1 text-sm text-slate-600">
                                {formatPreVisitAnswer(answer.answer_text, answer.answer_json)}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {data.preVisitCanonicalUpdates.length > 0 ? (
                    <div className="rounded-2xl bg-slate-50 p-4">
                      <p className="text-sm font-semibold text-slate-900">{t('doctor.appointmentDetail.preVisitUpdates')}</p>
                      <div className="mt-3 space-y-3">
                        {data.preVisitCanonicalUpdates.map((update) => (
                          <div key={update.id} className="rounded-xl bg-white px-3 py-3">
                            <p className="text-sm font-semibold text-slate-900">{update.display_label}</p>
                            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                              {t('doctor.patientDetail.updatedValue')}
                            </p>
                            <p className="mt-1 text-sm text-slate-600">
                              {formatCanonicalValueForReview(toReviewValue(update.proposed_value))}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {data.reportedMedications.length > 0 ? (
                    <div className="rounded-2xl bg-slate-50 p-4">
                      <p className="text-sm font-semibold text-slate-900">{t('doctor.patientDetail.reportedMedicationTitle')}</p>
                      <div className="mt-3 space-y-3">
                        {data.reportedMedications.map((item) => (
                          <div key={item.id} className="rounded-xl bg-white px-3 py-3">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-semibold text-slate-900">{item.medication_name}</p>
                                <p className="mt-1 text-sm text-slate-600">
                                  {formatMedicationDetailLine(t, i18n.language, {
                                    dosage: item.dosage,
                                    frequency: item.frequency,
                                    duration: item.duration,
                                    detail: '',
                                    emptyFallback: t('doctor.patientDetail.noMedicationSummary'),
                                  }) ||
                                    t('doctor.patientDetail.noMedicationSummary')}
                                </p>
                              </div>
                              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                                item.review_status === 'reviewed'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-700'
                              }`}>
                                {item.review_status === 'reviewed'
                                  ? `✅ ${t('shared.labOrderItemStatus.reviewed')}`
                                  : `⏳ ${t('doctor.appointmentDetail.pendingReview')}`}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-sm text-slate-600">{t('doctor.appointmentDetail.noPreVisit')}</p>
              )}
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <h3 className="text-xl font-bold text-slate-900">{t('doctor.appointmentDetail.relatedOrders')}</h3>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-sm font-semibold text-slate-900">{t('doctor.patientDetail.prescriptions')}</p>
                  <div className="mt-3 space-y-2 text-sm text-slate-600">
                    {data.prescriptions.length > 0 ? (
                      data.prescriptions.map((prescription) => {
                        const items = prescriptionItemsById.get(prescription.id) ?? [];
                        return (
                          <div key={prescription.id} className="space-y-2 rounded-xl bg-white px-3 py-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-semibold text-slate-900">
                                {prescriptionStatusLabel(t, prescription.status)}
                              </p>
                              <p className="text-xs text-slate-500">
                                {new Date(prescription.prescribed_at).toLocaleDateString(
                                  locale,
                                  dtOpts({ year: 'numeric', month: 'short', day: 'numeric' })
                                )}
                              </p>
                            </div>
                            {items.length > 0 ? (
                              <div className="space-y-1.5 border-t border-slate-100 pt-2">
                                {items.map((item) => (
                                  <div key={item.id} className="flex items-start gap-2">
                                    <span className="text-sm">💊</span>
                                    <div>
                                      <p className="text-sm font-semibold text-slate-800">{item.medication_name}</p>
                                      {(item.dosage || item.frequency || item.duration) ? (
                                        <p className="text-xs text-slate-500">
                                          {[
                                            item.dosage,
                                            item.frequency,
                                            item.duration,
                                          ].filter(Boolean).join(' · ')}
                                        </p>
                                      ) : null}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="border-t border-slate-100 pt-2 text-xs text-slate-400">{t('doctor.appointmentDetail.noMedicationDetails')}</p>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <p>{t('doctor.patientDetail.noneRecorded')}</p>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl bg-slate-50 p-4">
                  <p className="text-sm font-semibold text-slate-900">{t('doctor.patientDetail.labOrders')}</p>
                  <div className="mt-3 space-y-2 text-sm text-slate-600">
                    {data.labOrders.length > 0 ? (
                      data.labOrders.map((labOrder) => (
                        <div key={labOrder.id} className="rounded-xl bg-white px-3 py-3">
                          <p className="font-semibold text-slate-900">{labOrderStatusLabel(t, labOrder.status)}</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {labOrder.items.map((item) => (
                              <span
                                key={item.id}
                                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-700"
                              >
                                <LabTestNameDisplay
                                  canonicalName={item.test_name}
                                  localizedName={item.test_name_ar}
                                  language={uiLang}
                                  variant="compact"
                                  primaryClassName="text-xs font-medium text-slate-700"
                                />
                                {item.lab_test_catalog_suggestion_id ? (
                                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                    {t('doctor.createLabOrder.pendingBadge')}
                                  </span>
                                ) : null}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p>{t('doctor.patientDetail.noneRecorded')}</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {scribe.noteBlocked ? (
            <div ref={manualNoteRef} className="scroll-mt-6">
              <BlockedNoteTranscript transcript={scribe.data?.transcript ?? null} />
            </div>
          ) : null}

          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold text-slate-900">{t('doctor.appointmentDetail.soapTitle')}</h3>
                <p className="text-sm text-slate-600">
                  {autoSaveStatus === 'saving' ? (
                    <span className="text-amber-600">⏳ {t('doctor.appointmentDetail.autoSaving')}</span>
                  ) : autoSaveStatus === 'saved' ? (
                    <span className="text-emerald-600">✓ {t('doctor.appointmentDetail.autoSaved')}</span>
                  ) : (
                    t('doctor.appointmentDetail.soapSub')
                  )}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {noteSaved ? (
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-emerald-600">
                    <CheckCircle2 className="h-4 w-4" />
                    {t('doctor.appointmentDetail.savedShort')}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={saveConsultationNote}
                  disabled={savingNote}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-60 ${
                    noteSaved ? 'bg-emerald-700' : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {savingNote ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  <span>{savingNote ? t('doctor.appointmentDetail.saving') : t('doctor.appointmentDetail.saveNote')}</span>
                </button>
              </div>
            </div>

            <div className="space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-slate-900">
                  {t('doctor.appointmentDetail.subjective')}
                </span>
                <textarea
                  rows={5}
                  maxLength={FORM_FIELD_LIMITS.clinicalNotes}
                  value={noteDraft.subjective}
                  onChange={(event) => setNoteDraft((current) => ({ ...current, subjective: event.target.value }))}
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-slate-900">
                  {t('doctor.appointmentDetail.objective')}
                </span>
                <textarea
                  rows={5}
                  maxLength={FORM_FIELD_LIMITS.clinicalNotes}
                  value={noteDraft.objective}
                  onChange={(event) => setNoteDraft((current) => ({ ...current, objective: event.target.value }))}
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-slate-900">
                  {t('doctor.appointmentDetail.assessment')}
                </span>
                <textarea
                  rows={5}
                  maxLength={FORM_FIELD_LIMITS.clinicalNotes}
                  value={noteDraft.assessment}
                  onChange={(event) => setNoteDraft((current) => ({ ...current, assessment: event.target.value }))}
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
              </label>

              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-slate-900">
                  {t('doctor.appointmentDetail.plan')}
                </span>
                <textarea
                  rows={5}
                  maxLength={FORM_FIELD_LIMITS.clinicalNotes}
                  value={noteDraft.plan}
                  onChange={(event) => setNoteDraft((current) => ({ ...current, plan: event.target.value }))}
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
              </label>

              <label className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={noteDraft.doctorApproved}
                  onChange={(event) =>
                    setNoteDraft((current) => ({ ...current, doctorApproved: event.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{t('doctor.appointmentDetail.approveNote')}</span>
              </label>
            </div>
          </section>
        </div>
        </div>
        ) : (
          <AiScribePanel
            controller={scribe}
            patientId={data.appointment.patient_id}
            appointmentId={data.appointment.id}
            doctorName={doctorName}
            approvalDateLabel={(iso) =>
              new Date(iso).toLocaleDateString(locale, dtOpts({ year: 'numeric', month: 'long', day: 'numeric' }))
            }
            onApplySoap={applySoapFromScribe}
            onApproveAndSave={approveAndSaveFromScribe}
            onWriteNoteManually={openManualNote}
          />
        )}
      </div>

      {showCancelModal ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowCancelModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-lg font-bold text-slate-900">{t('doctor.appointments.cancel')}</h2>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 px-6 py-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="font-semibold text-slate-900">{patientName}</p>
                <p className="mt-1 text-sm text-slate-600">
                  {new Date(data.appointment.scheduled_at).toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}
                  {' · '}
                  {new Date(data.appointment.scheduled_at).toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }))}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
                ⚠️ {t('doctor.appointmentDetail.cancelWarning')}
              </div>
            </div>
            <div className="flex gap-3 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {t('doctor.appointmentDetail.keepAppointment')}
              </button>
              <button
                type="button"
                disabled={cancellingAppointment}
                onClick={handleCancelAppointment}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                {cancellingAppointment ? t('doctor.appointments.cancelling') : t('doctor.appointments.cancel')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </>
  );
};
