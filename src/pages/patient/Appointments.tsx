import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Clock,
  FileText,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  User,
  Video,
  X,
  CheckCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { AddToCalendarSheet, DirectionsSheet } from '../../components/patient-ui/AppointmentSheets';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { AppArt } from '../../components/app-shell/AppArt';
import { DateTile } from '../../components/patient-ui/DateTile';
import { CalendarLegendDot, CalendarLegendToday, MonthCalendar } from '../../components/patient-ui/MonthCalendar';
import { sameDay } from '../../components/patient-ui/calendar-dates';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { appointmentUi as ui, type StatusTone } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { useStartBooking } from '../../components/patient-ui/use-start-booking';
import { EmptyBox, SectionTabs } from '../../components/patient-ui/SectionParts';
import { Skeleton } from '../../components/Skeleton';
import { queryCacheKey, useAppointments, usePatientPreVisitAssessments, useQuery } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import {
  patientAppointmentStatusLabel,
  patientVisitStatusLabel,
  dateTimeFormatWithNumerals,
  formatLocaleDigits,
  patientPreVisitStatusLabel,
  resolveLocale,
} from '../../lib/i18n-ui';
import { supabase } from '../../lib/supabase';
import type { Appointment, AppointmentStatus } from '../../types';
import { patientVisitReasonLabel, patientVisitReasonLine } from '../../lib/patient-visit-reason';
import { patientVisitBucket } from '../../lib/patient-visit-state';
import { useAppLook } from '../../lib/app-look';

interface DoctorAppointmentProfile {
  userId: string;
  fullName: string;
  specialty: string | null;
  city: string | null;
  address: string | null;
}

type StatusFilter = 'all' | 'upcoming' | 'completed' | 'cancelled';
type TypeFilter = 'all' | 'in_person' | 'virtual';

// Website (design-principles): visits are sorted by their saved status only.
const UPCOMING_STATUSES = new Set<AppointmentStatus>(['scheduled', 'confirmed', 'in_progress']);
const COMPLETED_STATUSES = new Set<AppointmentStatus>(['completed']);
const CANCELLED_STATUSES = new Set<AppointmentStatus>(['cancelled', 'no_show']);

async function notifyClinicStaff(facilityId: string, title: string, body: string, actionUrl = '/clinic/appointments') {
  const { data: members } = await supabase
    .from('clinic_portal_members')
    .select('user_id')
    .eq('facility_id', facilityId)
    .eq('is_active', true);

  if (!members || members.length === 0) return;

  await supabase.from('notifications').insert(
    members.map((m) => ({
      user_id: m.user_id,
      type: 'appointment' as const,
      title,
      body,
      action_url: actionUrl,
    }))
  );
}

