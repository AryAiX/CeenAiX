import React, { useEffect, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Calendar, Check, ChevronLeft, ChevronRight, Clock, Lock, MapPin, Plus, Search, Video, X } from 'lucide-react';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { CalendarLegendDot, CalendarLegendToday, MonthCalendar } from '../../components/patient-ui/MonthCalendar';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { appointmentUi as ui } from '../../components/patient-ui/ui';
import { InitialsAvatar } from '../../components/patient-ui/ui-parts';
import { EmptyBox } from '../../components/patient-ui/SectionParts';
import { Skeleton } from '../../components/Skeleton';
import {
  prefetchPatientAppointmentDetail,
  useBookableDoctors,
  useDoctorBookingAvailability,
  useQuery,
  useSpecializations,
} from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { clearBookingDraft, readBookingDraft, writeBookingDraft, type BookingDraft } from '../../lib/booking-draft';
import { generateAvailableTimeSlots, type AvailableTimeSlot } from '../../lib/appointment-booking';
import { fetchAppointmentPriceQuote, priceReasonForPatientBooking } from '../../lib/appointment-price';
import { finishSavedBooking } from '../../lib/booking-after-save';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { supabase } from '../../lib/supabase';
import {
  dateTimeFormatWithNumerals,
  formatLocaleCurrency,
  formatLocaleDigits,
  resolveLocale,
} from '../../lib/i18n-ui';
import { patientSlotTakenKey } from '../../lib/doctor-booking';

const getMonthDays = (date: Date) => {
  const year = date.getFullYear();
  const month = date.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const daysInMonth = lastDay.getDate();
  const startingDayOfWeek = firstDay.getDay();
  const days: Array<Date | null> = [];

  for (let index = 0; index < startingDayOfWeek; index += 1) {
    days.push(null);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    days.push(new Date(year, month, day));
  }

  return days;
};

const isPastDate = (date: Date) => {
  const today = new Date();
  const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return date < currentDay;
};

type BookingStep = 1 | 2 | 3 | 4 | 5;

// Everyday names for the specialties most people look for. Only the ones that exist in the data are shown.
const FEATURED_SPECIALTIES: Array<{ slug: string; label: string; labelKey: string; icon: ToneIconName }> = [
  { slug: 'general-practice', label: 'General doctor (GP)', labelKey: 'patientUi.book.featured.gp', icon: 'stethoscope' },
  { slug: 'family-medicine', label: 'Family doctor', labelKey: 'patientUi.book.featured.family', icon: 'stethoscope' },
  { slug: 'pediatrics', label: "Children's doctor", labelKey: 'patientUi.book.featured.children', icon: 'stethoscope' },
  { slug: 'dermatology', label: 'Skin, hair and nails', labelKey: 'patientUi.book.featured.skin', icon: 'stethoscope' },
  { slug: 'cardiology', label: 'Heart', labelKey: 'patientUi.book.featured.heart', icon: 'heart' },
  { slug: 'obstetrics-and-gynecology', label: "Women's health", labelKey: 'patientUi.book.featured.women', icon: 'stethoscope' },
  { slug: 'orthopedic-surgery', label: 'Bones and joints', labelKey: 'patientUi.book.featured.bones', icon: 'stethoscope' },
  { slug: 'otolaryngology', label: 'Ear, nose and throat', labelKey: 'patientUi.book.featured.ent', icon: 'stethoscope' },
  { slug: 'ophthalmology', label: 'Eyes', labelKey: 'patientUi.book.featured.eyes', icon: 'stethoscope' },
  { slug: 'dentistry', label: 'Teeth', labelKey: 'patientUi.book.featured.teeth', icon: 'stethoscope' },
  { slug: 'psychiatry', label: 'Mental health', labelKey: 'patientUi.book.featured.mental', icon: 'stethoscope' },
];

// The saved value stays English (the price check looks for "Follow-up Visit"); only the label is translated.
const REASON_CHIPS: ReadonlyArray<{ value: string; labelKey: string; icon: ToneIconName; hue: ToneHue }> = [
  { value: 'Check-up', labelKey: 'patientUi.book.reasons.checkup', icon: 'stethoscope', hue: 'teal' },
  { value: 'Follow-up Visit', labelKey: 'patientUi.book.reasons.followUp', icon: 'calendar', hue: 'sky' },
  { value: 'New symptom', labelKey: 'patientUi.book.reasons.newSymptom', icon: 'pulse', hue: 'amber' },
  { value: 'Prescription refill', labelKey: 'patientUi.book.reasons.refill', icon: 'pill', hue: 'violet' },
];

// The reason is saved as one line of text: picked tiles first, then anything typed, joined by commas.
const splitReason = (reason: string) => {
  const parts = reason.split(',').map((part) => part.trim()).filter(Boolean);
  const picked = REASON_CHIPS.filter((chip) => parts.includes(chip.value)).map((chip) => chip.value);
  const extra = parts.filter((part) => !REASON_CHIPS.some((chip) => chip.value === part)).join(', ');
  return { picked, extra };
};
const joinReason = (picked: string[], extra: string) =>
  [...REASON_CHIPS.filter((chip) => picked.includes(chip.value)).map((chip) => chip.value), extra.trim()]
    .filter(Boolean)
    .join(', ');

interface RescheduleAppointment {
  id: string;
  doctor_id: string;
  scheduled_at: string;
  duration_minutes: number;
  chief_complaint: string | null;
  notes: string | null;
  status: string;
}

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

