import { supabase } from './supabase';
import { buildClinicBookingSlots, clinicDayOfWeek, clinicDayRangeUtc, clinicWallTimeToUtcIso } from './clinic-booking-time';

/**
 * QA-621 (B-D03): a doctor books one of their patients straight away (manager decision, Parnia,
 * 24 Dec 2026). doctor_book_appointment checks the care rule, working hours, blocked time and
 * the slot again; the database refuses any double booking and records who booked. The patient is
 * notified and can cancel or reschedule.
 */
export type DoctorVisitType = 'in_person' | 'virtual';

export interface DoctorBookingInput {
  patientId: string;
  dateKey: string;
  time: string;
  type: DoctorVisitType;
  reason: string;
  notes: string;
}

/** Free start times ("HH:MM", Dubai) on one day for the signed-in doctor, as patients see them. */
export async function loadDoctorDaySlots(doctorId: string, dateKey: string, now: Date = new Date()): Promise<string[]> {
  const [availability, blocked, booked] = await Promise.all([
    supabase
      .from('doctor_availability')
      .select('start_time, end_time, slot_duration_minutes')
      .eq('doctor_id', doctorId)
      .eq('day_of_week', clinicDayOfWeek(dateKey))
      .eq('is_active', true),
    supabase.from('blocked_slots').select('start_time, end_time').eq('doctor_id', doctorId).eq('blocked_date', dateKey),
    (() => {
      const { startIso, endIso } = clinicDayRangeUtc(dateKey);
      return supabase
        .from('appointments')
        .select('scheduled_at, duration_minutes')
        .eq('doctor_id', doctorId)
        .gte('scheduled_at', startIso)
        .lte('scheduled_at', endIso)
        .eq('is_deleted', false)
        .in('status', ['scheduled', 'confirmed', 'in_progress']);
    })(),
  ]);
  for (const result of [availability, blocked, booked]) {
    if (result.error) throw result.error;
  }
  return buildClinicBookingSlots({
    dateKey,
    availability: availability.data ?? [],
    blocked: blocked.data ?? [],
    booked: booked.data ?? [],
    now,
  });
}

export async function bookVisitAsDoctor(input: DoctorBookingInput): Promise<string> {
  const { data, error } = await supabase.rpc('doctor_book_appointment', {
    p_patient_id: input.patientId,
    p_scheduled_at: clinicWallTimeToUtcIso(input.dateKey, input.time),
    p_type: input.type,
    p_chief_complaint: input.reason,
    p_notes: input.notes.trim() || null,
  });
  if (error) throw error;
  return data as string;
}

/** Plain message keys (doctorBooking.errors.*), never the raw database text. */
export const doctorBookingErrorKey = (error: unknown): string => {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case '23P01':
      return 'doctorBooking.errors.slotTaken';
    case '22023':
      return 'doctorBooking.errors.slotUnavailable';
    case '42501':
      return 'doctorBooking.errors.notYourPatient';
    case 'P0002':
      return 'doctorBooking.errors.patientMissing';
    default:
      return 'doctorBooking.errors.failed';
  }
};

/** The slot list must be reloaded after these refusals. */
export const isDoctorSlotGone = (error: unknown): boolean => {
  const code = (error as { code?: string } | null)?.code;
  return code === '23P01' || code === '22023';
};

/**
 * QA-621: since the database refuses every double booking, a patient whose time was just taken
 * gets this plain message (null: show the usual "could not book" message).
 */
export const patientSlotTakenKey = (error: unknown): string | null =>
  (error as { code?: string } | null)?.code === '23P01' ? 'doctorBooking.errors.slotTakenPatient' : null;
