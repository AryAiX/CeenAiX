import { useEffect, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { formatMedicationDetailLine } from '../../lib/medication-display';
import type { CSSProperties, ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowLeft, Calendar, Check, ClipboardList, MapPin, Video } from 'lucide-react';
import { AddToCalendarSheet, DirectionsSheet } from '../../components/patient-ui/AppointmentSheets';
import { DateTile } from '../../components/patient-ui/DateTile';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { appointmentUi as ui, type StatusTone } from '../../components/patient-ui/ui';
import { InitialsAvatar, StatusPill } from '../../components/patient-ui/ui-parts';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { Skeleton } from '../../components/Skeleton';
import { usePatientAppointmentDetail } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import {
  patientAppointmentStatusLabel,
  patientVisitStatusLabel,
  dateTimeFormatWithNumerals,
  formatLocaleDigits,
  labOrderStatusLabel,
  patientPreVisitStatusLabel,
  prescriptionStatusLabel,
  resolveLocale,
} from '../../lib/i18n-ui';
import { supabase } from '../../lib/supabase';
import type { AppointmentStatus } from '../../types';
import { patientVisitReasonLabel } from '../../lib/patient-visit-reason';
import { patientVisitBucket } from '../../lib/patient-visit-state';
import { useAppLook } from '../../lib/app-look';

const ACTIVE_STATUSES = new Set<AppointmentStatus>(['scheduled', 'confirmed', 'in_progress']);
const CANCELLABLE_STATUSES = new Set<AppointmentStatus>(['scheduled', 'confirmed']);

const textList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object' && 'label' in item) {
        return String((item as { label?: unknown }).label ?? '');
      }
      return '';
    })
    .filter(Boolean);
};


const BURST_COLOURS = ['#0D9488', '#F79009', '#6E3FD8', '#1E6FD9', '#D92D51', '#059669'];
// Plays once when the page opens: the tick pops in, the dots travel out from the centre to the ring,
// and one soft ripple fades. Switched off for people who turn off motion.
function BookedBurst() {
  return (
    <div className="relative h-[112px] w-[112px]" aria-hidden="true">
      <svg viewBox="0 0 112 112" className="absolute inset-0 h-full w-full overflow-visible">
        <circle cx="56" cy="56" r="44" fill="#E6FBF7" className="origin-center [transform-box:fill-box] motion-safe:animate-booked-halo" />
        <circle
          cx="56"
          cy="56"
          r="40"
          fill="none"
          stroke="#2DD4BF"
          strokeWidth="2"
          className="origin-center opacity-0 [transform-box:fill-box] motion-safe:animate-booked-wave"
        />
        {Array.from({ length: 12 }, (_, index) => {
          const angle = ((index * 30 - 90) * Math.PI) / 180;
          const x = 56 + 50 * Math.cos(angle);
          const y = 56 + 50 * Math.sin(angle);
          return (
            <circle
              key={index}
              cx={x.toFixed(1)}
              cy={y.toFixed(1)}
              r={index % 2 ? 2.6 : 3.6}
              fill={BURST_COLOURS[index % BURST_COLOURS.length]}
              className="origin-center [transform-box:fill-box] motion-safe:animate-booked-dot"
              style={
                {
                  '--dx': `${(56 - x).toFixed(1)}px`,
                  '--dy': `${(56 - y).toFixed(1)}px`,
                  animationDelay: `${(0.28 + index * 0.04).toFixed(2)}s`,
                } as CSSProperties
              }
            />
          );
        })}
      </svg>
      <div className="absolute inset-[22px] grid place-items-center rounded-full bg-gradient-to-b from-[#14B8A6] to-[#0F766E] text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.3),0_14px_26px_-10px_rgba(13,148,136,0.7)] motion-safe:animate-booked-pop">
        <Check className="h-9 w-9" strokeWidth={3} />
      </div>
    </div>
  );
}

