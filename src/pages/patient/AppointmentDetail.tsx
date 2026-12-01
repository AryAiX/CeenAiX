import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowLeft, Calendar, Check, ChevronRight, ClipboardList, MapPin, Video } from 'lucide-react';
import { AddToCalendarSheet, DirectionsSheet } from '../../components/patient-ui/AppointmentSheets';
import { DateTile } from '../../components/patient-ui/DateTile';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { InitialsAvatar, StatusPill, ui, type StatusTone } from '../../components/patient-ui/ui';
import { Skeleton } from '../../components/Skeleton';
import { usePatientAppointmentDetail } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import {
  appointmentStatusLabel,
  dateTimeFormatWithNumerals,
  formatLocaleDigits,
  preVisitStatusLabel,
  resolveLocale,
} from '../../lib/i18n-ui';
import { supabase } from '../../lib/supabase';
import type { AppointmentStatus } from '../../types';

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
function BookedBurst() {
  return (
    <div className="relative h-[104px] w-[104px]" aria-hidden="true">
      <svg viewBox="0 0 112 112" className="absolute inset-0 h-full w-full">
        <circle cx="56" cy="56" r="46" fill="#E6FBF7" />
        {Array.from({ length: 12 }, (_, index) => {
          const angle = (index * 30 * Math.PI) / 180;
          return (
            <circle
              key={index}
              cx={(56 + 51 * Math.cos(angle)).toFixed(1)}
              cy={(56 + 51 * Math.sin(angle)).toFixed(1)}
              r={index % 2 ? 2.5 : 3.5}
              fill={BURST_COLOURS[index % BURST_COLOURS.length]}
            />
          );
        })}
      </svg>
      <div className="absolute inset-[17px] grid place-items-center rounded-full bg-gradient-to-b from-[#14B8A6] to-[#0F766E] text-white shadow-[inset_0_2px_0_rgba(255,255,255,0.3),0_14px_28px_-10px_rgba(13,148,136,0.75)]">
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
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientAppointmentDetail(user?.id, appointmentId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'cancel' | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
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
    const confirmed = window.confirm(
      t('patient.appointmentDetail.cancelConfirm', {
        defaultValue: 'Cancel this appointment? This cannot be undone from this screen.',
      })
    );
    if (!confirmed) return;

    setActionError(null);
    setActionSuccess(null);
    setBusyAction('cancel');
    const { error: cancelError } = await supabase.rpc('cancel_patient_appointment', {
      p_appointment_id: appointment.id,
    });
    setBusyAction(null);

    if (cancelError) {
      setActionError(cancelError.message);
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
        <p className="font-semibold">{error}</p>
        <button type="button" onClick={() => void refetch()} className="mt-4 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-red-700">
          {t('shared.retry', { defaultValue: 'Retry' })}
        </button>
      </div>
    );
  }

  if (!appointment || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
        <Calendar className="mx-auto mb-4 h-12 w-12 text-slate-300" />
        <h1 className="text-xl font-bold text-slate-900">{t('patient.appointmentDetail.notFoundTitle', { defaultValue: 'Appointment not found' })}</h1>
        <p className="mt-2 text-sm text-slate-500">{t('patient.appointmentDetail.notFoundBody', { defaultValue: 'This appointment may have been removed or you may not have access to it.' })}</p>
        <button type="button" onClick={() => navigate('/patient/appointments')} className="mt-6 rounded-xl bg-[#0A6A96] px-4 py-2 text-sm font-semibold text-white">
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
  const statusTone: StatusTone = isClosed
    ? 'red'
    : appointment.status === 'completed' || (appointment.status === 'confirmed' && isUpcoming)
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

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 pb-6 animate-fadeIn">
      <button
        type="button"
        onClick={() => navigate('/patient/appointments')}
        className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-slate-600 transition hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
        {t('patient.appointmentDetail.backToAppointments', { defaultValue: 'Back to appointments' })}
      </button>

      {actionError ? (
        <div role="alert" className="rounded-2xl border border-red-100 bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          {actionError}
        </div>
      ) : null}
      {actionSuccess ? (
        <div className="rounded-2xl border border-emerald-100 bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]">
          {actionSuccess}
        </div>
      ) : null}

      {justBooked || justRescheduled ? (
        <div className={`${ui.card} overflow-hidden !p-0`}>
          <div className="grid justify-items-center gap-1 px-5 pb-5 pt-6 text-center">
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
          {scheduledAt ? (
            <div className="flex items-center justify-between gap-3 bg-gradient-to-br from-[#1E293B] via-[#134E6F] to-[#0E7490] px-5 py-4 text-white">
              <div className="min-w-0">
                <p className="text-[19px] font-bold leading-tight">
                  {scheduledAt.toLocaleDateString(locale, dtOpts({ weekday: 'short', day: 'numeric', month: 'short' }))}
                  {', '}
                  {scheduledAt.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }))}
                </p>
                <p className="mt-0.5 text-sm text-cyan-100">
                  {isTeleconsult
                    ? t('patientUi.book.videoCall', { defaultValue: 'Video call' })
                    : t('patient.appointments.filterInPerson', { defaultValue: 'In person' })}
                  {' · '}
                  {t('shared.minutesUnit', { count: appointment.duration_minutes })}
                </p>
              </div>
              <Calendar className="h-8 w-8 shrink-0 text-cyan-100" strokeWidth={1.6} />
            </div>
          ) : null}
        </div>
      ) : null}

      <section className={`${ui.card} overflow-hidden p-0`}>
        <div className="flex items-center gap-3 bg-gradient-to-b from-[#ECFDF9] to-white px-4 pb-3 pt-4">
          {scheduledAt ? <DateTile date={scheduledAt} language={i18n.language} size="lg" muted={isClosed} /> : null}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[20px] font-bold leading-tight text-slate-900">
                {scheduledAt?.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' })) ?? ''}
              </p>
              <StatusPill tone={statusTone}>{appointmentStatusLabel(t, appointment.status)}</StatusPill>
            </div>
            <p className="mt-0.5 text-sm text-slate-600">
              {scheduledAt?.toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })) ?? ''}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px] text-slate-500">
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
          </div>
        </div>

        <div className="space-y-3 px-4 pb-4 pt-1">
          <div className="flex items-center gap-3">
            <InitialsAvatar name={doctorName} seed={appointment.doctor_id} size={48} muted={!isUpcoming} />
            <div className="min-w-0">
              <h1 className="truncate text-[17px] font-bold text-slate-900">{doctorName}</h1>
              <p className="truncate text-sm text-slate-600">{doctor?.specialty ?? t('shared.careVisit', { defaultValue: 'Care visit' })}</p>
            </div>
          </div>

          {!isTeleconsult ? (
            <p className="flex items-start gap-2 text-sm text-slate-600">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <span>{facilityLabel}</span>
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] text-slate-500">{t('patient.appointments.reason', { defaultValue: 'Reason' })}:</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-medium text-slate-700">
              {appointment.chief_complaint ?? t('shared.notProvided', { defaultValue: 'Not provided' })}
            </span>
          </div>

          {appointment.notes ? (
            <div className="flex items-start gap-2.5 rounded-2xl bg-slate-50 p-3">
              <ToneIcon name="note" hue="slate" size={36} />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">
                  {t('patient.appointments.preparationNotes', { defaultValue: 'Preparation notes' })}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-600">{appointment.notes}</p>
              </div>
            </div>
          ) : null}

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
              className={`${isTeleconsult ? ui.btnSecondary : ui.btnPrimary} w-full`}
            >
              <Calendar className="h-5 w-5" />
              {t('patient.appointments.reschedule', { defaultValue: 'Reschedule' })}
            </button>
          ) : null}
        </div>
      </section>

      <section className={ui.card}>
        <h2 className={`${ui.sectionTitle} mb-2`}>{t('patient.appointmentDetail.actions', { defaultValue: 'Actions' })}</h2>
        <div className="divide-y divide-slate-100">
          {isUpcoming ? (
            <ActionRow
              icon="calendar"
              hue="teal"
              label={t('patient.appointments.addToCalendar', { defaultValue: 'Add to calendar' })}
              onClick={() => setCalendarOpen(true)}
            />
          ) : null}
          {isUpcoming && !isTeleconsult && (doctor?.address || doctor?.city) ? (
            <ActionRow
              icon="pin"
              hue="teal"
              label={t('patient.appointments.getDirections', { defaultValue: 'Get directions' })}
              onClick={() => setDirectionsOpen(true)}
            />
          ) : null}
          {!isClosed ? (
            <ActionRow
              icon="chat"
              hue="sky"
              label={isUpcoming
                ? t('patient.messages.messageDoctor', { defaultValue: 'Message doctor' })
                : t('patient.messages.followUpDoctor', { defaultValue: 'Follow up with doctor' })}
              onClick={messageDoctor}
            />
          ) : (
            <ActionRow
              icon="calendar"
              hue="teal"
              label={t('patientUi.appointments.bookAgain', { defaultValue: 'Book again' })}
              onClick={() => navigate(`/patient/appointments/book?doctor=${appointment.doctor_id}`)}
            />
          )}
        </div>
      </section>

      <h2 className={`${ui.sectionTitle} pt-2`}>{t('patientUi.appointments.beforeVisit', { defaultValue: 'Before your visit' })}</h2>
      <ClinicalCard title={t('patient.appointmentDetail.preVisit', { defaultValue: 'Pre-visit intake' })} icon="clipboard" hue="teal">
        {data.preVisitAssessment ? (
          <div className="space-y-3 text-sm text-slate-600">
            <p>
              <span className="font-semibold text-slate-900">{t('patient.appointments.preVisitPrefix', { defaultValue: 'Status:' })}</span>{' '}
              {preVisitStatusLabel(t, data.preVisitAssessment.status)}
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
                ? t('patient.appointments.reviewIntake', { defaultValue: 'Review intake' })
                : t('patient.appointments.continueIntake', { defaultValue: 'Continue intake' })}
            </button>
          </div>
        ) : (
          <EmptyState>{t('patient.appointmentDetail.noPreVisit', { defaultValue: 'No intake form is attached to this appointment.' })}</EmptyState>
        )}
      </ClinicalCard>

      <h2 className={`${ui.sectionTitle} pt-2`}>{t('patientUi.appointments.afterVisit', { defaultValue: 'After your visit' })}</h2>
      <div className="grid gap-4 lg:grid-cols-2">
        <ClinicalCard title={t('patient.appointmentDetail.visitNote', { defaultValue: 'Visit note' })} icon="note" hue="slate">
          {data.consultationNote ? (
            <div className="space-y-3 text-sm text-slate-600">
              {[
                [t('doctor.appointmentDetail.assessment', { defaultValue: 'Assessment' }), data.consultationNote.assessment],
                [t('doctor.appointmentDetail.plan', { defaultValue: 'Plan' }), data.consultationNote.plan],
              ].map(([label, value]) => value ? (
                <div key={label}>
                  <h3 className="font-semibold text-slate-900">{label}</h3>
                  <p className="mt-1 whitespace-pre-wrap">{value}</p>
                </div>
              ) : null)}
            </div>
          ) : (
            <EmptyState>{t('patient.appointmentDetail.noVisitNote', { defaultValue: 'Visit notes will appear here after your doctor completes the consultation.' })}</EmptyState>
          )}
        </ClinicalCard>

        <ClinicalCard title={t('patient.appointmentDetail.prescriptions', { defaultValue: 'Prescriptions' })} icon="pill" hue="amber">
          {data.prescriptions.length > 0 ? (
            <div className="space-y-3">
              {data.prescriptions.map((prescription) => (
                <div key={prescription.id} className="rounded-2xl border border-slate-100 p-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-900">{prescription.status}</span>
                    <span className="text-xs text-slate-500">{new Date(prescription.prescribed_at).toLocaleDateString(locale, dtOpts({ month: 'short', day: 'numeric', year: 'numeric' }))}</span>
                  </div>
                  <div className="space-y-2">
                    {prescription.items.map((item) => (
                      <div key={item.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                        <p className="font-semibold text-slate-900">{item.medication_name}</p>
                        <p className="text-slate-500">{[item.dosage, item.frequency, item.duration].filter(Boolean).join(' - ')}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState>{t('patient.appointmentDetail.noPrescriptions', { defaultValue: 'No prescriptions are linked to this appointment yet.' })}</EmptyState>
          )}
        </ClinicalCard>

        <ClinicalCard title={t('patient.appointmentDetail.labOrders', { defaultValue: 'Lab orders' })} icon="lab" hue="violet">
          {data.labOrders.length > 0 ? (
            <div className="space-y-3">
              {data.labOrders.map((labOrder) => (
                <div key={labOrder.id} className="rounded-2xl border border-slate-100 p-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-900">{labOrder.lab_order_code ?? t('patient.appointmentDetail.labOrder', { defaultValue: 'Lab order' })}</span>
                    <span className="text-xs font-semibold text-slate-600">{labOrder.status}</span>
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
          ) : (
            <EmptyState>{t('patient.appointmentDetail.noLabOrders', { defaultValue: 'No lab orders are linked to this appointment yet.' })}</EmptyState>
          )}
        </ClinicalCard>
      </div>

      {isCancellable ? (
        <button
          type="button"
          onClick={() => void cancelAppointment()}
          disabled={busyAction === 'cancel'}
          className={`${ui.btnDanger} w-full`}
        >
          {busyAction === 'cancel'
            ? t('patient.appointmentDetail.cancelling', { defaultValue: 'Cancelling...' })
            : t('patientUi.appointments.cancelAppointment', { defaultValue: 'Cancel appointment' })}
        </button>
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

const ActionRow = ({
  icon,
  hue,
  label,
  onClick,
}: {
  icon: ToneIconName;
  hue: ToneHue;
  label: string;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex min-h-[56px] w-full items-center gap-3 py-1 text-start text-base font-semibold text-slate-900 transition hover:text-teal-700"
  >
    <ToneIcon name={icon} hue={hue} size={40} />
    <span className="flex-1">{label}</span>
    <ChevronRight className="h-4 w-4 text-slate-400 rtl:rotate-180" />
  </button>
);

const ClinicalCard = ({
  title,
  icon,
  hue,
  children,
}: {
  title: string;
  icon: ToneIconName;
  hue: ToneHue;
  children: ReactNode;
}) => (
  <div className={ui.card}>
    <div className="mb-3 flex items-center gap-3">
      <ToneIcon name={icon} hue={hue} size={40} />
      <h3 className="text-base font-bold text-slate-900">{title}</h3>
    </div>
    {children}
  </div>
);

const EmptyState = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-dashed border-slate-200 bg-[#FAFBFC] p-4 text-sm text-slate-500">
    {children}
  </div>
);
