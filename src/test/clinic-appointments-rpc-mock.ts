import type { Mock } from 'vitest';
import { clinicDateKey, clinicTodayKey } from '../lib/clinic-booking-time';

/**
 * QA-598 (B-C05): answers clinic_list_appointments_page and clinic_appointment_summary in
 * page tests the way the database functions do (20261223000002): clinic (Dubai) day ranges,
 * status / doctor filters, search on patient name, doctor name or reason (extra spaces
 * ignored), newest first, { total, rows } 50 at a time. The real functions are tested on a
 * local Postgres (qa598-test.sql); this keeps the page tests on the same rules.
 */
export interface ClinicVisitFixture {
  id: string;
  patient_id: string;
  doctor_id: string;
  scheduled_at: string;
  status: string;
  chief_complaint?: string | null;
  is_deleted?: boolean;
  [key: string]: unknown;
}

export interface ClinicPersonFixture {
  user_id: string;
  full_name: string | null;
  phone?: string | null;
}

const normalize = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const answerClinicAppointmentsPage = (
  visits: ClinicVisitFixture[],
  people: ClinicPersonFixture[],
  specializations: Record<string, string>,
  args: Record<string, unknown> = {},
  now: Date = new Date()
) => {
  const byId = new Map(people.map((p) => [p.user_id, p]));
  const today = clinicTodayKey(now);
  const range = String(args.p_range ?? 'all');
  const status = args.p_status ? String(args.p_status) : null;
  const doctor = args.p_doctor_id ? String(args.p_doctor_id) : null;
  const term = normalize(args.p_search);
  const reasons = Array.isArray(args.p_reasons) ? (args.p_reasons as string[]) : [];
  const limit = Math.min(Math.max(Number(args.p_limit ?? 50), 1), 200);
  const offset = Math.max(Number(args.p_offset ?? 0), 0);

  const chosen = visits
    .filter((v) => !v.is_deleted)
    .filter((v) => {
      const day = clinicDateKey(v.scheduled_at);
      return range === 'all' || (range === 'today' && day === today) || (range === 'upcoming' && day > today) || (range === 'past' && day < today);
    })
    .filter((v) => !status || v.status === status)
    .filter((v) => !doctor || v.doctor_id === doctor)
    .filter((v) => {
      if (!term) return true;
      const patient = normalize(byId.get(v.patient_id)?.full_name);
      const doc = normalize(byId.get(v.doctor_id)?.full_name);
      const reason = normalize(v.chief_complaint);
      return patient.includes(term) || doc.includes(term) || reason.includes(term) || reasons.includes(String(v.chief_complaint ?? ''));
    })
    .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at) || a.id.localeCompare(b.id));

  const rows = chosen.slice(offset, offset + limit).map((v) => ({
    type: 'in_person',
    notes: null,
    price_source: null,
    price_amount: null,
    rescheduled_at: null,
    previous_scheduled_at: null,
    ...v,
    patient_name: byId.get(v.patient_id)?.full_name ?? null,
    patient_phone: byId.get(v.patient_id)?.phone ?? null,
    doctor_name: byId.get(v.doctor_id)?.full_name ?? null,
    doctor_specialization: specializations[v.doctor_id] ?? null,
  }));
  return { total: chosen.length, rows };
};

export const answerClinicAppointmentSummary = (visits: ClinicVisitFixture[], now: Date = new Date()) => {
  const today = clinicTodayKey(now);
  const live = visits.filter((v) => !v.is_deleted);
  const todays = live.filter((v) => clinicDateKey(v.scheduled_at) === today);
  const completed = todays.filter((v) => v.status === 'completed');
  return {
    today_total: todays.length,
    completed_today: completed.length,
    upcoming: live.filter((v) => clinicDateKey(v.scheduled_at) >= today && ['scheduled', 'confirmed'].includes(v.status)).length,
    completed_today_visits: completed.map((v) => ({
      id: v.id,
      doctor_id: v.doctor_id,
      type: (v.type as string | undefined) ?? 'in_person',
      chief_complaint: v.chief_complaint ?? null,
      price_source: (v.price_source as string | undefined) ?? null,
      price_amount: (v.price_amount as number | string | undefined) ?? null,
    })),
  };
};

/** Wrap an rpc mock so the two clinic Appointments functions answer from fixtures; other names go to the old mock. */
export const installClinicAppointmentsRpc = (
  rpc: Mock,
  getVisits: () => ClinicVisitFixture[],
  getPeople: () => ClinicPersonFixture[],
  getSpecializations: () => Record<string, string> = () => ({})
) => {
  const previous = rpc.getMockImplementation();
  rpc.mockImplementation((name: string, args: Record<string, unknown> = {}) => {
    if (name === 'clinic_list_appointments_page') {
      return Promise.resolve({ data: answerClinicAppointmentsPage(getVisits(), getPeople(), getSpecializations(), args), error: null });
    }
    if (name === 'clinic_appointment_summary') {
      return Promise.resolve({ data: answerClinicAppointmentSummary(getVisits()), error: null });
    }
    return previous ? previous(name, args) : Promise.resolve({ data: null, error: null });
  });
};