export const BookAppointment: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t, i18n } = useTranslation('common');
  const locale = resolveLocale(i18n.language);
  const dtOpts = (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(i18n.language, options);
  const { user } = useAuth();
  const rescheduleAppointmentId = searchParams.get('reschedule');
  const requestedDoctorId = searchParams.get('doctor');
  const requestSource = searchParams.get('source');
  const isRescheduling = Boolean(rescheduleAppointmentId);
  const {
    data: doctorsData,
    loading: doctorsLoading,
    error: doctorsError,
  } = useBookableDoctors();
  const doctors = useMemo(() => doctorsData ?? [], [doctorsData]);
  const {
    data: specializationOptionsData,
    loading: specializationsLoading,
    error: specializationsError,
  } = useSpecializations();
  const specializationOptions = useMemo(
    () => specializationOptionsData ?? [],
    [specializationOptionsData]
  );

  const [draft] = useState<BookingDraft | null>(() => {
    if (rescheduleAppointmentId || requestedDoctorId) return null;
    const saved = readBookingDraft();
    return saved && saved.userId === (user?.id ?? null) ? saved : null;
  });
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(draft?.selectedDoctorId ?? null);
  const [selectedDate, setSelectedDate] = useState<Date | null>(() =>
    draft?.selectedDate ? new Date(draft.selectedDate) : null
  );
  const [selectedSlotIso, setSelectedSlotIso] = useState<string | null>(draft?.selectedSlotIso ?? null);
  const [currentMonth, setCurrentMonth] = useState(() =>
    draft?.selectedDate ? new Date(draft.selectedDate) : new Date()
  );
  const [searchTerm, setSearchTerm] = useState(draft?.searchTerm ?? '');
  const [selectedSpecializationIds, setSelectedSpecializationIds] = useState<string[]>(
    draft?.selectedSpecializationIds ?? []
  );
  const [chiefComplaint, setChiefComplaint] = useState(draft?.chiefComplaint ?? '');
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [didInitializeReschedule, setDidInitializeReschedule] = useState(false);
  const [didInitializeAiPrefill, setDidInitializeAiPrefill] = useState(false);
  const [appointmentType, setAppointmentType] = useState<'in_person' | 'virtual'>(
    draft?.appointmentType ?? 'in_person'
  );
  const [step, setStep] = useState<BookingStep>(() =>
    rescheduleAppointmentId || requestedDoctorId ? 3 : ((draft?.step as BookingStep | undefined) ?? 1)
  );

  // Keep the booking in progress as the patient goes (new bookings only).
  useEffect(() => {
    if (rescheduleAppointmentId || requestedDoctorId) return;
    const draftDoctor = selectedDoctorId ? doctors.find((doctor) => doctor.userId === selectedDoctorId) : undefined;
    writeBookingDraft({
      userId: user?.id ?? null,
      step,
      selectedDoctorId,
      doctorName: draftDoctor?.fullName ?? null,
      doctorSpecialty: draftDoctor?.specialty ?? null,
      selectedDate: selectedDate ? selectedDate.toISOString() : null,
      selectedSlotIso,
      searchTerm,
      selectedSpecializationIds,
      chiefComplaint,
      notes,
      appointmentType,
    });
  }, [
    appointmentType,
    chiefComplaint,
    doctors,
    notes,
    requestedDoctorId,
    rescheduleAppointmentId,
    searchTerm,
    selectedDate,
    selectedDoctorId,
    selectedSlotIso,
    selectedSpecializationIds,
    step,
    user?.id,
  ]);
  const [showAllSpecialties, setShowAllSpecialties] = useState(false);
  const [showMonthSheet, setShowMonthSheet] = useState(false);
  const [reasonExtraDraft, setReasonExtraDraft] = useState<string | null>(null);
  const [reasonOtherOpen, setReasonOtherOpen] = useState<boolean | null>(null);
  // Reschedule is one screen (rezhina 2026-12-09): the reason shows as one line until Change opens the tiles.
  const [reasonEditorOpen, setReasonEditorOpen] = useState(false);
  const [showCancelWarning, setShowCancelWarning] = useState(false);

  const isDoctorSelectionLocked = useMemo(
    () =>
      !isRescheduling &&
      requestSource === 'message' &&
      Boolean(requestedDoctorId) &&
      doctors.some((doctor) => doctor.userId === requestedDoctorId),
    [doctors, isRescheduling, requestSource, requestedDoctorId]
  );

  const {
    data: rescheduleAppointment,
    loading: rescheduleLoading,
    error: rescheduleError,
  } = useQuery<RescheduleAppointment | null>(
    async () => {
      if (!rescheduleAppointmentId || !user) {
        return null;
      }

      const { data, error } = await supabase
        .from('appointments')
        .select('id, doctor_id, scheduled_at, duration_minutes, chief_complaint, notes, status')
        .eq('id', rescheduleAppointmentId)
        .eq('patient_id', user.id)
        .eq('is_deleted', false)
        .maybeSingle();

      if (error) {
        throw error;
      }

      return data;
    },
    [rescheduleAppointmentId ?? '', user?.id ?? '']
  );

  // Only a doctor the patient actually asked for is pre-selected, such as arriving
  // from a care team card. Landing on the page with no doctor in mind leaves the
  // choice open, because the slots panel already handles that.
  useEffect(() => {
    if (isRescheduling) {
      return;
    }

    if (selectedDoctorId || doctors.length === 0) {
      return;
    }

    if (requestedDoctorId && doctors.some((doctor) => doctor.userId === requestedDoctorId)) {
      setSelectedDoctorId(requestedDoctorId);
    }
  }, [doctors, isRescheduling, requestedDoctorId, selectedDoctorId]);

  useEffect(() => {
    if (isRescheduling || didInitializeAiPrefill) {
      return;
    }

    const requestedSpecializationId = searchParams.get('specialization');
    const requestedReason = searchParams.get('reason');
    const requestedNotes = searchParams.get('notes');

    if (requestedSpecializationId && specializationsLoading) {
      return;
    }

    if (
      requestedSpecializationId &&
      specializationOptions.some((specialization) => specialization.id === requestedSpecializationId)
    ) {
      setSelectedSpecializationIds([requestedSpecializationId]);
    }

    if (requestedReason && !chiefComplaint.trim()) {
      setChiefComplaint(requestedReason);
    }

    if (requestedNotes && !notes.trim()) {
      setNotes(requestedNotes);
    }

    setDidInitializeAiPrefill(true);
  }, [
    chiefComplaint,
    didInitializeAiPrefill,
    isRescheduling,
    notes,
    requestedDoctorId,
    searchParams,
    specializationsLoading,
    specializationOptions,
  ]);

  useEffect(() => {
    if (!isRescheduling || !rescheduleAppointment || didInitializeReschedule) {
      return;
    }

    const scheduledDate = new Date(rescheduleAppointment.scheduled_at);
    setSelectedDoctorId(rescheduleAppointment.doctor_id);
    setSelectedDate(scheduledDate);
    setCurrentMonth(new Date(scheduledDate.getFullYear(), scheduledDate.getMonth(), 1));
    setChiefComplaint(rescheduleAppointment.chief_complaint ?? '');
    setNotes(rescheduleAppointment.notes ?? '');
    setDidInitializeReschedule(true);
  }, [didInitializeReschedule, isRescheduling, rescheduleAppointment]);

  const selectedDoctor = useMemo(
    () => doctors.find((doctor) => doctor.userId === selectedDoctorId) ?? null,
    [doctors, selectedDoctorId]
  );

  // CLN-05: the price shown here is the price the database saves on the appointment.
  const priceReason = priceReasonForPatientBooking(chiefComplaint);
  const { data: priceQuote, loading: priceLoading, error: priceError } = useQuery(
    async () =>
      selectedDoctor && !isRescheduling
        ? fetchAppointmentPriceQuote(supabase, { doctorId: selectedDoctor.userId, type: appointmentType, reason: priceReason })
        : null,
    [selectedDoctor?.userId, appointmentType, priceReason, isRescheduling]
  );
  const priceLabel = priceLoading
    ? null
    : priceError
      ? t('patient.book.priceUnavailable')
      : priceQuote?.amount != null
        ? formatLocaleCurrency(priceQuote.amount, i18n.language, priceQuote.currency)
        : t('patient.book.priceNotSet');

  const {
    data: availabilityData,
    loading: availabilityLoading,
    error: availabilityError,
  } = useDoctorBookingAvailability(selectedDoctorId);

  const filteredDoctors = useMemo(
    () =>
      doctors.filter((doctor) => {
        if (isDoctorSelectionLocked) {
          return doctor.userId === requestedDoctorId;
        }

        if (isRescheduling) {
          if (!rescheduleAppointment) {
            return false;
          }

          return doctor.userId === rescheduleAppointment.doctor_id;
        }

        const normalizedSearch = searchTerm.trim().toLowerCase();
        const matchesSearch =
          normalizedSearch.length === 0 ||
          doctor.fullName.toLowerCase().includes(normalizedSearch) ||
          (doctor.specialty ?? '').toLowerCase().includes(normalizedSearch) ||
          (doctor.city ?? '').toLowerCase().includes(normalizedSearch);

        const matchesSpecialty =
          selectedSpecializationIds.length === 0 ||
          selectedSpecializationIds.some((specializationId) =>
            doctor.specializationIds.includes(specializationId)
          );

        return matchesSearch && matchesSpecialty;
      }),
    [
      doctors,
      isDoctorSelectionLocked,
      isRescheduling,
      requestedDoctorId,
      rescheduleAppointment,
      searchTerm,
      selectedSpecializationIds,
    ]
  );

  useEffect(() => {
    if (!selectedDoctorId || doctorsLoading) {
      return;
    }

    if (filteredDoctors.some((doctor) => doctor.userId === selectedDoctorId)) {
      return;
    }

    // The chosen doctor has been filtered out, so the selection is cleared rather
    // than silently moving the booking to whoever is first.
    setSelectedDoctorId(null);
    setSelectedDate(null);
    setSelectedSlotIso(null);
  }, [doctorsLoading, filteredDoctors, selectedDoctorId]);

  const availableSlotsForSelectedDate = useMemo<AvailableTimeSlot[]>(() => {
    if (!selectedDate || !availabilityData) {
      return [];
    }

    return generateAvailableTimeSlots({
      date: selectedDate,
      availabilities: availabilityData.availabilities,
      blockedSlots: availabilityData.blockedSlots,
      appointments: availabilityData.upcomingAppointments,
      uiLanguage: i18n.language,
    });
  }, [availabilityData, i18n.language, selectedDate]);

  const selectedSlot =
    availableSlotsForSelectedDate.find((slot) => slot.iso === selectedSlotIso) ?? null;

  // A saved booking whose time is no longer free (or has passed) goes back to the time step.
  useEffect(() => {
    if (step < 4 || isRescheduling || availabilityLoading || !availabilityData) return;
    if (!selectedSlot) setStep(3);
  }, [availabilityData, availabilityLoading, isRescheduling, selectedSlot, step]);

  const monthDateAvailability = useMemo(() => {
    if (!availabilityData) {
      return new Map<string, number>();
    }

    return getMonthDays(currentMonth).reduce<Map<string, number>>((map, date) => {
      if (!date || isPastDate(date)) {
        return map;
      }

      const slots = generateAvailableTimeSlots({
        date,
        availabilities: availabilityData.availabilities,
        blockedSlots: availabilityData.blockedSlots,
        appointments: availabilityData.upcomingAppointments,
        uiLanguage: i18n.language,
      });

      map.set(date.toDateString(), slots.length);
      return map;
    }, new Map());
  }, [availabilityData, currentMonth, i18n.language]);

  const handleDoctorSelection = (doctorId: string) => {
    if (isRescheduling || isDoctorSelectionLocked) {
      return;
    }

    setSelectedDoctorId(doctorId);
    setSelectedDate(null);
    setSelectedSlotIso(null);
    setFeedback(null);
  };

  const handleDateSelection = (date: Date) => {
    setSelectedDate(date);
    setSelectedSlotIso(null);
    setFeedback(null);
  };

  const handleBooking = async () => {
    if (!user || !selectedDoctor || !selectedDate || !selectedSlot) {
      setFeedback({ type: 'error', message: t('patient.book.errPickSlot') });
      return;
    }

    if (isRescheduling && !rescheduleAppointment) {
      setFeedback({ type: 'error', message: t('patient.book.errRescheduleLoad') });
      return;
    }

    if (!chiefComplaint.trim()) {
      setFeedback({ type: 'error', message: t('patient.book.errReason') });
      return;
    }

    setFeedback(null);
    setIsSubmitting(true);
    const saveErrorMessage = () =>
      isRescheduling
        ? t('patientUi.book.rescheduleSaveError', { defaultValue: 'We could not move this appointment. Please try again.' })
        : t('patientUi.book.saveError', { defaultValue: 'We could not book this appointment. Please try again.' });

    try {
      const bookingResult = isRescheduling
        ? await supabase.rpc('reschedule_patient_appointment', {
            p_appointment_id: rescheduleAppointment?.id,
            p_scheduled_at: selectedSlot.iso,
            p_duration_minutes: selectedSlot.durationMinutes,
            p_chief_complaint: chiefComplaint.trim(),
            p_notes: notes.trim(),
          })
        : await (async () => {
            // CLN-05: the clinic the doctor is booked at (accepted or active link), as priced above
            const quote = await fetchAppointmentPriceQuote(supabase, {
              doctorId: selectedDoctor.userId,
              type: appointmentType,
              reason: priceReason,
            });
            const doctorFacilityId = quote?.facilityId ?? null;

            return supabase
              .from('appointments')
              .insert({
                patient_id: user.id,
                doctor_id: selectedDoctor.userId,
                facility_id: doctorFacilityId,
                type: appointmentType,
                status: 'scheduled',
                scheduled_at: selectedSlot.iso,
                duration_minutes: selectedSlot.durationMinutes,
                chief_complaint: chiefComplaint.trim(),
                notes: notes.trim() || null,
              })
              .select('id')
              .single();
          })()

      if (bookingResult.error) {
        // QA-544: a plain message for the patient; the raw error goes to the console only.
        console.error('[BookAppointment] save failed:', bookingResult.error);
        // QA-621: the database refuses a double booking; say so plainly so the patient picks another time.
        setFeedback({
          type: 'error',
          message: (() => {
            const takenKey = patientSlotTakenKey(bookingResult.error);
            return takenKey ? t(takenKey) : saveErrorMessage();
          })(),
        });
        return;
      }

      const appointmentId = isRescheduling
        ? rescheduleAppointment?.id ?? null
        : bookingResult.data?.id ?? null;

      // The notices, the pre-visit form lookup and loading the details page run side by side,
      // so "Booking…" is shorter and the details page opens without grey loading boxes.
      const notifyWork = async () => {
        if (appointmentId && !isRescheduling) {
          const appointmentActionUrl = `/patient/appointments/${appointmentId}`;
          await supabase.from('notifications').insert({
            user_id: user.id,
            type: 'appointment',
            title: 'Appointment confirmed!',
            body: `Your appointment with ${selectedDoctor.fullName} has been confirmed for ${new Date(selectedSlot.iso).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${new Date(selectedSlot.iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}.`,
            action_url: appointmentActionUrl,
          });

          // Notify clinic staff
          const { data: staffData } = await supabase
            .from('facility_staff')
            .select('facility_id')
            .eq('doctor_user_id', selectedDoctor.userId)
            .eq('is_active', true)
            .eq('invitation_status', 'accepted')
            .maybeSingle();

          if (staffData?.facility_id) {
            const apptDateStr = new Date(selectedSlot.iso).toLocaleDateString('en-AE', { weekday: 'short', month: 'short', day: 'numeric' });
            const apptTimeStr = new Date(selectedSlot.iso).toLocaleTimeString('en-AE', { hour: '2-digit', minute: '2-digit', hour12: false });
            await notifyClinicStaff(
              staffData.facility_id,
              'New Appointment Booked',
              `A patient has booked an appointment with ${selectedDoctor.fullName} on ${apptDateStr} at ${apptTimeStr}.`
            );
          }
        }

        if (appointmentId && isRescheduling) {
          const appointmentActionUrl = `/patient/appointments/${appointmentId}`;
          await supabase.from('notifications').insert({
            user_id: user.id,
            type: 'appointment',
            title: 'Appointment rescheduled!',
            body: `Your appointment with ${selectedDoctor.fullName} has been rescheduled to ${new Date(selectedSlot.iso).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${new Date(selectedSlot.iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}.`,
            action_url: appointmentActionUrl,
          });

          // Notify clinic staff
          const { data: rescheduleStaffData } = await supabase
            .from('facility_staff')
            .select('facility_id')
            .eq('doctor_user_id', selectedDoctor.userId)
            .eq('is_active', true)
            .eq('invitation_status', 'accepted')
            .maybeSingle();

          if (rescheduleStaffData?.facility_id) {
            const apptDateStr = new Date(selectedSlot.iso).toLocaleDateString('en-AE', { weekday: 'short', month: 'short', day: 'numeric' });
            const apptTimeStr = new Date(selectedSlot.iso).toLocaleTimeString('en-AE', { hour: '2-digit', minute: '2-digit', hour12: false });
            await notifyClinicStaff(
              rescheduleStaffData.facility_id,
              'Appointment Rescheduled',
              `A patient rescheduled their appointment with ${selectedDoctor.fullName} to ${apptDateStr} at ${apptTimeStr}.`
            );
          }
        }
      };
      // QA-543: the visit is saved; from here on nothing keeps the patient on this page (no second booking).
      const preVisitFormId = await finishSavedBooking({
        notify: notifyWork,
        findPreVisitForm: () =>
          appointmentId && !isRescheduling
            ? Promise.resolve(
                supabase
                  .from('appointment_pre_visit_assessments')
                  .select('id')
                  .eq('appointment_id', appointmentId)
                  .maybeSingle()
              )
            : Promise.resolve(null),
        prefetchVisit: () =>
          appointmentId ? prefetchPatientAppointmentDetail(user.id, appointmentId) : Promise.resolve(),
      });

      if (preVisitFormId) {
        clearBookingDraft();
        navigate(`/patient/pre-visit/${preVisitFormId}`, {
          replace: true,
        });
        return;
      }

      clearBookingDraft();
      navigate(
        appointmentId
          ? `/patient/appointments/${appointmentId}?${isRescheduling ? 'rescheduled=1' : 'booked=1'}`
          : `/patient/appointments?${isRescheduling ? 'rescheduled=1' : 'booked=1'}`,
        { replace: true }
      );
    } catch (error) {
      console.error('[BookAppointment] save failed:', error);
      setFeedback({ type: 'error', message: saveErrorMessage() });
    } finally {
      // Always release the submit lock — previously a throw between
      // setIsSubmitting(true) and the explicit setIsSubmitting(false) below
      // left the button perpetually disabled.
      setIsSubmitting(false);
    }
  };

  // ---------- Redesign: five short steps instead of one long form ----------
  const totalSteps = 5;
  const goToStep = (next: BookingStep) => {
    setStep(next);
    setFeedback(null);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const doctorFixed = isRescheduling || isDoctorSelectionLocked;
  const firstStep: BookingStep = doctorFixed ? 3 : 1;
  const hasDraft = Boolean(chiefComplaint.trim() || notes.trim() || selectedSlot);
  const leaveBooking = () => {
    if (hasDraft) {
      setShowCancelWarning(true);
    } else {
      clearBookingDraft();
      navigate('/patient/appointments');
    }
  };
  const goBack = () => {
    if (step <= firstStep) {
      leaveBooking();
      return;
    }
    goToStep((step - 1) as BookingStep);
  };

  const specializationById = useMemo(
    () => new Map(specializationOptions.map((option) => [option.id, option])),
    [specializationOptions]
  );
  const doctorCountBySpecialization = useMemo(() => {
    const counts = new Map<string, number>();
    for (const doctor of doctors) {
      for (const id of doctor.specializationIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [doctors]);
  /** Counts only mean something once the bookable-doctors list has loaded without an error. */
  const doctorCountsKnown = !doctorsLoading && !doctorsError && doctorsData != null;
  const featuredSpecializations = useMemo(
    () =>
      FEATURED_SPECIALTIES.map((featured) => {
        const option = specializationOptions.find((item) => item.slug === featured.slug);
        return option ? { ...featured, option } : null;
      }).filter((item): item is NonNullable<typeof item> => item !== null),
    [specializationOptions]
  );
  const everydayName = (slug: string) => {
    const featured = FEATURED_SPECIALTIES.find((item) => item.slug === slug);
    return featured ? t(featured.labelKey, { defaultValue: featured.label }) : null;
  };
  const normalizedSpecialtySearch = searchTerm.trim().toLowerCase();
  const allSpecializationsSorted = useMemo(
    () => [...specializationOptions].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)),
    [specializationOptions]
  );
  const visibleSpecializations = (showAllSpecialties || normalizedSpecialtySearch
    ? allSpecializationsSorted.map((option) => ({ slug: option.slug, label: option.name, labelKey: '', icon: 'stethoscope' as ToneIconName, option }))
    : featuredSpecializations
  )
    .filter((item) => {
      if (!normalizedSpecialtySearch) return true;
      const everyday = everydayName(item.option.slug) ?? '';
      return (
        item.option.name.toLowerCase().includes(normalizedSpecialtySearch) ||
        everyday.toLowerCase().includes(normalizedSpecialtySearch)
      );
    })
    // Kinds of doctor with bookable doctors first (same order as before); the ones with none go to the end, greyed out.
    .map((item, index) => ({ item, index, hasDoctors: !doctorCountsKnown || (doctorCountBySpecialization.get(item.option.id) ?? 0) > 0 }))
    .sort((a, b) => Number(b.hasDoctors) - Number(a.hasDoctors) || a.index - b.index)
    .map(({ item }) => item);
  const doctorCountLabel = (count: number) =>
    count === 1
      ? t('patientUi.book.doctorCountOne', { defaultValue: '1 doctor' })
      : t('patientUi.book.doctorCount', { value: formatLocaleDigits(count, i18n.language), defaultValue: '{{value}} doctors' });
  const toggleSpecialization = (id: string) =>
    setSelectedSpecializationIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
    );
  const gpOption = specializationOptions.find((option) => option.slug === 'general-practice') ?? null;

  // The next 14 days, each with how many free times the chosen doctor has.
  const dayStrip = useMemo(() => {
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return Array.from({ length: 14 }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const count = availabilityData
        ? generateAvailableTimeSlots({
            date,
            availabilities: availabilityData.availabilities,
            blockedSlots: availabilityData.blockedSlots,
            appointments: availabilityData.upcomingAppointments,
            uiLanguage: i18n.language,
          }).length
        : 0;
      return { date, count };
    });
  }, [availabilityData, i18n.language]);

  // Open step 3 on the first day that has free times, so the patient sees times straight away.
  useEffect(() => {
    if (step !== 3 || selectedDate || availabilityLoading || !availabilityData) return;
    const firstOpen = dayStrip.find(({ count }) => count > 0);
    if (firstOpen) setSelectedDate(firstOpen.date);
  }, [availabilityData, availabilityLoading, dayStrip, selectedDate, step]);

  // Times are still on their way: loading (or still the previous doctor's), or loaded with an open day that is
  // about to be picked by itself.
  const availabilityPending =
    availabilityLoading || (Boolean(availabilityData) && (availabilityData?.doctorId ?? null) !== (selectedDoctorId ?? null));
  const timesLoading =
    availabilityPending ||
    (!selectedDate && !availabilityError && (!availabilityData || dayStrip.some(({ count }) => count > 0)));

  const slotGroups = useMemo(() => {
    const groups: Array<{ key: 'morning' | 'afternoon' | 'evening'; label: string; slots: AvailableTimeSlot[] }> = [
      { key: 'morning', label: t('patientUi.book.morning', { defaultValue: 'Morning' }), slots: [] },
      { key: 'afternoon', label: t('patientUi.book.afternoon', { defaultValue: 'Afternoon' }), slots: [] },
      { key: 'evening', label: t('patientUi.book.evening', { defaultValue: 'Evening' }), slots: [] },
    ];
    for (const slot of availableSlotsForSelectedDate) {
      const hour = new Date(slot.iso).getHours();
      groups[hour < 12 ? 0 : hour < 17 ? 1 : 2].slots.push(slot);
    }
    return groups.filter((group) => group.slots.length > 0);
  }, [availableSlotsForSelectedDate, t]);

  const thisMonthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const lastBookableDay = new Date(Date.now() + 90 * 86_400_000);
  const canGoPrevMonth = currentMonth > thisMonthStart;
  const canGoNextMonth =
    new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1) <= lastBookableDay;

  const slotDateLabel = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric' }));
  const slotTimeLabel = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }));
  const typeLabel =
    appointmentType === 'virtual'
      ? t('patientUi.book.videoCall', { defaultValue: 'Video call' })
      : t('patient.appointments.filterInPerson', { defaultValue: 'In person' });

  const stepTitles: Record<BookingStep, string> = {
    1: t('patientUi.book.step1', { defaultValue: 'What kind of doctor?' }),
    2: t('patientUi.book.step2', { defaultValue: 'Choose a doctor' }),
    3: t('patientUi.book.step3', { defaultValue: 'Pick a day and time' }),
    4: t('patientUi.book.step4', { defaultValue: 'Reason for your visit' }),
    5: t('patientUi.book.step5', { defaultValue: 'Check and confirm' }),
  };

  const doctorSummaryRow = (allowChange: boolean) =>
    selectedDoctor ? (
      <div className={`${ui.card} flex items-center gap-3`}>
        <InitialsAvatar name={selectedDoctor.fullName} seed={selectedDoctor.userId} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{selectedDoctor.fullName}</p>
          <p className="truncate text-sm text-slate-600">
            {selectedDoctor.specialty ? specialtyLabel(t, i18n.language, selectedDoctor.specialty) : t('shared.generalPractice')}
            {selectedDoctor.city ? ` · ${selectedDoctor.city}` : ''}
          </p>
        </div>
        {allowChange && !doctorFixed ? (
          <button type="button" onClick={() => goToStep(2)} className={ui.link}>
            {t('patientUi.book.change', { defaultValue: 'Change' })}
          </button>
        ) : null}
      </div>
    ) : null;

  const reviewRow = (label: string, value: React.ReactNode, onChange?: () => void, testId?: string) => (
    <div className="flex items-start justify-between gap-3 py-3" data-testid={testId}>
      <div className="min-w-0">
        <p className="text-[13px] text-slate-500">{label}</p>
        <div className="mt-0.5 font-semibold text-slate-900">{value}</div>
      </div>
      {onChange ? (
        <button type="button" onClick={onChange} className={`${ui.link} shrink-0 pt-4`}>
          {t('patientUi.book.change', { defaultValue: 'Change' })}
        </button>
      ) : null}
    </div>
  );

  const reasonFields = () => {
    const { picked, extra: savedExtra } = splitReason(chiefComplaint);
    const extra = reasonExtraDraft ?? savedExtra;
    const otherOn = reasonOtherOpen ?? Boolean(extra.trim());
    const toggleOther = () => {
      if (otherOn) {
        setReasonOtherOpen(false);
        setReasonExtraDraft('');
        setChiefComplaint(joinReason(picked, ''));
      } else {
        setReasonOtherOpen(true);
      }
    };
    // Compact on purpose (rezhina 2026-12-08): the whole step fits one iPhone screen.
    return (
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-sm font-semibold text-slate-900">
            {t('patient.book.reasonLabel')}{' '}
            <span className="font-normal text-slate-500">· {t('patientUi.book.pickAny', { defaultValue: 'pick any that fit' })}</span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            {REASON_CHIPS.map((chip) => {
              const active = picked.includes(chip.value);
              return (
                <button
                  key={chip.value}
                  type="button"
                  role="checkbox"
                  aria-checked={active}
                  onClick={() =>
                    setChiefComplaint(
                      joinReason(active ? picked.filter((value) => value !== chip.value) : [...picked, chip.value], extra)
                    )
                  }
                  className={`relative flex min-h-[80px] flex-col justify-between rounded-[20px] border-[1.5px] bg-white px-3 py-2.5 text-start shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition ${
                    active ? 'border-slate-800' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <ToneIcon name={chip.icon} hue={chip.hue} size={32} />
                  <span className="mt-1.5 text-base font-semibold leading-tight text-slate-900">
                    {t(chip.labelKey, { defaultValue: chip.value })}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute end-2.5 top-2.5 grid h-[22px] w-[22px] place-items-center rounded-md border-2 ${
                      active ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white'
                    }`}
                  >
                    {active ? <Check className="h-3.5 w-3.5" /> : null}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              role="checkbox"
              aria-checked={otherOn}
              onClick={toggleOther}
              className={`relative col-span-2 flex min-h-[80px] items-center gap-2.5 rounded-[20px] border-[1.5px] bg-white px-3 py-2.5 pe-11 text-start shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition ${
                otherOn ? 'border-slate-800' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <ToneIcon name="plus" hue="slate" size={32} />
              <span className="min-w-0">
                <span className="block text-base font-semibold leading-tight text-slate-900">
                  {t('patientUi.book.somethingElse', { defaultValue: 'Something else' })}
                </span>
                <span className="mt-0.5 block text-[13px] text-slate-500">
                  {t('patientUi.book.describeOwnWords', { defaultValue: 'Describe it in your own words' })}
                </span>
              </span>
              <span
                aria-hidden="true"
                className={`absolute end-2.5 top-1/2 grid h-[22px] w-[22px] -translate-y-1/2 place-items-center rounded-md border-2 ${
                  otherOn ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300 bg-white'
                }`}
              >
                {otherOn ? <Check className="h-3.5 w-3.5" /> : null}
              </span>
            </button>
            {otherOn ? (
              <input
                type="text"
                value={extra}
                onChange={(event) => {
                  setReasonExtraDraft(event.target.value);
                  setChiefComplaint(joinReason(picked, event.target.value));
                }}
                maxLength={300}
                aria-label={t('patientUi.book.somethingElse', { defaultValue: 'Something else' })}
                className={`${ui.input} col-span-2`}
                placeholder={t('patient.book.reasonPh')}
                autoFocus={reasonOtherOpen === true && !extra}
              />
            ) : null}
          </div>
        </div>

        <label className="block">
          <span className="text-sm font-semibold text-slate-900">
            {t('patientUi.book.anythingElse', { defaultValue: 'Anything else?' })}{' '}
            <span className="font-normal text-slate-500">· {t('patientUi.book.optionalWord', { defaultValue: 'optional' })}</span>
          </span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            maxLength={2000}
            className={`${ui.textarea} mt-1.5 !min-h-[80px]`}
            placeholder={t('patient.book.notesPh')}
          />
        </label>

        <p className="flex items-start gap-2 text-[13px] text-slate-500">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t('patientUi.book.privacyNote', { defaultValue: 'Only your doctor and their clinic team can see this.' })}
        </p>
      </div>
    );
  };

  const reasonDisplay = () => {
    const { picked, extra } = splitReason(chiefComplaint);
    const labels = picked.map((value) => {
      const chip = REASON_CHIPS.find((item) => item.value === value);
      return chip ? t(chip.labelKey, { defaultValue: value }) : value;
    });
    return [...labels, extra.trim()].filter(Boolean).join(i18n.language.startsWith('ar') ? '، ' : ', ');
  };
  const rescheduleReason = () => {
    if (reasonEditorOpen || !chiefComplaint.trim()) {
      return (
        <div className="space-y-3">
          {reasonFields()}
          <button
            type="button"
            onClick={() => setReasonEditorOpen(false)}
            disabled={!chiefComplaint.trim()}
            className={`${ui.btnSmallSecondary} w-full`}
          >
            {t('patientUi.book.done', { defaultValue: 'Done' })}
          </button>
        </div>
      );
    }
    const firstChip = REASON_CHIPS.find((item) => item.value === splitReason(chiefComplaint).picked[0]);
    return (
      <div className={`${ui.card} flex items-center gap-3`}>
        <ToneIcon name={firstChip?.icon ?? 'stethoscope'} hue={firstChip?.hue ?? 'teal'} size={32} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-slate-500">{t('patient.book.reasonLabel')}</p>
          <p className="mt-0.5 font-semibold text-slate-900">{reasonDisplay()}</p>
          {notes.trim() ? <p className="truncate text-sm text-slate-600">{notes.trim()}</p> : null}
        </div>
        <button type="button" onClick={() => setReasonEditorOpen(true)} className={`${ui.link} shrink-0`}>
          {t('patientUi.book.change', { defaultValue: 'Change' })}
        </button>
      </div>
    );
  };

  const renderStep = () => {
    if (step === 1) {
      return (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={t('patient.book.searchPh')}
              aria-label={t('patient.book.search')}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              className={`${ui.input} ${ui.inputSearch}`}
            />
          </div>

          {specializationsLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-16 w-full rounded-[20px]" />
              <Skeleton className="h-16 w-full rounded-[20px]" />
              <Skeleton className="h-16 w-full rounded-[20px]" />
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleSpecializations.map((item) => {
                const selected = selectedSpecializationIds.includes(item.option.id);
                const everyday = everydayName(item.option.slug);
                const count = doctorCountBySpecialization.get(item.option.id) ?? 0;
                // No bookable doctors yet: shown greyed out and can't be picked (an already-picked one can still be removed).
                const noDoctors = doctorCountsKnown && count === 0 && !selected;
                return (
                  <button
                    key={item.option.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={noDoctors}
                    onClick={() => toggleSpecialization(item.option.id)}
                    className={`flex min-h-[64px] w-full items-center gap-3 rounded-[20px] border px-3 py-2.5 text-start transition ${
                      noDoctors
                        ? 'cursor-default border-slate-200 bg-slate-50'
                        : selected
                          ? 'border-slate-800 bg-white shadow-[0_0_0_1px_#1E293B]'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <span className={`shrink-0 ${noDoctors ? 'opacity-45 grayscale' : ''}`}>
                      <ToneIcon name={item.icon} hue="teal" size={44} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate font-semibold ${noDoctors ? 'text-slate-400' : 'text-slate-900'}`}>
                        {everyday ?? specialtyLabel(t, i18n.language, item.option.name)}
                      </span>
                      <span className={`block truncate text-[13px] ${noDoctors ? 'text-slate-400' : 'text-slate-500'}`}>
                        {everyday ? `${specialtyLabel(t, i18n.language, item.option.name)} · ` : ''}
                        {noDoctors ? t('patientUi.book.noDoctorsForSpecialty') : doctorCountLabel(count)}
                      </span>
                    </span>
                    {noDoctors ? null : (
                      <span
                        aria-hidden="true"
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${
                          selected ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-300'
                        }`}
                      >
                        {selected ? <Check className="h-3.5 w-3.5" /> : null}
                      </span>
                    )}
                  </button>
                );
              })}
              {visibleSpecializations.length === 0 ? (
                <EmptyBox
                  icon="search"
                  tone="teal"
                  title={t('patientUi.book.noSpecialtyTitle')}
                  body={t('patientUi.book.noSpecialtyBody')}
                />
              ) : null}
              {!showAllSpecialties && !normalizedSpecialtySearch && specializationOptions.length > featuredSpecializations.length ? (
                <button type="button" onClick={() => setShowAllSpecialties(true)} className={`${ui.btnGhost} w-full`}>
                  {t('patientUi.book.seeAllSpecialties', { defaultValue: 'See all specialties' })}
                </button>
              ) : null}
            </div>
          )}

          {gpOption ? (
            <div className="flex items-center gap-3 rounded-[20px] bg-slate-50 p-3">
              <ToneIcon name="bulb" hue="slate" size={40} />
              <p className="min-w-0 flex-1 text-sm text-slate-600">
                {t('patientUi.book.notSure', { defaultValue: 'Not sure? A general doctor can help and refer you.' })}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedSpecializationIds([gpOption.id]);
                  goToStep(2);
                }}
                className={`${ui.link} shrink-0`}
              >
                {t('patientUi.book.seeGp', { defaultValue: 'See a GP' })}
              </button>
            </div>
          ) : null}
        </div>
      );
    }

    if (step === 2) {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {selectedSpecializationIds.map((id) => {
              const option = specializationById.get(id);
              if (!option) return null;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleSpecialization(id)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-slate-800 px-3 text-sm font-semibold text-white"
                >
                  {everydayName(option.slug) ?? specialtyLabel(t, i18n.language, option.name)}
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 text-sm font-semibold text-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
              {selectedSpecializationIds.length > 0
                ? t('patientUi.book.addSpecialty', { defaultValue: 'Add' })
                : t('patientUi.book.pickSpecialty', { defaultValue: 'Pick a specialty' })}
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={t('patient.book.searchPh')}
              aria-label={t('patient.book.search')}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              className={`${ui.input} ${ui.inputSearch}`}
            />
          </div>

          {doctorsLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-24 w-full rounded-[20px]" />
              <Skeleton className="h-24 w-full rounded-[20px]" />
            </div>
          ) : filteredDoctors.length === 0 ? (
            <EmptyBox icon="search" tone="teal" title={t('patient.book.noDoctors')} body={t('patient.book.noDoctorsSub')} />
          ) : (
            <>
              <p className="text-sm font-semibold text-slate-600">
                {doctorCountLabel(filteredDoctors.length)}
              </p>
              <div className="space-y-2.5">
                {filteredDoctors.map((doctor) => (
                  <button
                    key={doctor.userId}
                    type="button"
                    onClick={() => {
                      handleDoctorSelection(doctor.userId);
                      goToStep(3);
                    }}
                    className={`${ui.card} flex w-full items-center gap-3 text-start transition hover:shadow-md ${
                      selectedDoctorId === doctor.userId ? 'shadow-[0_0_0_2px_#1E293B]' : ''
                    }`}
                  >
                    <InitialsAvatar name={doctor.fullName} seed={doctor.userId} size={48} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-slate-900">{doctor.fullName}</span>
                      <span className="block truncate text-sm text-slate-600">
                        {doctor.specialty ? specialtyLabel(t, i18n.language, doctor.specialty) : t('shared.generalPractice')}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[13px] text-slate-500">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">
                          {[doctor.city, doctor.address].filter(Boolean).join(' · ') || t('shared.clinicTbd')}
                        </span>
                      </span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 rtl:rotate-180" />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      );
    }

    if (step === 3) {
      if (!selectedDoctor) {
        return doctorsLoading || rescheduleLoading ? (
          <Skeleton className="h-64 w-full rounded-[20px]" />
        ) : (
          <EmptyBox
            icon="list"
            tone="teal"
            title={t('patient.book.chooseDoctorFirst')}
            body={t('patient.book.chooseDoctorFirstSub')}
            action={
              !doctorFixed ? (
                <button type="button" onClick={() => goToStep(2)} className={ui.btnSmallSecondary}>
                  {t('patientUi.book.step2', { defaultValue: 'Choose a doctor' })}
                </button>
              ) : undefined
            }
          />
        );
      }
      return (
        <div className="space-y-3">
          {doctorSummaryRow(true)}

          {isRescheduling && rescheduleAppointment ? (
            <div className="rounded-[14px] border border-teal-100 bg-[#F0FDFA] px-3.5 py-3 text-sm text-slate-700">
              {t('patient.book.currentAppt')}{' '}
              <b className="font-semibold text-slate-900">
                {new Date(rescheduleAppointment.scheduled_at).toLocaleString(
                  locale,
                  dtOpts({ weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
                )}
              </b>
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-slate-900">{t('patientUi.book.chooseDay', { defaultValue: 'Choose a day' })}</p>
              <button type="button" onClick={() => setShowMonthSheet(true)} className={`${ui.link} inline-flex items-center gap-1`}>
                <Calendar className="h-4 w-4" />
                {t('patientUi.book.fullMonth', { defaultValue: 'See full month' })}
              </button>
            </div>
            {availabilityPending ? (
              <Skeleton className="h-[72px] w-full rounded-[20px]" />
            ) : (
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">
                {dayStrip.map(({ date, count }) => {
                  const selected = selectedDate?.toDateString() === date.toDateString();
                  const available = count > 0;
                  return (
                    <button
                      key={date.toDateString()}
                      type="button"
                      disabled={!available}
                      aria-pressed={selected}
                      aria-label={`${date.toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric' }))}${
                        available ? '' : ` – ${t('patient.book.noSlots')}`
                      }`}
                      onClick={() => handleDateSelection(date)}
                      className={`flex h-[72px] w-[56px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl border text-center transition ${
                        selected
                          ? 'border-slate-800 bg-slate-800 text-white'
                          : available
                            ? 'border-slate-200 bg-white text-slate-900 hover:border-slate-400'
                            : 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300'
                      }`}
                    >
                      <span className={`text-[13px] font-semibold ${selected ? 'text-white/80' : available ? 'text-slate-500' : ''}`}>
                        {date.toLocaleDateString(locale, dtOpts({ weekday: 'short' }))}
                      </span>
                      <span className="text-xl font-bold">{date.toLocaleDateString(locale, dtOpts({ day: 'numeric' }))}</span>
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full ${available ? (selected ? 'bg-white' : 'bg-teal-500') : 'bg-transparent'}`}
                      />
                    </button>
                  );
                })}
              </div>
            )}
            {selectedDate && !dayStrip.some(({ date }) => date.toDateString() === selectedDate.toDateString()) ? (
              <p className="mt-2 text-sm font-semibold text-slate-900">
                {selectedDate.toLocaleDateString(locale, dtOpts({ weekday: 'long', month: 'long', day: 'numeric' }))}
              </p>
            ) : null}
          </div>

          <div>
            <p className="mb-2 text-sm font-semibold text-slate-900">{t('patient.book.slotsTitle')}</p>
            {timesLoading ? (
              // While the free times load (and until the first open day is picked by itself), show grey
              // time buttons instead of the "Select a date" sentence.
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-hidden="true">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className="h-11 w-full rounded-[14px]" />
                ))}
              </div>
            ) : !selectedDate ? (
              <div className={`${ui.cardDashed} text-center text-sm text-slate-500`}>{t('patient.book.selectDateHint')}</div>
            ) : availableSlotsForSelectedDate.length === 0 ? (
              <EmptyBox icon="clock" tone="teal" title={t('patient.book.noSlots')} body={t('patient.book.noSlotsSub')} />
            ) : (
              <div className="space-y-3">
                {slotGroups.map((group) => (
                  <div key={group.key}>
                    <p className="mb-1.5 text-[13px] font-semibold text-slate-500">{group.label}</p>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {group.slots.map((slot) => {
                        const selected = selectedSlotIso === slot.iso;
                        return (
                          <button
                            key={slot.iso}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setSelectedSlotIso(slot.iso)}
                            className={`min-h-[44px] rounded-[14px] border px-2 text-sm font-semibold transition ${
                              selected
                                ? 'border-slate-800 bg-slate-800 text-white'
                                : 'border-slate-200 bg-white text-slate-900 hover:border-slate-400'
                            }`}
                          >
                            {slot.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!isRescheduling ? (
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-900">
                {t('patient.book.appointmentType', { defaultValue: 'Appointment Type' })}
              </p>
              <div className="grid grid-cols-2 gap-1 rounded-[14px] bg-slate-100 p-1">
                {(['in_person', 'virtual'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={appointmentType === value}
                    onClick={() => setAppointmentType(value)}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[11px] text-sm font-semibold transition ${
                      appointmentType === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {value === 'virtual' ? <Video className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
                    {value === 'virtual'
                      ? t('patientUi.book.videoCall', { defaultValue: 'Video call' })
                      : t('patient.appointments.filterInPerson', { defaultValue: 'In person' })}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {selectedSlot ? (
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <Clock className="h-4 w-4 text-slate-400" />
              {t('patientUi.book.visitLength', {
                value: t('shared.minutesUnit', { count: selectedSlot.durationMinutes }),
                defaultValue: 'Visit length: {{value}}',
              })}
            </p>
          ) : null}

          {isRescheduling ? rescheduleReason() : null}
        </div>
      );
    }

    if (step === 4) return reasonFields();

    // Step 5: review
    return (
      <div className="space-y-4">
        <div className={`${ui.card} divide-y divide-slate-100 py-1`}>
          {reviewRow(
            t('patientUi.book.doctor', { defaultValue: 'Doctor' }),
            selectedDoctor?.fullName ?? '—',
            doctorFixed ? undefined : () => goToStep(2)
          )}
          {reviewRow(
            t('patientUi.book.dateTime', { defaultValue: 'Date and time' }),
            selectedSlot ? (
              <>
                {slotDateLabel(selectedSlot.iso)}
                <span className="block text-sm font-normal text-slate-600">
                  {slotTimeLabel(selectedSlot.iso)} · {t('shared.minutesUnit', { count: selectedSlot.durationMinutes })}
                </span>
              </>
            ) : (
              t('patient.book.selectDateTime')
            ),
            () => goToStep(3)
          )}
          {!isRescheduling ? reviewRow(t('patient.book.appointmentType', { defaultValue: 'Appointment Type' }), typeLabel, () => goToStep(3)) : null}
          {!isRescheduling && appointmentType === 'in_person' && selectedDoctor ? (
            reviewRow(
              t('patient.appointmentDetail.location', { defaultValue: 'Location' }),
              [selectedDoctor.city, selectedDoctor.address].filter(Boolean).join(', ') || t('shared.clinicAfterBooking')
            )
          ) : null}
          {reviewRow(
            t('patient.appointments.reason', { defaultValue: 'Reason' }),
            <>
              {chiefComplaint.trim() || '—'}
              {notes.trim() ? (
                <span className="block whitespace-pre-wrap text-sm font-normal text-slate-600">{notes.trim()}</span>
              ) : null}
            </>,
            () => goToStep(4)
          )}
          {!isRescheduling
            ? reviewRow(
                t('patient.book.price'),
                priceLabel === null ? (
                  <span aria-hidden="true" className="inline-block h-4 w-20 animate-pulse rounded bg-slate-200" />
                ) : (
                  priceLabel
                ),
                undefined,
                'booking-price'
              )
            : null}
        </div>
      </div>
    );
  };

  const canContinue = isRescheduling
    ? Boolean(selectedSlot && chiefComplaint.trim()) && !isSubmitting
    : step === 1
      ? true
      : step === 2
        ? Boolean(selectedDoctor)
        : step === 3
          ? Boolean(selectedSlot)
          : step === 4
            ? Boolean(chiefComplaint.trim())
            : Boolean(selectedSlot && chiefComplaint.trim()) && !isSubmitting;
  const continueLabel = isRescheduling
    ? isSubmitting
      ? t('patient.book.booking')
      : t('patient.book.confirmReschedule')
    : step === 1
      ? selectedSpecializationIds.length > 0
        ? t('patientUi.book.seeDoctors', { defaultValue: 'See doctors' })
        : t('patientUi.book.seeAllDoctors', { defaultValue: 'See all doctors' })
      : step === 5
        ? isSubmitting
          ? t('patient.book.booking')
          : isRescheduling
            ? t('patient.book.confirmReschedule')
            : t('patient.book.confirmBooking')
        : t('patientUi.book.continue', { defaultValue: 'Continue' });
  const onContinue = () => {
    if (step === 5 || isRescheduling) {
      void handleBooking();
      return;
    }
    goToStep((step + 1) as BookingStep);
  };
  const stepNumber = doctorFixed ? step - 2 : step;
  const stepCount = doctorFixed ? totalSteps - 2 : totalSteps;

  return (
    <div className={`mx-auto w-full min-w-0 max-w-2xl sm:pb-8 ${isRescheduling ? 'pb-40' : 'pb-28'}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={goBack}
          aria-label={t('patientUi.book.back', { defaultValue: 'Back' })}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.08)] transition hover:bg-slate-50"
        >
          <ChevronLeft className="h-5 w-5 rtl:rotate-180" />
        </button>
        <p className="flex-1 text-center text-sm font-semibold text-slate-600">
          {isRescheduling ? t('patient.book.titleReschedule') : t('patient.book.title')}
        </p>
        <button
          type="button"
          onClick={leaveBooking}
          aria-label={t('patient.book.cancel')}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Reschedule is one screen, so it has no step counter (rezhina 2026-12-09). */}
      <div className={isRescheduling ? 'mt-2' : 'mt-3'}>
        {!isRescheduling ? (
          <>
            <p className="text-[13px] font-semibold text-teal-700">
              {t('patientUi.book.stepOf', {
                step: formatLocaleDigits(stepNumber, i18n.language),
                total: formatLocaleDigits(stepCount, i18n.language),
                defaultValue: 'Step {{step}} of {{total}}',
              })}
            </p>
            <div className="mt-1.5 flex gap-1" aria-hidden="true">
              {Array.from({ length: stepCount }, (_, index) => (
                <span
                  key={index}
                  className={`h-1.5 flex-1 rounded-full ${index < stepNumber ? 'bg-teal-600' : 'bg-slate-200'}`}
                />
              ))}
            </div>
          </>
        ) : null}
        <h1 className={`${ui.pageTitle} ${isRescheduling ? '' : 'mt-3'}`}>{stepTitles[step]}</h1>
        {step === 1 ? (
          <p className="mt-1 text-sm text-slate-500">
            {t('patientUi.book.step1Sub', { defaultValue: 'Pick one or more. You can skip this and see all doctors.' })}
          </p>
        ) : null}
      </div>

      <div className="mt-4">
        {feedback ? (
          <div
            role="alert"
            className={`mb-4 rounded-[14px] border px-3.5 py-3 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-100 bg-[#ECFDF5] text-[#047857]'
                : 'border-red-100 bg-[#FEF3F2] text-[#B42318]'
            }`}
          >
            {feedback.message}
          </div>
        ) : null}
        {doctorsError ? <Notice>{t('patient.book.doctorsError')}</Notice> : null}
        {specializationsError ? <Notice>{t('patient.book.specError')}</Notice> : null}
        {rescheduleError ? <Notice>{t('patient.book.rescheduleLoadError')}</Notice> : null}
        {availabilityError ? <Notice>{t('patient.book.availabilityError')}</Notice> : null}

        {renderStep()}
      </div>

      {/* Sticky action bar on a phone, normal row on a wider screen. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 pb-[max(16px,var(--safe-bottom))] pt-3 backdrop-blur sm:static sm:mt-6 sm:border-0 sm:bg-transparent sm:p-0">
        <div className="mx-auto flex max-w-2xl flex-col gap-2">
          <button
            type="button"
            onClick={onContinue}
            disabled={!canContinue}
            className={`${ui.btnPrimary} w-full`}
          >
            {step === 5 || isRescheduling ? <Calendar className="h-5 w-5" /> : null}
            {continueLabel}
          </button>
          {step === 5 || isRescheduling ? (
            <button type="button" onClick={leaveBooking} className={`${ui.btnDanger} w-full`}>
              {isRescheduling
                ? t('patientUi.book.cancelReschedule', { defaultValue: 'Keep my current time' })
                : t('patientUi.book.cancelBooking', { defaultValue: 'Cancel booking' })}
            </button>
          ) : null}
        </div>
      </div>

      {showMonthSheet ? (
        <BottomSheet
          title={t('patientUi.book.fullMonth', { defaultValue: 'See full month' })}
          onClose={() => setShowMonthSheet(false)}
        >
          <div className="pb-4">
            <MonthCalendar
              month={currentMonth}
              onMonthChange={setCurrentMonth}
              canGoPrev={canGoPrevMonth}
              canGoNext={canGoNextMonth}
              rangeStart={selectedDate}
              onSelect={(date) => {
                handleDateSelection(date);
                setShowMonthSheet(false);
              }}
              isDisabled={(date) =>
                isPastDate(date) || date > lastBookableDay || (monthDateAvailability.get(date.toDateString()) ?? 0) === 0
              }
              hasDot={(date) => (monthDateAvailability.get(date.toDateString()) ?? 0) > 0}
              dayLabel={(date) => {
                const count = monthDateAvailability.get(date.toDateString()) ?? 0;
                return count > 0
                  ? t('patientUi.book.timesFree', { value: formatLocaleDigits(count, i18n.language), defaultValue: '{{value}} times free' })
                  : t('patient.book.noSlots');
              }}
              legend={
                <>
                  <CalendarLegendDot label={t('patientUi.book.hasTimes', { defaultValue: 'Has free times' })} />
                  <CalendarLegendToday label={t('patientUi.when.today', { defaultValue: 'Today' })} />
                </>
              }
            />
          </div>
        </BottomSheet>
      ) : null}

      {showCancelWarning ? (
        <BottomSheet title={t('patient.book.discardTitle')} onClose={() => setShowCancelWarning(false)}>
          <div className="space-y-4 pb-5">
            <p className="text-sm text-slate-600">{t('patient.book.discardBody')}</p>
            <div className="grid gap-2.5">
              <button type="button" onClick={() => setShowCancelWarning(false)} className={`${ui.btnSecondary} w-full`}>
                {t('patient.book.keepEditing')}
              </button>
              <button
                type="button"
                onClick={() => {
                  clearBookingDraft();
                  navigate('/patient/appointments');
                }}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-[14px] bg-[#B42318] px-4 text-base font-semibold text-white transition hover:bg-[#912018]"
              >
                {t('patient.book.discard')}
              </button>
            </div>
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
};

const Notice = ({ children }: { children: React.ReactNode }) => (
  <div className="mb-4 rounded-[14px] border border-amber-100 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">{children}</div>
);