export const PatientAppointmentDetail = () => {
  const { appointmentId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const justBooked = searchParams.get('booked') === '1';
  const justRescheduled = searchParams.get('rescheduled') === '1';
  const { t, i18n } = useTranslation('common');
  // Phone app only (Parnia's review #17); the website keeps design-principles' behaviour.
  const appMode = useAppLook().app;
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientAppointmentDetail(user?.id, appointmentId);
  useEffect(() => {
    if (error) console.error('[PatientAppointmentDetail] load failed:', error);
  }, [error]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'cancel' | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [directionsOpen, setDirectionsOpen] = useState(false);

  const locale = resolveLocale(i18n.language);
  const dtOpts = (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(i18n.language, options);

  const appointment = data?.appointment ?? null;
  const doctor = data?.doctorProfile ?? null;
  const scheduledAt = appointment ? new Date(appointment.scheduled_at) : null;
  const isUpcoming = useMemo(() => {
    if (!appointment) return false;
    return ACTIVE_STATUSES.has(appointment.status) && new Date(appointment.scheduled_at).getTime() >= Date.now();
  }, [appointment]);
  const isCancellable = appointment
    ? CANCELLABLE_STATUSES.has(appointment.status) && new Date(appointment.scheduled_at).getTime() > Date.now()
    : false;
  const canJoinTelemedicine = appointment
    ? appointment.type === 'virtual' &&
      new Date(appointment.scheduled_at).getTime() - Date.now() <= 10 * 60 * 1000 &&
      Date.now() < new Date(appointment.scheduled_at).getTime() + appointment.duration_minutes * 60_000
    : false;

  const summaryPoints = textList(data?.preVisitSummary?.key_points);
  const riskFlags = textList(data?.preVisitSummary?.risk_flags);

  const messageDoctor = () => {
    if (!appointment) return;
    const date = new Date(appointment.scheduled_at);
    const dateStr = date.toLocaleDateString(locale, dtOpts({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }));
    const timeStr = date.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }));
    const draft = `${isUpcoming ? 'Regarding' : 'Following up on'} my appointment on ${dateStr} at ${timeStr}: `;
    navigate(`/patient/messages?doctor=${appointment.doctor_id}&draft=${encodeURIComponent(draft)}`);
  };

  const cancelAppointment = async () => {
    if (!appointment) return;

    setActionError(null);
    setActionSuccess(null);
    setBusyAction('cancel');
    const { error: cancelError } = await supabase.rpc('cancel_patient_appointment', {
      p_appointment_id: appointment.id,
    });
    setBusyAction(null);
    setCancelConfirmOpen(false);

    if (cancelError) {
      // QA-544: a plain message for the patient; the raw error goes to the console only.
      console.error('[PatientAppointmentDetail] cancel failed:', cancelError);
      setActionError(
        t('patientUi.appointments.cancelError', { defaultValue: 'We could not cancel this appointment. Please try again.' })
      );
      return;
    }

    setActionSuccess(t('patient.appointments.cancelSuccess', { defaultValue: 'Appointment cancelled.' }));
    await refetch();
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-80 rounded-2xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-100 bg-red-50 p-6 text-red-700">
        <AlertCircle className="mb-3 h-6 w-6" />
        <p className="font-semibold">
          {t('patientUi.appointments.visitLoadError', { defaultValue: 'This appointment could not be loaded. Please try again.' })}
        </p>
        <button type="button" onClick={() => void refetch()} className="mt-4 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-red-700">
          {t('patientUi.tryAgain', { defaultValue: 'Try again' })}
        </button>
      </div>
    );
  }

  if (!appointment || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
        <Calendar className="mx-auto mb-4 h-12 w-12 text-slate-300" />
        <h1 className={ui.itemTitle}>{t('patient.appointmentDetail.notFoundTitle', { defaultValue: 'Appointment not found' })}</h1>
        <p className="mt-2 text-sm text-slate-500">{t('patient.appointmentDetail.notFoundBody', { defaultValue: 'This appointment may have been removed or you may not have access to it.' })}</p>
        <button type="button" onClick={() => navigate('/patient/appointments')} className="mt-6 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white">
          {t('patient.appointments.title', { defaultValue: 'Appointments' })}
        </button>
      </div>
    );
  }

  const isTeleconsult = appointment.type === 'virtual';
  const doctorName = doctor?.fullName ?? t('shared.doctor', { defaultValue: 'Doctor' });
  const facilityLabel =
    [doctor?.city, doctor?.address].filter(Boolean).join(', ') || t('shared.clinicPending', { defaultValue: 'Clinic pending' });
  const isClosed = ['cancelled', 'no_show'].includes(appointment.status);
  // Phone app (Parnia's review #17): a past visit nobody checked in reads "Missed" (grey), never "Scheduled".
  const visitBucket = patientVisitBucket(appointment);
  const statusTone: StatusTone = (appMode ? visitBucket === 'cancelled' : isClosed)
    ? 'red'
    : appMode && visitBucket === 'missed'
      ? 'grey'
    : (appMode ? visitBucket === 'completed' : appointment.status === 'completed') || (appointment.status === 'confirmed' && isUpcoming)
      ? 'green'
      : isUpcoming
        ? 'teal'
        : 'grey';
  const dayGap = scheduledAt
    ? Math.round(
        (new Date(scheduledAt.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000
      )
    : -1;
  const relative =
    !isUpcoming || dayGap < 0
      ? null
      : dayGap === 0
        ? t('patientUi.when.today', { defaultValue: 'Today' })
        : dayGap === 1
          ? t('patientUi.when.tomorrow', { defaultValue: 'Tomorrow' })
          : t('patientUi.when.inDays', { value: formatLocaleDigits(dayGap, i18n.language), defaultValue: 'In {{value}} days' });

  const celebrate = justBooked || justRescheduled;
  const reasonParts = (appointment.chief_complaint ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const showCalendar = isUpcoming;
  const showDirections = isUpcoming && !isTeleconsult && Boolean(doctor?.address || doctor?.city);
  const actionTiles: Array<{ key: string; icon: ToneIconName; hue: ToneHue; label: string; onClick: () => void }> = [
    ...(showCalendar
      ? [{ key: 'calendar', icon: 'calendar' as const, hue: 'teal' as const, label: t('patient.appointments.addToCalendar', { defaultValue: 'Add to calendar' }), onClick: () => setCalendarOpen(true) }]
      : []),
    ...(showDirections
      ? [{ key: 'directions', icon: 'pin' as const, hue: 'teal' as const, label: t('patient.appointments.getDirections', { defaultValue: 'Get directions' }), onClick: () => setDirectionsOpen(true) }]
      : []),
    !isClosed
      ? {
          key: 'message',
          icon: 'chat' as const,
          hue: 'sky' as const,
          label: isUpcoming
            ? t('patient.messages.messageDoctor', { defaultValue: 'Message doctor' })
            : t('patient.messages.followUpDoctor', { defaultValue: 'Follow up with doctor' }),
          onClick: messageDoctor,
        }
      : {
          key: 'again',
          icon: 'calendar' as const,
          hue: 'teal' as const,
          label: t('patientUi.appointments.bookAgain', { defaultValue: 'Book again' }),
          onClick: () => navigate(`/patient/appointments/book?doctor=${appointment.doctor_id}`),
        },
  ];
  const tileCols = actionTiles.length === 3 ? 'grid-cols-3' : actionTiles.length === 2 ? 'grid-cols-2' : 'grid-cols-1';

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 pb-6 animate-fadeIn lg:max-w-6xl">
      <button
        type="button"
        onClick={() => navigate('/patient/appointments')}
        className="cx-app-hide inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-slate-600 transition hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
        {t('patient.appointmentDetail.backToAppointments', { defaultValue: 'Back to appointments' })}
      </button>

      {actionError ? (
        <div role="alert" className="rounded-[14px] border border-red-100 bg-[#FEF3F2] px-3.5 py-3 text-sm text-[#B42318]">
          {actionError}
        </div>
      ) : null}
      {actionSuccess ? (
        <div className="rounded-[14px] border border-emerald-100 bg-[#ECFDF5] px-3.5 py-3 text-sm text-[#047857]">
          {actionSuccess}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <section className={`${ui.card} overflow-hidden !p-0`}>
          {celebrate ? (
            <div className="grid justify-items-center gap-1 border-b border-slate-100 px-5 pb-5 pt-6 text-center">
              <BookedBurst />
              <h2 className="mt-1 text-[22px] font-bold tracking-tight text-slate-900">
                {justRescheduled
                  ? t('patientUi.appointments.rescheduledTitle', { defaultValue: 'Your new time is booked' })
                  : t('patientUi.appointments.bookedTitle', { defaultValue: "You're booked" })}
              </h2>
              {!isTeleconsult ? (
                <p className="max-w-sm text-sm text-slate-500">
                  {t('patientUi.appointments.bringDocs', {
                    defaultValue: 'Please bring your Emirates ID and insurance card to the visit.',
                  })}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="divide-y divide-slate-100 px-4">
            <DetailRow lead={scheduledAt ? <DateTile date={scheduledAt} language={i18n.language} muted={isClosed} /> : null}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[22px] font-bold leading-tight tracking-tight text-slate-900">
                  {scheduledAt?.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' })) ?? ''}
                </p>
                <StatusPill tone={statusTone}>{appMode ? patientVisitStatusLabel(t, visitBucket, appointment.status) : patientAppointmentStatusLabel(t, appointment.status)}</StatusPill>
              </div>
              <p className="text-sm text-slate-600">
                {scheduledAt?.toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })) ?? ''}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] text-slate-500">
                {isTeleconsult ? <Video className="h-3.5 w-3.5 shrink-0" /> : <MapPin className="h-3.5 w-3.5 shrink-0" />}
                <span>
                  {isTeleconsult
                    ? t('patient.appointments.filterTeleconsult', { defaultValue: 'Teleconsultation' })
                    : t('patient.appointments.filterInPerson', { defaultValue: 'In person' })}
                </span>
                <span aria-hidden="true">·</span>
                <span>{t('shared.minutesUnit', { count: appointment.duration_minutes })}</span>
                {relative ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-teal-700">{relative}</span>
                  </>
                ) : null}
              </p>
            </DetailRow>

            <DetailRow lead={<InitialsAvatar name={doctorName} seed={appointment.doctor_id} size={60} muted={!isUpcoming} />}>
              <h1 className={`truncate ${ui.itemTitle}`}>{doctorName}</h1>
              <p className="truncate text-sm text-slate-600">{doctor?.specialty ? specialtyLabel(t, i18n.language, doctor.specialty) : t('shared.careVisit', { defaultValue: 'Care visit' })}</p>
            </DetailRow>

            {!isTeleconsult ? (
              <DetailRow lead={<ToneIcon name="pin" hue="teal" size={40} />}>
                <p className={ui.itemTitle}>{facilityLabel}</p>
              </DetailRow>
            ) : null}

            <DetailRow lead={<ToneIcon name="note" hue="slate" size={40} />}>
              <p className="text-[13px] font-medium text-slate-500">{t('patient.appointments.reason', { defaultValue: 'Reason for visit' })}</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {reasonParts.length > 0 ? (
                  reasonParts.map((part) => (
                    <span key={part} className="rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-semibold text-slate-800">
                      <bdi>{patientVisitReasonLabel(t, i18n.language, part)}</bdi>
                    </span>
                  ))
                ) : (
                  <span className="text-sm text-slate-500">{t('shared.notProvided', { defaultValue: 'Not provided' })}</span>
                )}
              </div>
            </DetailRow>

            {appointment.notes ? (
              <DetailRow lead={<ToneIcon name="clipboard" hue="slate" size={40} />}>
                <p className="text-[13px] font-medium text-slate-500">
                  {t('patient.appointments.preparationNotes', { defaultValue: 'Preparation notes' })}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-700">
                  <bdi>{appointment.notes}</bdi>
                </p>
              </DetailRow>
            ) : null}
          </div>

          <div className={`grid ${tileCols} gap-2 border-t border-slate-100 px-4 pt-3`}>
            {actionTiles.map((tile) => (
              <button
                key={tile.key}
                type="button"
                onClick={tile.onClick}
                className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-[14px] border border-slate-200 bg-white px-1 py-3 text-center text-sm font-semibold leading-tight text-slate-900 outline-none transition hover:border-teal-200 hover:bg-[#FBFEFE] focus-visible:ring-[3px] focus-visible:ring-teal-200"
              >
                <ToneIcon name={tile.icon} hue={tile.hue} size={40} />
                <span>{tile.label}</span>
              </button>
            ))}
          </div>

          <div className="space-y-2.5 px-4 pb-4 pt-3">
            {isTeleconsult ? (
              <button
                type="button"
                onClick={() => navigate(`/patient/telemedicine/${appointment.id}`)}
                disabled={!canJoinTelemedicine}
                className={`${ui.btnPrimary} w-full`}
              >
                <Video className="h-5 w-5" />
                {canJoinTelemedicine
                  ? t('patient.appointments.joinCall', { defaultValue: 'Join call' })
                  : t('patient.appointments.joinCallDisabled', { defaultValue: 'Join opens near appointment time' })}
              </button>
            ) : null}
            {isUpcoming ? (
              <button
                type="button"
                onClick={() => navigate(`/patient/appointments/book?reschedule=${appointment.id}`)}
                className={`${ui.btnSecondary} w-full`}
              >
                <Calendar className="h-5 w-5" />
                {t('patient.appointments.reschedule', { defaultValue: 'Reschedule' })}
              </button>
            ) : null}
          </div>
        </section>

        <div className="space-y-3">
          <h2 className={`${ui.sectionTitle} lg:pt-0`}>{t('patientUi.appointments.beforeVisit', { defaultValue: 'Before your visit' })}</h2>
          <section className={`${ui.card} !py-1`}>
            <ListRow
              icon="clipboard"
              hue="teal"
              title={t('patient.appointmentDetail.preVisit', { defaultValue: 'Pre-visit form' })}
              empty={data.preVisitAssessment ? null : t('patient.appointmentDetail.noPreVisit', { defaultValue: 'No pre-visit form is attached to this appointment.' })}
            >
              {data.preVisitAssessment ? (
                <div className="space-y-3 text-sm text-slate-600">
                  <p>
                    <span className="font-semibold text-slate-900">{t('patient.appointments.preVisitPrefix', { defaultValue: 'Status:' })}</span>{' '}
                    {patientPreVisitStatusLabel(t, data.preVisitAssessment.status)}
                  </p>
                  {data.preVisitSummary?.summary_text ? <p>{data.preVisitSummary.summary_text}</p> : null}
                  {summaryPoints.length > 0 ? (
                    <ul className="list-disc space-y-1 ps-5">
                      {summaryPoints.slice(0, 4).map((point) => <li key={point}>{point}</li>)}
                    </ul>
                  ) : null}
                  {riskFlags.length > 0 ? (
                    <div className="rounded-xl border border-amber-100 bg-amber-50 p-3 text-amber-800">
                      {riskFlags.slice(0, 3).join(', ')}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => navigate(`/patient/pre-visit/${data.preVisitAssessment?.id}`)}
                    className={`${ui.btnSecondary} w-full`}
                  >
                    <ClipboardList className="h-4 w-4" />
                    {data.preVisitAssessment.status === 'completed' || data.preVisitAssessment.status === 'reviewed'
                      ? t('patient.appointments.reviewIntake', { defaultValue: 'Review form' })
                      : data.preVisitAssessment.status === 'not_started'
                        ? t('patient.appointments.startIntake', { defaultValue: 'Start form' })
                        : t('patient.appointments.continueIntake', { defaultValue: 'Continue form' })}
                  </button>
                </div>
              ) : null}
            </ListRow>
          </section>

          <h2 className={`${ui.sectionTitle} pt-2`}>{t('patientUi.appointments.afterVisit', { defaultValue: 'After your visit' })}</h2>
          <section className={`${ui.card} divide-y divide-slate-100 !py-1`}>
            <ListRow
              icon="note"
              hue="slate"
              title={t('patient.appointmentDetail.visitNote', { defaultValue: 'Visit note' })}
              empty={data.consultationNote ? null : t('patientUi.appointments.noVisitNoteShort', { defaultValue: 'Appears after your doctor completes the consultation.' })}
            >
              {data.consultationNote ? (
                <div className="space-y-3 text-sm text-slate-600">
                  {[
                    [t('doctor.appointmentDetail.assessment', { defaultValue: 'Assessment' }), data.consultationNote.assessment],
                    [t('doctor.appointmentDetail.plan', { defaultValue: 'Plan' }), data.consultationNote.plan],
                  ].map(([label, value]) => value ? (
                    <div key={label}>
                      <h3 className={ui.itemTitle}>{label}</h3>
                      <p className="mt-1 whitespace-pre-wrap">
                        <bdi>{value}</bdi>
                      </p>
                    </div>
                  ) : null)}
                </div>
              ) : null}
            </ListRow>

            <ListRow
              icon="pill"
              hue="amber"
              title={t('patient.appointmentDetail.prescriptions', { defaultValue: 'Prescriptions' })}
              empty={data.prescriptions.length > 0 ? null : t('patientUi.appointments.noneLinkedYet', { defaultValue: 'None linked to this appointment yet.' })}
            >
              {data.prescriptions.length > 0 ? (
                <div className="space-y-3">
                  {data.prescriptions.map((prescription) => (
                    <div key={prescription.id} className="rounded-[14px] border border-slate-100 p-3">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-900">{prescriptionStatusLabel(t, prescription.status)}</span>
                        <span className="text-[13px] text-slate-500">{new Date(prescription.prescribed_at).toLocaleDateString(locale, dtOpts({ month: 'short', day: 'numeric', year: 'numeric' }))}</span>
                      </div>
                      <div className="space-y-2">
                        {prescription.items.map((item) => (
                          <div key={item.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                            <p className="font-semibold text-slate-900">{item.medication_name}</p>
                            <p className="text-slate-500">
                              {i18n.language.startsWith('ar')
                                ? formatMedicationDetailLine(t, i18n.language, {
                                    dosage: item.dosage,
                                    frequency: item.frequency,
                                    duration: item.duration,
                                    detail: '',
                                    emptyFallback: '',
                                  })
                                : [item.dosage, item.frequency, item.duration].filter(Boolean).join(' - ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </ListRow>

            <ListRow
              icon="lab"
              hue="violet"
              title={t('patient.appointmentDetail.labOrders', { defaultValue: 'Lab orders' })}
              empty={data.labOrders.length > 0 ? null : t('patientUi.appointments.noneLinkedYet', { defaultValue: 'None linked to this appointment yet.' })}
            >
              {data.labOrders.length > 0 ? (
                <div className="space-y-3">
                  {data.labOrders.map((labOrder) => (
                    <div key={labOrder.id} className="rounded-[14px] border border-slate-100 p-3">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-900">{labOrder.lab_order_code ?? t('patient.appointmentDetail.labOrder', { defaultValue: 'Lab order' })}</span>
                        <span className="text-[13px] font-semibold text-slate-600">{labOrderStatusLabel(t, labOrder.status)}</span>
                      </div>
                      <div className="space-y-2">
                        {labOrder.items.map((item) => (
                          <div key={item.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                            <p className="font-semibold text-slate-900">{item.test_name}</p>
                            <p className="text-slate-500">
                              {item.result_value
                                ? `${item.result_value}${item.result_unit ? ` ${item.result_unit}` : ''}`
                                : t('patient.imaging.resultPending', { defaultValue: 'Pending' })}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </ListRow>
          </section>

          {isCancellable ? (
            <button
              type="button"
              onClick={() => setCancelConfirmOpen(true)}
              disabled={busyAction === 'cancel'}
              className={`${ui.btnDanger} w-full`}
            >
              {busyAction === 'cancel'
                ? t('patient.appointmentDetail.cancelling', { defaultValue: 'Cancelling...' })
                : t('patientUi.appointments.cancelAppointment', { defaultValue: 'Cancel appointment' })}
            </button>
          ) : null}
        </div>
      </div>

      {/* Our own window instead of the browser's confirm box; same question, same result. */}
      {cancelConfirmOpen ? (
        <BottomSheet
          title={t('patient.appointments.cancelModalTitle', { defaultValue: 'Cancel appointment' })}
          onClose={() => {
            if (busyAction !== 'cancel') setCancelConfirmOpen(false);
          }}
          footer={
            // Stacked on a phone, like the cancel window on the Appointments list.
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={busyAction === 'cancel'}
                onClick={() => setCancelConfirmOpen(false)}
                className={`${ui.btnSecondary} w-full sm:flex-1`}
              >
                {t('patient.appointments.cancelKeepAppointment', { defaultValue: 'Keep appointment' })}
              </button>
              <button
                type="button"
                disabled={busyAction === 'cancel'}
                onClick={() => void cancelAppointment()}
                className={`${ui.btnDangerSolid} w-full sm:flex-1`}
              >
                {busyAction === 'cancel'
                  ? t('patient.appointmentDetail.cancelling', { defaultValue: 'Cancelling...' })
                  : t('patient.appointments.cancelConfirm', { defaultValue: 'Confirm cancellation' })}
              </button>
            </div>
          }
        >
          <p className="pb-3 text-sm leading-normal text-slate-600">
            {t('patient.appointmentDetail.cancelConfirm', {
              defaultValue: 'Cancel this appointment? This cannot be undone from this screen.',
            })}
          </p>
        </BottomSheet>
      ) : null}

      {calendarOpen ? (
        <AddToCalendarSheet
          appointment={appointment}
          doctorName={doctorName}
          location={facilityLabel}
          onClose={() => setCalendarOpen(false)}
        />
      ) : null}
      {directionsOpen ? (
        <DirectionsSheet
          placeName={doctorName}
          address={[doctor?.address, doctor?.city].filter(Boolean).join(', ')}
          onClose={() => setDirectionsOpen(false)}
        />
      ) : null}
    </div>
  );
};

// One row of the appointment card: a fixed 60px picture column, so every line of text starts at the same point.
const DetailRow = ({ lead, children }: { lead: ReactNode; children: ReactNode }) => (
  <div className="flex items-center gap-3.5 py-3">
    <div className="grid w-[60px] shrink-0 place-items-center">{lead}</div>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

// A row in the Before / After your visit cards: icon, title and a one-line empty text; real data shows underneath.
const ListRow = ({
  icon,
  hue,
  title,
  empty,
  children,
}: {
  icon: ToneIconName;
  hue: ToneHue;
  title: string;
  empty: string | null;
  children?: ReactNode;
}) => (
  <div className="py-3">
    <div className="flex items-center gap-3">
      <ToneIcon name={icon} hue={hue} size={40} />
      <div className="min-w-0">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        {empty ? <p className="text-sm leading-snug text-slate-500">{empty}</p> : null}
      </div>
    </div>
    {children ? <div className="mt-3">{children}</div> : null}
  </div>
);