export const PatientAppointments: React.FC = () => {
  const navigate = useNavigate();
  const { startBooking, bookingSheet } = useStartBooking();
  const [searchParams] = useSearchParams();
  const { t, i18n } = useTranslation('common');
  // Phone app only (Parnia's review #17, #19); the website keeps design-principles' behaviour.
  const appMode = useAppLook().app;
  const locale = resolveLocale(i18n.language);
  const dtOpts = (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(i18n.language, options);
  // Arabic dates in the windows read "٨ ديسمبر" like every other page; English keeps "Dec 08".
  const windowDay: 'numeric' | '2-digit' = i18n.language.startsWith('ar') ? 'numeric' : '2-digit';
  const { user } = useAuth();
  const {
    data: appointmentsData,
    loading,
    error,
    refetch,
  } = useAppointments({ role: 'patient', userId: user?.id ?? '' });
  const appointments = useMemo(() => appointmentsData ?? [], [appointmentsData]);
  const [busyAppointmentId, setBusyAppointmentId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancellingAppointmentId, setCancellingAppointmentId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelCustomReason, setCancelCustomReason] = useState('');
  const [showDirectionsModal, setShowDirectionsModal] = useState(false);
  const [directionsAppointmentId, setDirectionsAppointmentId] = useState<string | null>(null);
  const [showIntakeModal, setShowIntakeModal] = useState(false);
  const [intakeAppointmentId, setIntakeAppointmentId] = useState<string | null>(null);
  const [showCalendarModal, setShowCalendarModal] = useState(false);
  const [calendarAppointmentId, setCalendarAppointmentId] = useState<string | null>(null);
  const { data: preVisitAssessmentsData } = usePatientPreVisitAssessments(user?.id);
  const preVisitAssessments = useMemo(
    () => preVisitAssessmentsData ?? [],
    [preVisitAssessmentsData]
  );

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [specialtyQuery, setSpecialtyQuery] = useState('');
  const [providerQuery, setProviderQuery] = useState('');
  // The phone filter bar has one box matching the doctor's name or specialty.
  const [quickSearch, setQuickSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [isPastExpanded, setIsPastExpanded] = useState(false);
  const [showFilterSheet, setShowFilterSheet] = useState(false);
  const [moreOptionsId, setMoreOptionsId] = useState<string | null>(null);

  const doctorIds = useMemo(
    () => Array.from(new Set(appointments.map((appointment) => appointment.doctor_id))),
    [appointments]
  );

  const {
    data: doctorProfilesData,
    loading: doctorProfilesLoading,
    error: doctorProfilesError,
  } = useQuery<{ key: string; rows: DoctorAppointmentProfile[] }>(
    async () => {
      // The answer carries the doctor list it was asked for, so the page knows when the names match the appointments.
      const key = doctorIds.join(',');
      if (doctorIds.length === 0) {
        return { key, rows: [] };
      }

      const [{ data: userProfiles, error: userProfilesError }, { data: doctorProfilesData, error: doctorProfilesDataError }] =
        await Promise.all([
          supabase.from('user_profiles').select('user_id, full_name, city, address').in('user_id', doctorIds),
          supabase.from('doctor_profiles').select('user_id, specialization').in('user_id', doctorIds),
        ]);

      if (userProfilesError) {
        throw userProfilesError;
      }

      if (doctorProfilesDataError) {
        throw doctorProfilesDataError;
      }

      const doctorProfileById = new Map(
        (doctorProfilesData ?? []).map((doctorProfile) => [doctorProfile.user_id, doctorProfile])
      );

      return {
        key,
        rows: (userProfiles ?? []).map((userProfile) => ({
          userId: userProfile.user_id,
          fullName: userProfile.full_name ?? t('shared.doctor'),
          specialty: doctorProfileById.get(userProfile.user_id)?.specialization ?? null,
          city: userProfile.city ?? null,
          address: userProfile.address ?? null,
        })),
      };
    },
    [doctorIds.join(',')],
    { cacheKey: queryCacheKey('patient-appointment-doctors', user?.id, doctorIds.join(',')) }
  );
  const doctorProfiles = useMemo(() => doctorProfilesData?.rows ?? [], [doctorProfilesData]);

  const doctorProfileById = useMemo(
    () => new Map(doctorProfiles.map((doctorProfile) => [doctorProfile.userId, doctorProfile])),
    [doctorProfiles]
  );
  const preVisitAssessmentByAppointmentId = useMemo(
    () => new Map(preVisitAssessments.map((assessment) => [assessment.appointmentId, assessment])),
    [preVisitAssessments]
  );

  // Tick once a minute so memos that depend on "now" (upcoming / past
  // classification, next teleconsult banner) refresh without needing the
  // user to navigate away and back.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Phone app (Parnia's review #17): every visit is in exactly one bucket (upcoming, completed, missed, cancelled),
  // so a past visit nobody checked in reads "Missed" instead of "Scheduled", and the tab counts add up to All.
  // The website keeps design-principles' rules (saved status only).
  const bucketOf = useCallback((appointment: Appointment) => patientVisitBucket(appointment, nowTick), [nowTick]);
  const isUpcoming = useCallback(
    (appointment: Appointment) =>
      appMode
        ? bucketOf(appointment) === 'upcoming'
        : UPCOMING_STATUSES.has(appointment.status) && new Date(appointment.scheduled_at).getTime() >= nowTick,
    [appMode, bucketOf, nowTick]
  );
  /** Cancelled visits (the website also counts no-shows here, as before). */
  const isClosedVisit = useCallback(
    (appointment: Appointment) => {
      // App: missed visits sit with past activity (rezhina 12-11), not cancelled.
      return appMode ? bucketOf(appointment) === 'cancelled' : CANCELLED_STATUSES.has(appointment.status);
    },
    [appMode, bucketOf]
  );
  const isCompletedVisit = useCallback(
    (appointment: Appointment) => {
      if (!appMode) return COMPLETED_STATUSES.has(appointment.status);
      const bucket = bucketOf(appointment);
      return bucket === 'completed' || bucket === 'missed';
    },
    [appMode, bucketOf]
  );

  const filteredAppointments = useMemo(() => {
    const normalizedSpecialty = specialtyQuery.trim().toLowerCase();
    const normalizedProvider = providerQuery.trim().toLowerCase();
    const normalizedQuickSearch = quickSearch.trim().toLowerCase();
    // Parse the date strings as local-time so users in UAE don't see filter
    // boundaries shifted by 4h. `new Date('2025-01-01')` parses as UTC midnight.
    const parseLocal = (value: string) => {
      const [y, m, d] = value.split('-').map(Number);
      if (!y || !m || !d) return null;
      return new Date(y, m - 1, d, 0, 0, 0, 0);
    };
    const fromTs = dateFrom ? parseLocal(dateFrom)?.getTime() ?? null : null;
    const endOfDay = dateTo ? parseLocal(dateTo) : null;
    const toTs =
      endOfDay !== null ? endOfDay.getTime() + 24 * 60 * 60 * 1000 - 1 : null;

    return appointments.filter((appointment) => {
      const scheduledTs = new Date(appointment.scheduled_at).getTime();

      if (statusFilter !== 'all') {
        if (statusFilter === 'upcoming' && !isUpcoming(appointment)) return false;
        if (statusFilter === 'completed' && !isCompletedVisit(appointment)) return false;
        if (statusFilter === 'cancelled' && !isClosedVisit(appointment)) return false;
      }

      if (typeFilter !== 'all' && appointment.type !== typeFilter) return false;

      if (fromTs !== null && scheduledTs < fromTs) return false;
      if (toTs !== null && scheduledTs > toTs) return false;

      if (normalizedSpecialty || normalizedProvider) {
        const profile = doctorProfileById.get(appointment.doctor_id);
        const specialty = (profile?.specialty ?? '').toLowerCase();
        const name = (profile?.fullName ?? '').toLowerCase();
        if (normalizedSpecialty && !specialty.includes(normalizedSpecialty)) return false;
        if (normalizedProvider && !name.includes(normalizedProvider)) return false;
      }

      if (normalizedQuickSearch) {
        const profile = doctorProfileById.get(appointment.doctor_id);
        const name = (profile?.fullName ?? '').toLowerCase();
        const specialty = (profile?.specialty ?? '').toLowerCase();
        if (!name.includes(normalizedQuickSearch) && !specialty.includes(normalizedQuickSearch)) return false;
      }

      return true;
    });
  }, [appointments, statusFilter, typeFilter, specialtyQuery, providerQuery, quickSearch, dateFrom, dateTo, doctorProfileById, isUpcoming, isCompletedVisit, isClosedVisit]);

  const upcomingAppointments = useMemo(
    () => filteredAppointments.filter(isUpcoming),
    [filteredAppointments, isUpcoming]
  );

  // "Past" means the visit's scheduled time has gone by AND it isn't sitting
  // in an active status (scheduled/confirmed/in_progress). Without the time
  // check, a future cancelled appointment would otherwise be misfiled as
  // past instead of cancelled-and-upcoming.
  const cancelledAppointments = useMemo(
    () => filteredAppointments.filter(isClosedVisit),
    [filteredAppointments, isClosedVisit]
  );

  const pastAppointments = useMemo(
    () =>
      appMode
        ? filteredAppointments.filter(isCompletedVisit)
        : filteredAppointments.filter(
            (appointment) =>
              !CANCELLED_STATUSES.has(appointment.status) &&
              !isUpcoming(appointment) &&
              new Date(appointment.scheduled_at).getTime() < nowTick
          ),
    [appMode, filteredAppointments, isCompletedVisit, isUpcoming, nowTick]
  );

  const appointmentDaysInMonth = useMemo(() => {
    const days = new Set<number>();
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    for (const appointment of appointments) {
      const d = new Date(appointment.scheduled_at);
      if (d.getFullYear() === year && d.getMonth() === month) {
        days.add(d.getDate());
      }
    }
    return days;
  }, [appointments, calendarMonth]);

  const isDateRangeInPast = useMemo(() => {
    if (!dateFrom) return false;
    const today = new Date();
    const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const [y, m, d] = dateFrom.split('-').map(Number);
    if (!y || !m || !d) return false;
    const selectedDay = new Date(y, m - 1, d);
    return selectedDay < currentDay;
  }, [dateFrom]);

  const isDateRangeInFuture = useMemo(() => {
    if (!dateFrom) return false;
    const today = new Date();
    const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const [y, m, d] = dateFrom.split('-').map(Number);
    if (!y || !m || !d) return false;
    const selectedDay = new Date(y, m - 1, d);
    return selectedDay > currentDay;
  }, [dateFrom]);

  const nextTeleconsult = useMemo(() => {
    const now = Date.now();
    const horizon = now + 24 * 60 * 60 * 1000;
    return upcomingAppointments
      .filter((appointment) => appointment.type === 'virtual')
      .filter((appointment) => {
        const ts = new Date(appointment.scheduled_at).getTime();
        return ts >= now && ts <= horizon;
      })
      .sort(
        (a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime()
      )[0] ?? null;
  }, [upcomingAppointments]);

  const [teleconsultCountdown, setTeleconsultCountdown] = useState('');
  useEffect(() => {
    if (!nextTeleconsult) {
      setTeleconsultCountdown('');
      return;
    }
    const update = () => {
      const diff = new Date(nextTeleconsult.scheduled_at).getTime() - Date.now();
      if (diff <= 0) {
        setTeleconsultCountdown(t('patient.appointments.teleconsultBannerStartingNow'));
        return;
      }
      const totalMinutes = Math.floor(diff / 60_000);
      const seconds = Math.floor((diff % 60_000) / 1000);
      const lang = i18n.language;
      if (totalMinutes >= 60) {
        const hours = Math.floor(totalMinutes / 60);
        const minutes = totalMinutes % 60;
        setTeleconsultCountdown(
          `${formatLocaleDigits(hours, lang)}${t('shared.hourShort', { defaultValue: 'h' })} ${formatLocaleDigits(minutes, lang)}${t('shared.minuteShort', { defaultValue: 'm' })}`
        );
      } else {
        setTeleconsultCountdown(
          `${formatLocaleDigits(totalMinutes, lang)}${t('shared.minuteShort', { defaultValue: 'm' })} ${formatLocaleDigits(seconds, lang)}${t('shared.secondShort', { defaultValue: 's' })}`
        );
      }
    };
    update();
    const interval = window.setInterval(update, 1000);
    return () => window.clearInterval(interval);
  }, [nextTeleconsult, t, i18n.language]);

  useEffect(() => {
    if (statusFilter === 'completed') {
      setIsPastExpanded(true);
    }
  }, [statusFilter]);

  useEffect(() => {
    if (isDateRangeInPast) {
      setIsPastExpanded(true);
    }
  }, [isDateRangeInPast]);

  // QA-544: load errors show a plain message; the raw text goes to the console only.
  useEffect(() => {
    if (error) console.error('[PatientAppointments] load failed:', error);
    if (doctorProfilesError) console.error('[PatientAppointments] doctor details failed:', doctorProfilesError);
  }, [error, doctorProfilesError]);

  const handleCancelAppointment = async (appointmentId: string, reason: string) => {
    setFeedback(null);
    setBusyAppointmentId(appointmentId);

    // Saves the reason the patient picked.
    const { error: updateError } = await supabase.rpc('cancel_patient_appointment_with_reason', {
      p_appointment_id: appointmentId,
      p_reason: reason,
    });

    setBusyAppointmentId(null);

    if (updateError) {
      // QA-544: a plain message for the patient; the raw error goes to the console only.
      console.error('[PatientAppointments] cancel failed:', updateError);
      setFeedback({
        type: 'error',
        message: t('patientUi.appointments.cancelError', { defaultValue: 'We could not cancel this appointment. Please try again.' }),
      });
      return;
    }

    // Notify clinic staff about the cancellation
    try {
      const cancelledAppt = appointments.find(a => a.id === appointmentId);
      if (cancelledAppt) {
        const { data: staffData } = await supabase
          .from('facility_staff')
          .select('facility_id')
          .eq('doctor_user_id', cancelledAppt.doctor_id)
          .eq('is_active', true)
          .eq('invitation_status', 'accepted')
          .maybeSingle();

        if (staffData?.facility_id) {
          const doctorProfile = doctorProfileById.get(cancelledAppt.doctor_id);
          const apptDateStr = new Date(cancelledAppt.scheduled_at).toLocaleDateString('en-AE', { weekday: 'short', month: 'short', day: 'numeric' });
          const apptTimeStr = new Date(cancelledAppt.scheduled_at).toLocaleTimeString('en-AE', { hour: '2-digit', minute: '2-digit', hour12: false });
          await notifyClinicStaff(
            staffData.facility_id,
            'Appointment Cancelled',
            `A patient cancelled their appointment with ${doctorProfile?.fullName ?? 'a doctor'} on ${apptDateStr} at ${apptTimeStr}.${reason.trim() !== '' ? ` Reason: ${reason}` : ''}`
          );
        }
      }
    } catch {
      // Notification failure should not block the cancel success flow
    }

    setFeedback({ type: 'success', message: t('patient.appointments.cancelSuccess') });
    refetch();
  };

  const resetCancelModal = () => {
    setShowCancelModal(false);
    setCancellingAppointmentId(null);
    setCancelReason('');
    setCancelCustomReason('');
  };

  const resetDirectionsModal = () => {
    setShowDirectionsModal(false);
    setDirectionsAppointmentId(null);
  };

  const resetCalendarModal = () => {
    setShowCalendarModal(false);
    setCalendarAppointmentId(null);
  };

  const isWithin10Min = (appointment: Appointment) => {
    const diff = new Date(appointment.scheduled_at).getTime() - Date.now();
    return diff <= 10 * 60 * 1000 && diff > -appointment.duration_minutes * 60 * 1000;
  };

  const getDoctorInitials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?';

  const relativeDayLabel = (iso: string) => {
    const gap = Math.round(
      (new Date(new Date(iso).toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000
    );
    if (gap === 0) return t('patientUi.when.today', { defaultValue: 'Today' });
    if (gap === 1) return t('patientUi.when.tomorrow', { defaultValue: 'Tomorrow' });
    if (gap > 1) {
      return t('patientUi.when.inDays', { value: formatLocaleDigits(gap, i18n.language), defaultValue: 'In {{value}} days' });
    }
    return null;
  };

  const messageDoctorAbout = (appointment: Appointment) => {
    const appointmentDate = new Date(appointment.scheduled_at);
    const dateStr = appointmentDate.toLocaleDateString(
      locale,
      dtOpts({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
    );
    const timeStr = appointmentDate.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }));
    const draft = isUpcoming(appointment)
      ? `Regarding my appointment on ${dateStr} at ${timeStr}: `
      : `Following up on my appointment on ${dateStr} at ${timeStr}: `;
    navigate(`/patient/messages?doctor=${appointment.doctor_id}&draft=${encodeURIComponent(draft)}`);
  };

  const statusToneFor = (appointment: Appointment): StatusTone => {
    if (appMode) {
      const bucket = bucketOf(appointment);
      if (bucket === 'cancelled') return 'red';
      if (bucket === 'missed') return 'grey';
      if (bucket === 'completed') return 'green';
    } else {
      if (CANCELLED_STATUSES.has(appointment.status)) return 'red';
      if (appointment.status === 'completed') return 'green';
    }
    if (appointment.status === 'confirmed') return isUpcoming(appointment) ? 'green' : 'grey';
    if (appointment.status === 'in_progress') return 'teal';
    return isUpcoming(appointment) ? 'teal' : 'grey';
  };

  const renderNotes = (appointment: Appointment) =>
    appointment.notes ? (
      <div className="flex items-start gap-2.5 rounded-[14px] bg-slate-50 p-3">
        <ToneIcon name="note" hue="slate" size={36} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">{t('patient.appointments.preparationNotes')}</p>
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-600">{appointment.notes}</p>
        </div>
      </div>
    ) : null;

  // Approved style A (demo v69): one slim card per visit. Date tile, time + status, doctor, one meta line,
  // reason chips, then an action row. "More" opens the rest of the options inline under the card.
  const renderAppointmentCard = (appointment: Appointment) => {
    const doctorProfile = doctorProfileById.get(appointment.doctor_id);
    const doctorName = doctorProfile?.fullName ?? t('shared.doctor');
    const specialty = doctorProfile?.specialty ? specialtyLabel(t, i18n.language, doctorProfile.specialty) : t('shared.careVisit');
    const clinicName = doctorProfile?.city ?? t('shared.clinicPending');
    const clinicAddress = doctorProfile?.address ?? '';
    const upcoming = isUpcoming(appointment);
    // App: missed visits keep the cancelled actions (Book again), they just list under past activity.
    const cancelled = isClosedVisit(appointment) || (appMode && bucketOf(appointment) === 'missed');
    const preVisitAssessment = upcoming ? preVisitAssessmentByAppointmentId.get(appointment.id) : undefined;
    const isTeleconsult = appointment.type === 'virtual';
    const canJoin = upcoming && isTeleconsult && isWithin10Min(appointment);
    const when = new Date(appointment.scheduled_at);
    const timeLabel = when.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }));
    const typeLabel = isTeleconsult
      ? t('patient.appointments.filterTeleconsult')
      : t('patient.appointments.filterInPerson');
    const relative = upcoming ? relativeDayLabel(appointment.scheduled_at) : null;
    const reasons = (appointment.chief_complaint ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const expanded = moreOptionsId === appointment.id;
    const canDirect = !isTeleconsult && Boolean(doctorProfile && (doctorProfile.address || doctorProfile.city));
    const goDetails = () => navigate(`/patient/appointments/${appointment.id}`);
    const bookAgain = () => navigate(`/patient/appointments/book?doctor=${appointment.doctor_id}`);

    type MoreItem = { key: string; icon: ToneIconName; hue: ToneHue; label: string; onClick: () => void; danger?: boolean };
    const moreItems: MoreItem[] = upcoming
      ? [
          {
            key: 'calendar',
            icon: 'calendar',
            hue: 'teal',
            label: t('patient.appointments.addToCalendar'),
            onClick: () => {
              setCalendarAppointmentId(appointment.id);
              setShowCalendarModal(true);
            },
          },
          ...(canDirect
            ? [
                {
                  key: 'directions',
                  icon: 'pin' as ToneIconName,
                  hue: 'teal' as ToneHue,
                  label: t('patient.appointments.getDirections'),
                  onClick: () => {
                    setDirectionsAppointmentId(appointment.id);
                    setShowDirectionsModal(true);
                  },
                },
              ]
            : []),
          { key: 'message', icon: 'chat', hue: 'sky', label: t('patient.messages.messageDoctor'), onClick: () => messageDoctorAbout(appointment) },
          {
            key: 'cancel',
            icon: 'clipboard',
            hue: 'rose',
            danger: true,
            label: t('patientUi.appointments.cancelAppointment', { defaultValue: 'Cancel appointment' }),
            onClick: () => {
              setCancellingAppointmentId(appointment.id);
              setShowCancelModal(true);
            },
          },
        ]
      : cancelled
        ? [
            { key: 'details', icon: 'note', hue: 'slate', label: t('patient.appointments.viewDetails', { defaultValue: 'View details' }), onClick: goDetails },
            { key: 'message', icon: 'chat', hue: 'sky', label: t('patient.messages.messageDoctor'), onClick: () => messageDoctorAbout(appointment) },
          ]
        : [
            {
              key: 'followup',
              icon: 'chat',
              hue: 'sky',
              label: t('patientUi.appointments.followUpDoctor', { defaultValue: 'Follow up with doctor' }),
              onClick: () => messageDoctorAbout(appointment),
            },
            { key: 'again', icon: 'calendar', hue: 'teal', label: t('patientUi.appointments.bookAgain', { defaultValue: 'Book again' }), onClick: bookAgain },
          ];

    const smallPrimary = `${ui.btnSmallPrimary} whitespace-nowrap`;
    const smallSecondary = `${ui.btnSmallSecondary} whitespace-nowrap`;

    return (
      <article
        key={appointment.id}
        className={`${ui.card} px-4 py-3 xl:grid xl:grid-cols-[minmax(0,1fr)_auto] xl:grid-rows-[auto_1fr] xl:gap-x-4`}
      >
        <div className="flex min-w-0 items-start gap-3 xl:row-span-2">
          <DateTile date={when} language={i18n.language} size="sm" muted={!upcoming} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="text-[17px] font-bold leading-tight text-slate-900">{timeLabel}</p>
              {/* Computers: the status sits in the card's top corner, like on the phone (rezhina 12-11). */}
              <span className="ms-auto shrink-0 xl:hidden">
                <StatusPill tone={statusToneFor(appointment)}>
                  {appMode
                    ? patientVisitStatusLabel(t, bucketOf(appointment), appointment.status)
                    : patientAppointmentStatusLabel(t, appointment.status)}
                </StatusPill>
              </span>
            </div>
            <p className="mt-0.5 truncate text-sm text-slate-600">
              <b className="font-semibold text-slate-900">{doctorName}</b>
              {' · '}
              {specialty}
            </p>
            {/* The place keeps its own direction, so a long English address is cut at its end ("Dubai, Dubai Healthc…")
                and not at its start in Arabic (review item 29). */}
            <p className="mt-0.5 flex min-w-0 items-baseline text-[13px] text-slate-500">
              <span className="shrink-0 whitespace-nowrap">
              {relative ? (
                <>
                  <span className="font-semibold text-teal-700">{relative}</span>
                  {' · '}
                </>
              ) : null}
              {isTeleconsult ? (
                <Video className="me-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
              ) : (
                <MapPin className="me-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
              )}
              {typeLabel}
              {' · '}
              {t('shared.minutesUnit', { count: appointment.duration_minutes })}
              </span>
              {/* Parnia's review #19 (phone app): the "Clinic details will be confirmed…" placeholder is not squeezed into this
                  one line (it was always cut off); the visit's own page still says it in full. */}
              {!isTeleconsult && (!appMode || doctorProfile?.city) ? (
                <>
                  <span className="shrink-0 whitespace-pre">{' · '}</span>
                  <span dir="auto" className="min-w-0 truncate rtl:text-right">
                    {`${clinicName}${clinicAddress && doctorProfile?.city ? `, ${clinicAddress}` : ''}`}
                  </span>
                </>
              ) : null}
            </p>
            {reasons.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {reasons.map((reason) => (
                  <span key={reason} className="rounded-full bg-slate-100 px-2 py-0.5 text-[13px] font-semibold text-slate-700">
                    <bdi>{patientVisitReasonLabel(t, i18n.language, reason)}</bdi>
                  </span>
                ))}
              </div>
            ) : null}
            {upcoming && appointment.notes ? (
              <p className="mt-1.5 flex items-start gap-1.5 text-[13px] text-slate-600">
                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="line-clamp-2">
                  <b className="font-semibold text-slate-800">{t('patient.appointments.preparationNotes')}:</b> <bdi>{appointment.notes}</bdi>
                </span>
              </p>
            ) : null}
            {preVisitAssessment ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[13px] text-slate-600">
                <ClipboardList className="h-3.5 w-3.5 shrink-0 text-teal-700" aria-hidden="true" />
                <span className="font-semibold text-slate-800">
                  {t('patient.appointments.preVisitPrefix')} {patientPreVisitStatusLabel(t, preVisitAssessment.status)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIntakeAppointmentId(appointment.id);
                    setShowIntakeModal(true);
                  }}
                  className={`${ui.link} text-[13px]`}
                >
                  {preVisitAssessment.status === 'completed' || preVisitAssessment.status === 'reviewed'
                    ? t('patient.appointments.reviewIntake')
                    : preVisitAssessment.status === 'not_started'
                      ? t('patient.appointments.startIntake')
                      : t('patient.appointments.continueIntake')}
                </button>
              </p>
            ) : null}
          </div>
        </div>

        {/* Phone and narrower desktop: under a thin divider, More on the left. Wide desktop: on the right of the same row. */}
        <span className="hidden xl:col-start-2 xl:row-start-1 xl:flex xl:justify-end xl:self-start">
          <StatusPill tone={statusToneFor(appointment)}>
            {appMode
                    ? patientVisitStatusLabel(t, bucketOf(appointment), appointment.status)
                    : patientAppointmentStatusLabel(t, appointment.status)}
          </StatusPill>
        </span>
        <div className="mt-2.5 flex items-center gap-2 border-t border-slate-100 pt-2.5 xl:col-start-2 xl:row-start-2 xl:mt-2 xl:justify-end xl:self-end xl:border-0 xl:pt-0">
          <button
            type="button"
            onClick={() => setMoreOptionsId(expanded ? null : appointment.id)}
            aria-expanded={expanded}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[14px] px-1 text-sm font-semibold text-teal-700 outline-none transition hover:text-teal-800 focus-visible:ring-[3px] focus-visible:ring-teal-200"
          >
            {expanded ? t('patientUi.appointments.less', { defaultValue: 'Less' }) : t('patientUi.appointments.more', { defaultValue: 'More' })}
            <ChevronDown className={`h-4 w-4 transition ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          <span className="flex-1 xl:w-2 xl:flex-none" />
          {upcoming ? (
            <>
              <button
                type="button"
                onClick={() => navigate(`/patient/appointments/book?reschedule=${appointment.id}`)}
                disabled={busyAppointmentId === appointment.id}
                className={smallSecondary}
              >
                {t('patient.appointments.reschedule')}
              </button>
              {canJoin ? (
                <button type="button" onClick={() => navigate(`/patient/telemedicine/${appointment.id}`)} className={smallPrimary}>
                  <Video className="h-4 w-4" />
                  {t('patient.appointments.joinCall')}
                </button>
              ) : null}
              <button type="button" onClick={goDetails} className={canJoin ? smallSecondary : smallPrimary}>
                {t('patient.appointments.viewDetails', { defaultValue: 'View details' })}
              </button>
            </>
          ) : cancelled ? (
            <button type="button" onClick={bookAgain} className={smallSecondary}>
              {t('patientUi.appointments.bookAgain', { defaultValue: 'Book again' })}
            </button>
          ) : (
            <button type="button" onClick={goDetails} className={smallSecondary}>
              {t('patientUi.appointments.visitSummary', { defaultValue: 'Visit summary' })}
            </button>
          )}
        </div>

        {expanded ? (
          <div className="mt-2.5 grid grid-cols-2 gap-2 lg:grid-cols-4 xl:col-span-2">
            {upcoming && isTeleconsult && !canJoin ? (
              <p className="col-span-2 flex items-center gap-1.5 text-[13px] text-slate-500 lg:col-span-4">
                <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('patient.appointments.joinCallDisabled')}
              </p>
            ) : null}
            {!upcoming && appointment.notes ? <div className="col-span-2 lg:col-span-4">{renderNotes(appointment)}</div> : null}
            {moreItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setMoreOptionsId(null);
                  item.onClick();
                }}
                className={`flex min-h-[44px] items-center gap-2 rounded-[14px] border border-slate-200 bg-white px-2.5 text-start text-sm font-semibold leading-tight transition hover:bg-slate-50 ${
                  item.danger ? 'text-[#B42318]' : 'text-slate-900'
                }`}
              >
                <ToneIcon name={item.icon} hue={item.hue} size={28} />
                <span className="min-w-0">{item.label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </article>
    );
  };

  const statusOptions: Array<{ value: StatusFilter; labelKey: string; count: number }> = [
    { value: 'all', labelKey: 'patient.appointments.filterAll', count: appointments.length },
    { value: 'upcoming', labelKey: 'patient.appointments.filterUpcoming', count: appointments.filter(isUpcoming).length },
    {
      value: 'completed',
      labelKey: 'patient.appointments.filterCompleted',
      count: appointments.filter(isCompletedVisit).length,
    },
    {
      value: 'cancelled',
      labelKey: 'patient.appointments.filterCancelled',
      count: appointments.filter(isClosedVisit).length,
    },
  ];

  const typeOptions: Array<{ value: TypeFilter; labelKey: string }> = [
    { value: 'all', labelKey: 'patient.appointments.filterAll' },
    { value: 'in_person', labelKey: 'patient.appointments.filterInPerson' },
    { value: 'virtual', labelKey: 'patient.appointments.filterTeleconsult' },
  ];

  // Chips come from the doctors the patient actually has visits with.
  const specialtyChoices = Array.from(
    new Set(doctorProfiles.map((doctor) => doctor.specialty?.trim()).filter((value): value is string => Boolean(value)))
  ).sort((a, b) => a.localeCompare(b));
  const providerChoices = Array.from(
    new Set(doctorProfiles.map((doctor) => doctor.fullName.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const toIsoDay = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const fromIsoDay = (value: string) => {
    const [y, m, d] = value.split('-').map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  };
  const rangeStartDate = dateFrom ? fromIsoDay(dateFrom) : null;
  const rangeEndDate = dateTo ? fromIsoDay(dateTo) : null;
  const pickCalendarDay = (picked: Date) => {
    const iso = toIsoDay(picked);
    // First tap picks one day; a later second tap stretches it into a range.
    if (rangeStartDate && rangeEndDate && sameDay(rangeStartDate, rangeEndDate) && picked > rangeStartDate) {
      setDateTo(iso);
      return;
    }
    setDateFrom(iso);
    setDateTo(iso);
  };
  const shortDate = (value: string) =>
    fromIsoDay(value)?.toLocaleDateString(locale, dtOpts({ month: 'short', day: 'numeric' })) ?? value;

  const activeFilterChips: Array<{ key: string; label: string; clear: () => void }> = [
    ...(typeFilter !== 'all'
      ? [{ key: 'type', label: t(typeOptions.find((opt) => opt.value === typeFilter)?.labelKey ?? ''), clear: () => setTypeFilter('all') }]
      : []),
    ...(specialtyQuery.trim() ? [{ key: 'specialty', label: specialtyQuery.trim(), clear: () => setSpecialtyQuery('') }] : []),
    ...(providerQuery.trim() ? [{ key: 'provider', label: providerQuery.trim(), clear: () => setProviderQuery('') }] : []),
    ...(dateFrom || dateTo
      ? [
          {
            key: 'dates',
            label: dateFrom && dateTo && dateFrom !== dateTo ? `${shortDate(dateFrom)} – ${shortDate(dateTo)}` : shortDate(dateFrom || dateTo),
            clear: () => {
              setDateFrom('');
              setDateTo('');
            },
          },
        ]
      : []),
  ];
  const clearAllFilters = () => {
    setTypeFilter('all');
    setSpecialtyQuery('');
    setProviderQuery('');
    setDateFrom('');
    setDateTo('');
    setQuickSearch('');
  };

  // The same grey tab bar as Medications, Lab results and Insurance (review 5A): name with its count beside it, and on a
  // narrow phone the row slides with arrows instead of cutting a name short.
  const renderTabs = () => (
    <SectionTabs
      tabs={statusOptions.map((opt) => ({ id: opt.value, label: t(opt.labelKey), count: isLoadingPage ? null : opt.count }))}
      active={statusFilter}
      onChange={setStatusFilter}
      label={t('patient.appointments.filterStatus')}
      formatCount={(count) => formatLocaleDigits(count, i18n.language)}
      moreLabel={t('patientUi.sections.moreTabs')}
      earlierLabel={t('patientUi.sections.earlierTabs')}
    />
  );

  const renderSearchRow = () => (
    <div className="space-y-2.5" data-testid="appointments-phone-filters">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={quickSearch}
            onChange={(event) => setQuickSearch(event.target.value)}
            placeholder={t('patient.appointments.searchDoctorOrSpecialtyPh')}
            aria-label={t('patient.appointments.searchDoctorOrSpecialtyPh')}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            className={`${ui.input} ${ui.inputSearch}`}
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilterSheet(true)}
          className={`${ui.btnSecondary} relative shrink-0 px-3.5 lg:hidden`}
          aria-label={t('patientUi.appointments.filters', { defaultValue: 'Filters' })}
        >
          <SlidersHorizontal className="h-5 w-5" />
          <span className="hidden sm:inline">{t('patientUi.appointments.filters', { defaultValue: 'Filters' })}</span>
          {activeFilterChips.length > 0 ? (
            <span className="absolute -end-1.5 -top-1.5 grid h-5 min-w-[20px] place-items-center rounded-full bg-teal-600 px-1 text-[13px] font-bold text-white">
              {formatLocaleDigits(activeFilterChips.length, i18n.language)}
            </span>
          ) : null}
        </button>
      </div>
      {activeFilterChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {activeFilterChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.clear}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-slate-800 px-3 text-sm font-semibold text-white"
            >
              {chip.label}
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
          <button type="button" onClick={clearAllFilters} className={`${ui.link} px-1`}>
            {t('patient.appointments.clearFilters')}
          </button>
        </div>
      ) : null}
    </div>
  );

  const optionChip = (label: string, active: boolean, onClick: () => void, key?: string) => (
    <button
      key={key ?? label}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`${ui.chip} ${active ? ui.chipOn : ui.chipOff}`}
    >
      {label}
    </button>
  );

  // The filter controls: in a sheet on a phone, always visible beside the list on a wide screen.
  const renderFilterBody = () => (
    <div className="space-y-5 pb-4">
      <section>
        <p className="mb-2 text-sm font-semibold text-slate-900">{t('patient.appointments.filterType')}</p>
        <div className="flex gap-1 rounded-[14px] bg-slate-100 p-1">
          {typeOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={typeFilter === opt.value}
              onClick={() => setTypeFilter(opt.value)}
              className={`min-h-[40px] flex-auto whitespace-nowrap rounded-[11px] px-2 text-sm font-semibold transition ${
                typeFilter === opt.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </section>

      <section>
        <label className="mb-2 block text-sm font-semibold text-slate-900" htmlFor="appt-filter-specialtyChoices">{t('patient.appointments.filterSpecialty')}</label>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="appt-filter-specialtyChoices"
            type="search"
            value={specialtyQuery}
            onChange={(event) => setSpecialtyQuery(event.target.value)}
            placeholder={t('patient.appointments.searchSpecialtyPh')}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            className={`${ui.input} ${ui.inputSearch}`}
          />
        </div>
        {specialtyChoices.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {specialtyChoices.map((choice) =>
              optionChip(
                specialtyLabel(t, i18n.language, choice),
                specialtyQuery.trim().toLowerCase() === choice.toLowerCase(),
                () => setSpecialtyQuery(specialtyQuery.trim().toLowerCase() === choice.toLowerCase() ? '' : choice),
                choice
              )
            )}
          </div>
        ) : null}
      </section>

      <section>
        <label className="mb-2 block text-sm font-semibold text-slate-900" htmlFor="appt-filter-providerChoices">{t('patient.appointments.filterProvider')}</label>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="appt-filter-providerChoices"
            type="search"
            value={providerQuery}
            onChange={(event) => setProviderQuery(event.target.value)}
            placeholder={t('patient.appointments.searchProviderPh')}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            className={`${ui.input} ${ui.inputSearch}`}
          />
        </div>
        {providerChoices.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {providerChoices.map((choice) =>
              optionChip(choice, providerQuery.trim().toLowerCase() === choice.toLowerCase(), () =>
                setProviderQuery(providerQuery.trim().toLowerCase() === choice.toLowerCase() ? '' : choice)
              )
            )}
          </div>
        ) : null}
      </section>

      <section>
        <p className="mb-2 text-sm font-semibold text-slate-900">{t('patient.appointments.filterDateRange')}</p>
        <div className="mb-3">
          <MonthCalendar
            month={calendarMonth}
            onMonthChange={setCalendarMonth}
            rangeStart={rangeStartDate}
            rangeEnd={rangeEndDate}
            onSelect={pickCalendarDay}
            hasDot={(date) =>
              date.getFullYear() === calendarMonth.getFullYear() &&
              date.getMonth() === calendarMonth.getMonth() &&
              appointmentDaysInMonth.has(date.getDate())
            }
            legend={
              <>
                <CalendarLegendDot label={t('patientUi.appointments.hasVisit', { defaultValue: 'Has a visit' })} />
                <CalendarLegendToday label={t('patientUi.when.today', { defaultValue: 'Today' })} />
              </>
            }
            hint={t('patientUi.appointments.rangeHint', { defaultValue: 'Tap a day, then a later day to pick a range.' })}
          />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5">
          <label className="block min-w-0 text-[13px] font-semibold text-slate-600">
            {t('patientUi.appointments.from', { defaultValue: 'From' })}
            <input
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
              className={`${ui.input} mt-1 block max-w-full appearance-none !px-2.5 text-start [&::-webkit-date-and-time-value]:text-start`}
            />
          </label>
          <label className="block min-w-0 text-[13px] font-semibold text-slate-600">
            {t('patientUi.appointments.to', { defaultValue: 'To' })}
            <input
              type="date"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
              className={`${ui.input} mt-1 block max-w-full appearance-none !px-2.5 text-start [&::-webkit-date-and-time-value]:text-start`}
            />
          </label>
        </div>
      </section>
    </div>
  );

  const renderFilterSheet = () => {
    if (!showFilterSheet) return null;
    const close = () => setShowFilterSheet(false);
    return (
      <BottomSheet
        title={t('patientUi.appointments.filterMine', { defaultValue: 'Filter my appointments' })}
        onClose={close}
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={clearAllFilters} className={ui.btnSecondary}>
              {t('patient.appointments.clearFilters')}
            </button>
            <button type="button" onClick={close} className={`${ui.btnPrimary} px-3`}>
              {t('patientUi.appointments.showResults', {
                value: formatLocaleDigits(filteredAppointments.length, i18n.language),
                defaultValue: 'Show {{value}}',
              })}
            </button>
          </div>
        }
      >
        <p className="mb-3 text-[13px] text-slate-500">
          {t('patientUi.appointments.filterMineHint', { defaultValue: 'Narrow down your own visits. To find a new doctor, use Book appointment.' })}
        </p>
        {renderFilterBody()}
      </BottomSheet>
    );
  };

  const renderFilterPanel = () => (
    <div className="sticky top-4 hidden lg:block">
    <aside className={ui.card}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className={ui.sectionTitle}>{t('patientUi.appointments.filterMine', { defaultValue: 'Filter my appointments' })}</h2>
        {activeFilterChips.length > 0 ? (
          <button type="button" onClick={clearAllFilters} className={ui.link}>
            {t('patient.appointments.clearFilters')}
          </button>
        ) : null}
      </div>
      <p className="mb-4 text-[13px] text-slate-500">
        {t('patientUi.appointments.filterMineHint', { defaultValue: 'Narrow down your own visits. To find a new doctor, use Book appointment.' })}
      </p>
      <div>
      {renderFilterBody()}
      </div>
    </aside>
    </div>
  );

  const renderPastTable = () => (
    <section>
      <button
        type="button"
        onClick={() => setIsPastExpanded((prev) => !prev)}
        aria-expanded={isPastExpanded}
        className="mb-3 mt-2 flex w-full items-center justify-between gap-3 rounded-2xl py-1 text-start"
      >
        <span className="flex items-center gap-2">
          <span className={ui.sectionTitle}>{t('patient.appointments.pastTitle')}</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-600">
            {formatLocaleDigits(pastAppointments.length, i18n.language)}
          </span>
        </span>
        {isPastExpanded ? (
          <ChevronUp className="h-5 w-5 text-slate-500" />
        ) : (
          <ChevronDown className="h-5 w-5 text-slate-500" />
        )}
      </button>
      {isPastExpanded ? (
        pastAppointments.length === 0 ? (
          <div className={`${ui.cardDashed} text-center text-sm text-slate-500`}>{t('patient.appointments.noPastBody')}</div>
        ) : (
          <div className="space-y-3">{pastAppointments.map(renderAppointmentCard)}</div>
        )
      ) : null}
    </section>
  );

  // The value is what the component compares against, so it stays English. Only the label is translated.
  const CANCEL_REASONS = [
    { value: 'Schedule conflict', labelKey: 'patient.appointments.cancelReasonScheduleConflict' },
    { value: 'Feeling better', labelKey: 'patient.appointments.cancelReasonFeelingBetter' },
    { value: 'Found another doctor', labelKey: 'patient.appointments.cancelReasonFoundAnotherDoctor' },
    { value: 'Personal reasons', labelKey: 'patient.appointments.cancelReasonPersonalReasons' },
    { value: 'Other', labelKey: 'patient.appointments.cancelReasonOther' },
  ] as const;

  const renderCancelModal = () => {
    if (!showCancelModal || !cancellingAppointmentId) return null;

    const appointment = appointments.find((a) => a.id === cancellingAppointmentId);
    if (!appointment) return null;

    const doctorProfile = doctorProfileById.get(appointment.doctor_id);
    const doctorName = doctorProfile?.fullName ?? t('shared.doctor');
    const appointmentDate = new Date(appointment.scheduled_at);
    const isBusy = busyAppointmentId === cancellingAppointmentId;
    const canConfirm =
      cancelReason !== '' &&
      (cancelReason !== 'Other' || cancelCustomReason.trim() !== '');

    return createPortal(
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sheet-backdrop"
        onClick={resetCancelModal}
      >
        <div
          className="bg-white rounded-3xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto sheet-panel"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-red-500" />
              <h2 className="text-[17px] font-bold text-gray-900">{t('patient.appointments.cancelModalTitle')}</h2>
            </div>
            <button
              type="button"
              onClick={resetCancelModal}
              aria-label={t('patient.appointments.cancelModalClose')}
              className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
            >
              <X className="h-5 w-5 text-gray-500" />
            </button>
          </div>

          <div className="space-y-5 p-5">
            <div className="rounded-[14px] border border-slate-200 bg-slate-50 px-3.5 py-3">
              <p className="font-semibold text-slate-900">{doctorName}</p>
              <p className="text-sm text-slate-600 mt-1">
                {appointmentDate.toLocaleDateString(
                  locale,
                  dtOpts({ month: 'long', day: windowDay, year: 'numeric' })
                )}
                {' · '}
                {appointmentDate.toLocaleTimeString(
                  locale,
                  dtOpts({ hour: 'numeric', minute: '2-digit' })
                )}
              </p>
            </div>

            <div>
              <p className="text-sm font-semibold text-gray-900 mb-3">
                {t('patient.appointments.cancelReasonLabel')}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CANCEL_REASONS.map((reason) => (
                  <button
                    key={reason.value}
                    type="button"
                    onClick={() => setCancelReason(reason.value)}
                    className={`min-h-[44px] rounded-[14px] border px-3 py-2 text-start text-sm font-semibold transition-colors ${
                      cancelReason === reason.value
                        ? 'border-teal-500 bg-teal-50 text-teal-700'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-teal-300 hover:bg-teal-50/40'
                    }`}
                  >
                    {t(reason.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            {cancelReason === 'Other' ? (
              <textarea
                value={cancelCustomReason}
                onChange={(e) => setCancelCustomReason(e.target.value)}
                placeholder={t('patient.appointments.cancelReasonOtherPlaceholder')}
                required
                rows={3}
                className={ui.textarea}
              />
            ) : cancelReason !== '' ? (
              <textarea
                value={cancelCustomReason}
                onChange={(e) => setCancelCustomReason(e.target.value)}
                placeholder={t('patient.appointments.cancelReasonDetailsPlaceholder')}
                rows={3}
                className={ui.textarea}
              />
            ) : null}

            <div className="flex items-start gap-2 rounded-[14px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('patient.appointments.cancelFeeWarning')}</span>
            </div>
          </div>

          {/* Stacked because the labels were cramped side by side on a phone, and a full-width target makes a mis-tap onto the destructive Confirm button less likely. */}
          <div className="flex flex-col gap-3 px-5 pb-5 sm:flex-row">
            <button
              type="button"
              onClick={resetCancelModal}
              className={`${ui.btnSecondary} w-full sm:flex-1`}
            >
              {t('patient.appointments.cancelKeepAppointment')}
            </button>
            <button
              type="button"
              disabled={!canConfirm || isBusy}
              onClick={async () => {
                const details = cancelCustomReason.trim();
                const reason = cancelReason === 'Other'
                  ? details
                  : details !== ''
                    ? `${cancelReason}: ${details}`
                    : cancelReason;
                await handleCancelAppointment(cancellingAppointmentId, reason);
                resetCancelModal();
              }}
              className={`${ui.btnDangerSolid} w-full sm:flex-1`}
            >
              {isBusy ? (
                <>
                  <span className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  {t('patient.appointments.cancelling')}
                </>
              ) : (
                t('patient.appointments.cancelConfirm')
              )}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const renderDirectionsModal = () => {
    if (!showDirectionsModal || !directionsAppointmentId) return null;
    const directionsAppointment = appointments.find((a) => a.id === directionsAppointmentId);
    const directionsDoctor = directionsAppointment ? doctorProfileById.get(directionsAppointment.doctor_id) : undefined;
    return (
      <DirectionsSheet
        placeName={directionsDoctor?.fullName ?? directionsDoctor?.city ?? t('shared.clinicPending')}
        address={[directionsDoctor?.address, directionsDoctor?.city].filter(Boolean).join(', ')}
        onClose={resetDirectionsModal}
      />
    );
  };

  const renderCalendarModal = () => {
    if (!showCalendarModal || !calendarAppointmentId) return null;
    const appointment = appointments.find((a) => a.id === calendarAppointmentId);
    if (!appointment) return null;
    const doctorProfile = doctorProfileById.get(appointment.doctor_id);
    const location = [doctorProfile?.city ?? t('shared.clinicPending'), doctorProfile?.address ?? '']
      .filter(Boolean)
      .join(', ');
    return (
      <AddToCalendarSheet
        appointment={appointment}
        doctorName={doctorProfile?.fullName ?? t('shared.doctor')}
        location={location}
        onClose={resetCalendarModal}
      />
    );
  };

  const renderIntakeModal = () => {
    if (!showIntakeModal || !intakeAppointmentId) return null;

    const appointment = appointments.find((a) => a.id === intakeAppointmentId);
    if (!appointment) return null;

    const doctorProfile = doctorProfileById.get(appointment.doctor_id);
    const doctorName = doctorProfile?.fullName ?? t('shared.doctor');
    const preVisitAssessment = preVisitAssessmentByAppointmentId.get(appointment.id);
    const appointmentDate = new Date(appointment.scheduled_at);
    const isTeleconsult = appointment.type === 'virtual';
    const isAssessmentDone =
      preVisitAssessment?.status === 'completed' || preVisitAssessment?.status === 'reviewed';

    const closeIntakeModal = () => {
      setShowIntakeModal(false);
      setIntakeAppointmentId(null);
    };

    return createPortal(
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sheet-backdrop"
        onClick={closeIntakeModal}
      >
        <div
          className="bg-white rounded-3xl shadow-xl w-full max-w-lg sheet-panel"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-3">
              <ClipboardList className="h-5 w-5 text-teal-600" />
              <h2 className="text-[17px] font-bold text-gray-900">{t('patient.preVisit.windowTitle')}</h2>
            </div>
            <button
              type="button"
              onClick={closeIntakeModal}
              aria-label={t('shared.close')}
              className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
            >
              <X className="h-5 w-5 text-gray-500" />
            </button>
          </div>

          <div className="space-y-5 p-5">
            <div className="flex gap-4 rounded-[14px] border border-slate-200 bg-slate-50 px-3.5 py-3">
              <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-500 to-teal-600 text-white font-semibold text-lg">
                {doctorProfile ? getDoctorInitials(doctorName) : <User className="h-6 w-6" />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-900">{doctorName}</p>
                <p className="text-sm text-slate-600">{doctorProfile?.specialty ? specialtyLabel(t, i18n.language, doctorProfile.specialty) : t('shared.careVisit')}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700">
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-teal-600" />
                    {appointmentDate.toLocaleDateString(locale, dtOpts({ month: 'short', day: windowDay, year: 'numeric' }))}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-teal-600" />
                    {appointmentDate.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }))}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[13px] font-semibold ${isTeleconsult ? 'border-violet-300 bg-violet-100 text-violet-700' : 'border-teal-300 bg-teal-100 text-teal-700'}`}>
                    {isTeleconsult ? <Video className="h-3 w-3" /> : null}
                    {isTeleconsult ? t('patient.appointments.filterTeleconsult') : t('patient.appointments.filterInPerson')}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-base font-bold text-gray-900">{t('patient.appointments.reason')}</h3>
              <div className="rounded-[14px] border border-teal-200 bg-teal-50 px-3.5 py-3 text-sm text-teal-900">
                {appointment.chief_complaint ? <bdi>{patientVisitReasonLine(t, i18n.language, appointment.chief_complaint)}</bdi> : <span className="text-teal-500 italic">{t('patient.preVisit.windowNoReason')}</span>}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-base font-bold text-gray-900">{t('patient.book.notesLabel')}</h3>
              <div className="rounded-[14px] border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-700">
                {appointment.notes
                  ? <bdi className="whitespace-pre-wrap">{appointment.notes}</bdi>
                  : <span className="text-slate-400 italic">{t('patient.preVisit.windowNoNotes')}</span>}
              </div>
            </div>

            {preVisitAssessment ? (
              <div>
                <h3 className="mb-2 text-base font-bold text-gray-900">{t('patient.preVisit.windowSection')}</h3>
                <div className="space-y-3 rounded-[14px] border border-slate-200 bg-white px-3.5 py-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="h-4 w-4 text-teal-600" />
                    <span className="text-sm font-medium text-gray-700">
                      {t('patient.appointments.preVisitPrefix')}{' '}
                      {patientPreVisitStatusLabel(t, preVisitAssessment.status)}
                    </span>
                  </div>
                  {isAssessmentDone ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm text-green-700">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        {t('patient.preVisit.windowDone')}
                      </div>
                      {isUpcoming(appointment) ? (
                        <button
                          type="button"
                          onClick={() => { navigate(`/patient/pre-visit/${preVisitAssessment.id}`); closeIntakeModal(); }}
                          className={ui.btnSmallSecondary}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          {t('patient.preVisit.windowEdit')}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm text-amber-700">
                        <AlertCircle className="h-4 w-4 text-amber-500" />
                        {t('patient.preVisit.windowNotDone')}
                      </div>
                      <button
                        type="button"
                        onClick={() => { navigate(`/patient/pre-visit/${preVisitAssessment.id}`); closeIntakeModal(); }}
                        className={ui.btnSmallPrimary}
                      >
                        {t('patient.preVisit.windowComplete')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex gap-3 px-5 pb-5">
            <button
              type="button"
              onClick={closeIntakeModal}
              className={`${ui.btnSecondary} flex-1`}
            >
              {t('shared.close')}
            </button>
            <button
              type="button"
              onClick={() => { navigate(`/patient/messages?doctor=${appointment.doctor_id}`); closeIntakeModal(); }}
              className={`${ui.btnPrimary} flex-1`}
            >
              <MessageSquare className="h-4 w-4" />
              {t('patient.messages.messageDoctor')}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const showSuccessBanner = searchParams.get('booked') === '1';
  const showRescheduledBanner = searchParams.get('rescheduled') === '1';
  const showPreVisitCompletedBanner = searchParams.get('previsit') === 'completed';

  useEffect(() => {
    if (!showSuccessBanner && !showRescheduledBanner && !showPreVisitCompletedBanner) return;
    const timer = setTimeout(() => {
      navigate('/patient/appointments', { replace: true });
    }, 5000);
    return () => clearTimeout(timer);
  }, [showSuccessBanner, showRescheduledBanner, showPreVisitCompletedBanner, navigate]);

  // Grey boxes only until the first full answer (appointments plus their doctors' names) is in. Before, the page showed
  // the list, went back to grey boxes while the doctors' names loaded, then showed the list again (a flicker).
  const firstLoadReady =
    !loading &&
    (appointmentsData !== null || Boolean(error)) &&
    !doctorProfilesLoading &&
    (doctorProfilesData?.key === doctorIds.join(',') || Boolean(doctorProfilesError));
  const [hasShownPage, setHasShownPage] = useState(false);
  useEffect(() => {
    if (firstLoadReady) setHasShownPage(true);
  }, [firstLoadReady]);
  const isLoadingPage = !hasShownPage && !firstLoadReady;
  const totalFilteredEmpty =
    !isLoadingPage &&
    upcomingAppointments.length === 0 &&
    cancelledAppointments.length === 0 &&
    pastAppointments.length === 0;
  const hasAnyAppointments = appointments.length > 0;
  // The Book button always sits at the top right, so it is in the same place every time.
  const showHeaderBook = true;

  const sectionHeading = (title: string, count: number) => (
    <div className="mb-3 mt-2 flex items-center gap-2">
      <h2 className={ui.sectionTitle}>{title}</h2>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-600">
        {formatLocaleDigits(count, i18n.language)}
      </span>
    </div>
  );

  const banner = (text: string) => (
    <div className="mb-3 flex items-center gap-2.5 rounded-[14px] border border-emerald-100 bg-[#ECFDF5] px-3.5 py-3 text-sm font-medium text-[#047857]">
      <CheckCircle className="h-5 w-5 shrink-0" />
      {text}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-6xl pb-6 lg:pb-24">
      <div className="flex items-center justify-between gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        <div className="min-w-0">
          <h1 className={ui.pageTitle}>{t('patient.appointments.title')}</h1>
          {bookingSheet}
          <p className={ui.pageSubtitle}>{t('patient.appointments.subtitle')}</p>
        </div>
        {showHeaderBook ? (
          <button
            type="button"
            onClick={startBooking}
            className={`${ui.btnPrimary} hidden shrink-0 sm:inline-flex lg:w-full`}
          >
            <Plus className="h-5 w-5" />
            {t('patient.appointments.book')}
          </button>
        ) : null}
      </div>
      {showHeaderBook ? (
        <button
          type="button"
          onClick={startBooking}
          className={`${ui.btnPrimary} mt-4 w-full sm:hidden`}
        >
          <Plus className="h-5 w-5" />
          {t('patient.appointments.book')}
        </button>
      ) : null}

      {nextTeleconsult ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[20px] bg-gradient-to-br from-[#0F766E] to-[#134E4A] p-4 text-white shadow-[0_10px_24px_-12px_rgba(15,118,110,0.7)]">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-white/15">
            <Video className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              {t('patient.appointments.teleconsultBannerTitle', {
                doctor: doctorProfileById.get(nextTeleconsult.doctor_id)?.fullName ?? t('shared.doctor'),
              })}
            </p>
            <p className="text-sm text-teal-100">
              {t('patient.appointments.teleconsultBannerStartsIn', { time: teleconsultCountdown })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/patient/telemedicine/${nextTeleconsult.id}`)}
            className="min-h-[44px] w-full rounded-[14px] bg-white px-4 text-sm font-semibold text-teal-800 transition hover:bg-teal-50 sm:w-auto"
          >
            {t('patient.appointments.joinWaitingRoom')}
          </button>
        </div>
      ) : null}

      <div className="mt-4 md:mt-[18px]">
        {showSuccessBanner ? banner(t('patient.appointments.bannerBooked')) : null}
        {showRescheduledBanner ? banner(t('patient.appointments.bannerRescheduled')) : null}
        {showPreVisitCompletedBanner ? banner(t('patient.appointments.bannerPreVisit')) : null}

        {feedback ? (
          <div
            role="alert"
            className={`mb-3 rounded-[14px] border px-3.5 py-3 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-100 bg-[#ECFDF5] text-[#047857]'
                : 'border-red-100 bg-[#FEF3F2] text-[#B42318]'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}

        {error || doctorProfilesError ? (
          <div className="mb-4 rounded-[14px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800" role="alert">
            <p>{t('patient.appointments.loadError')}</p>
            <button type="button" onClick={() => void refetch()} className="mt-2 font-semibold text-amber-900 underline">
              {t('patientUi.tryAgain', { defaultValue: 'Try again' })}
            </button>
          </div>
        ) : null}

        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <div className="min-w-0">
        <div className="mb-4">
          {renderTabs()}
          {renderSearchRow()}
        </div>

        {isLoadingPage ? (
          <div className="min-h-[24rem] space-y-4">
            <Skeleton className="h-56 w-full rounded-[20px]" />
            <Skeleton className="h-56 w-full rounded-[20px]" />
          </div>
        ) : !hasAnyAppointments ? (
          <div className={`${ui.card} overflow-hidden !p-0`}>
            <div className="grid justify-items-center gap-2 bg-gradient-to-b from-[#ECFDF9] to-white px-6 pb-6 pt-10 text-center">
              <span className="cx-home-art mb-1">
                <AppArt name="cal" size={64} />
              </span>
              <h2 className="text-[17px] font-bold text-slate-900">
                {t('patientUi.appointments.firstBookingTitle', { defaultValue: 'Get started with your first booking' })}
              </h2>
              <p className="max-w-md text-sm text-slate-500">
                {t('patientUi.appointments.firstBookingBody', {
                  defaultValue: 'It takes about a minute. Here is how it works.',
                })}
              </p>
            </div>
            <div className="grid gap-3 border-t border-slate-100 px-5 py-5 sm:grid-cols-3">
              {[
                { icon: 'stethoscope' as const, text: t('patientUi.appointments.howStep1', { defaultValue: 'Choose the kind of doctor you need' }) },
                { icon: 'calendar' as const, text: t('patientUi.appointments.howStep2', { defaultValue: 'Pick a day and time that suits you' }) },
                { icon: 'note' as const, text: t('patientUi.appointments.howStep3', { defaultValue: 'Your visit shows here with reminders and directions' }) },
              ].map((item, index) => (
                <div key={item.icon} className="flex items-start gap-3">
                  <ToneIcon name={item.icon} hue="teal" size={40} />
                  <p className="text-sm text-slate-600">
                    <b className="block text-[13px] font-semibold text-teal-700">
                      {t('patientUi.appointments.stepLabel', {
                        value: formatLocaleDigits(index + 1, i18n.language),
                        defaultValue: 'Step {{value}}',
                      })}
                    </b>
                    {item.text}
                  </p>
                </div>
              ))}
            </div>
            <div className="border-t border-slate-100 px-5 py-3.5 text-center">
              <button
                type="button"
                onClick={startBooking}
                className={`${ui.link} inline-flex items-center gap-1`}
              >
                {t('patientUi.appointments.startFirstBooking', { defaultValue: 'Start booking' })}
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </button>
            </div>
          </div>
        ) : totalFilteredEmpty ? (
          <EmptyBox
            icon="search"
            tone="teal"
            title={t('patient.appointments.noResultsFilters')}
            body={t('patient.appointments.noResultsFiltersSub')}
            action={
              <button type="button" onClick={clearAllFilters} className={ui.btnSmallSecondary}>
                {t('patient.appointments.clearFilters')}
              </button>
            }
          />
        ) : (
          <div className="space-y-6">
            {statusFilter !== 'completed' && statusFilter !== 'cancelled' && !isDateRangeInPast ? (
              <section>
                {sectionHeading(t('patient.appointments.upcomingTitle'), upcomingAppointments.length)}
                {upcomingAppointments.length === 0 ? (
                  <div className={`${ui.cardDashed} grid justify-items-center gap-1 px-4 py-6 text-center`}>
                    <span className="cx-home-art mb-1">
                      <AppArt name="cal" size={56} />
                    </span>
                    <p className="font-semibold text-slate-900">{t('patient.appointments.noUpcomingTitle')}</p>
                    <p className="text-sm text-slate-500">{t('patient.appointments.noUpcomingBody')}</p>
                  </div>
                ) : (
                  <div className="space-y-3">{upcomingAppointments.map(renderAppointmentCard)}</div>
                )}
              </section>
            ) : null}

            {statusFilter !== 'upcoming' && statusFilter !== 'completed' && cancelledAppointments.length > 0 ? (
              <section>
                {sectionHeading(t('patient.appointments.filterCancelled'), cancelledAppointments.length)}
                <div className="space-y-3">{cancelledAppointments.map(renderAppointmentCard)}</div>
              </section>
            ) : null}

            {statusFilter !== 'upcoming' && statusFilter !== 'cancelled' && !isDateRangeInFuture ? (
              statusFilter === 'completed' || isDateRangeInPast ? (
                <section>
                  {sectionHeading(t('patient.appointments.filterCompleted'), pastAppointments.length)}
                  {pastAppointments.length === 0 ? (
                    <div className={`${ui.cardDashed} text-center text-sm text-slate-500`}>
                      {t('patient.appointments.noPastBody')}
                    </div>
                  ) : (
                    <div className="space-y-3">{pastAppointments.map(renderAppointmentCard)}</div>
                  )}
                </section>
              ) : (
                renderPastTable()
              )
            ) : null}
          </div>
        )}
        </div>
        {renderFilterPanel()}
        </div>
      </div>

      {renderFilterSheet()}
      {renderCancelModal()}
      {renderDirectionsModal()}
      {renderIntakeModal()}
      {renderCalendarModal()}
    </div>
  );
};
