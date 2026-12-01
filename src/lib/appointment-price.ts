import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * CLN-05: the price shown at booking is the price the database copies onto the appointment
 * (get_appointment_price_quote and the appointments trigger share one rule, 20261201000002).
 */
export type AppointmentPriceSource = 'facility_service' | 'clinic_fee' | 'doctor_fee';

export interface AppointmentPriceQuote {
  /** Clinic the doctor is booked at (null for an independent doctor). */
  facilityId: string | null;
  /** null when no fee is set (shown as "not set", never AED 0). */
  amount: number | null;
  currency: string;
  source: AppointmentPriceSource;
}

export interface AppointmentPriceQuoteInput {
  doctorId: string;
  type: 'in_person' | 'virtual';
  reason?: string | null;
  serviceId?: string | null;
}

interface QuoteRow {
  facility_id: string | null;
  amount: number | string | null;
  currency: string | null;
  source: AppointmentPriceSource;
}

export const fetchAppointmentPriceQuote = async (
  client: SupabaseClient,
  input: AppointmentPriceQuoteInput
): Promise<AppointmentPriceQuote | null> => {
  const { data, error } = await client.rpc('get_appointment_price_quote', {
    p_doctor_id: input.doctorId,
    p_type: input.type,
    p_reason: input.reason ?? null,
    p_service_id: input.serviceId ?? null,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as QuoteRow | null | undefined;
  if (!row) return null;
  const amount = row.amount === null || row.amount === '' ? null : Number(row.amount);
  return {
    facilityId: row.facility_id,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    currency: row.currency ?? 'AED',
    source: row.source,
  };
};

/** The follow-up fee only applies to this exact reason (same rule as the clinic portal, QA-195). */
export const priceReasonForPatientBooking = (reason: string): string | null =>
  reason.trim() === 'Follow-up Visit' ? 'Follow-up Visit' : null;
