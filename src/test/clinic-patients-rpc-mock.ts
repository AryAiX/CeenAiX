import type { Mock } from 'vitest';
import { countUpcomingVisits, isInCurrentClinicMonth, summarisePatientVisits } from '../lib/clinic-patient-summary';
import type { ClinicPersonFixture, ClinicVisitFixture } from './clinic-appointments-rpc-mock';
import type { PatientFixture } from './clinic-rpc-mock';

/**
 * QA-599 (B-C05): answers clinic_list_patients_page, clinic_patients_summary and
 * clinic_patient_visits in page tests the way the database functions do (20261223000003):
 * one row per patient with a (not deleted) visit, the QA-209 rules for last / next visit,
 * completed visits and primary doctor, search on the patient's or primary doctor's name
 * (extra spaces ignored), doctor filter on the primary doctor, the most recent visit first,
 * { total, rows } 50 at a time. The real functions are tested on a local Postgres
 * (qa599-test.sql); this keeps the page tests on the same rules.
 */
const normalize = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const answerClinicPatientsPage = (
  visits: ClinicVisitFixture[],
  patients: PatientFixture[],
  doctors: ClinicPersonFixture[],
  args: Record<string, unknown> = {},
  now: Date = new Date()
) => {
  const live = visits.filter((v) => !v.is_deleted);
  const doctorName = new Map(doctors.map((d) => [d.user_id, d.full_name]));
  const profile = new Map(patients.map((p) => [p.user_id, p]));
  const doctorFilter = args.p_doctor_id ? String(args.p_doctor_id) : null;
  const term = normalize(args.p_search);
  const limit = Math.min(Math.max(Number(args.p_limit ?? 50), 1), 200);
  const offset = Math.max(Number(args.p_offset ?? 0), 0);

  const ids = [...new Set(live.map((v) => v.patient_id))];
  const chosen = ids
    .map((id) => {
      const own = live.filter((v) => v.patient_id === id);
      const summary = summarisePatientVisits(own, now);
      const latest = own.reduce((max, v) => (v.scheduled_at > max ? v.scheduled_at : max), '');
      const person = profile.get(id);
      return {
        latest,
        row: {
          patient_id: id,
          full_name: person?.full_name ?? null,
          phone: person?.phone ?? null,
          email: person?.email ?? null,
          date_of_birth: person?.date_of_birth ?? null,
          last_visit_at: summary.lastVisitAt,
          next_visit_at: summary.nextVisitAt,
          completed_visits: summary.completedVisits,
          primary_doctor_id: summary.primaryDoctorId,
          primary_doctor_name: summary.primaryDoctorId ? doctorName.get(summary.primaryDoctorId) ?? null : null,
        },
      };
    })
    .filter(({ row }) => !doctorFilter || row.primary_doctor_id === doctorFilter)
    .filter(({ row }) => !term || normalize(row.full_name).includes(term) || normalize(row.primary_doctor_name).includes(term))
    .sort((a, b) => b.latest.localeCompare(a.latest) || a.row.patient_id.localeCompare(b.row.patient_id));

  return { total: chosen.length, rows: chosen.slice(offset, offset + limit).map(({ row }) => row) };
};

export const answerClinicPatientsSummary = (visits: ClinicVisitFixture[], now: Date = new Date()) => {
  const live = visits.filter((v) => !v.is_deleted);
  const ids = [...new Set(live.map((v) => v.patient_id))];
  return {
    total_patients: ids.length,
    visited_this_month: ids.filter((id) =>
      isInCurrentClinicMonth(summarisePatientVisits(live.filter((v) => v.patient_id === id), now).lastVisitAt, now)
    ).length,
    upcoming_visits: countUpcomingVisits(live, now),
  };
};

export const answerClinicPatientVisits = (
  visits: ClinicVisitFixture[],
  doctors: ClinicPersonFixture[],
  args: Record<string, unknown> = {}
) => {
  const doctorName = new Map(doctors.map((d) => [d.user_id, d.full_name]));
  return visits
    .filter((v) => !v.is_deleted && v.patient_id === args.p_patient_id)
    .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at) || a.id.localeCompare(b.id))
    .slice(0, 200)
    .map((v) => ({
      id: v.id,
      scheduled_at: v.scheduled_at,
      status: v.status,
      doctor_id: v.doctor_id,
      doctor_name: doctorName.get(v.doctor_id) ?? null,
      chief_complaint: v.chief_complaint ?? null,
    }));
};

/** Wrap an rpc mock so the three clinic Patients functions answer from fixtures; other names go to the old mock. */
export const installClinicPatientsRpc = (
  rpc: Mock,
  getVisits: () => ClinicVisitFixture[],
  getPatients: () => PatientFixture[],
  getDoctors: () => ClinicPersonFixture[]
) => {
  const previous = rpc.getMockImplementation();
  rpc.mockImplementation((name: string, args: Record<string, unknown> = {}) => {
    if (name === 'clinic_list_patients_page') {
      return Promise.resolve({ data: answerClinicPatientsPage(getVisits(), getPatients(), getDoctors(), args), error: null });
    }
    if (name === 'clinic_patients_summary') {
      return Promise.resolve({ data: answerClinicPatientsSummary(getVisits()), error: null });
    }
    if (name === 'clinic_patient_visits') {
      return Promise.resolve({ data: answerClinicPatientVisits(getVisits(), getDoctors(), args), error: null });
    }
    return previous ? previous(name, args) : Promise.resolve({ data: null, error: null });
  });
};
