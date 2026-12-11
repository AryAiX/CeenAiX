import type { AppointmentStatus } from '../types/enums';

/**
 * How a visit reads to the patient (Parnia's review #17, Dec 2026).
 *
 * The database status alone is not enough: a visit stays `scheduled` or `confirmed` after its time has passed if
 * nobody checked the patient in. Those past visits used to show "Scheduled" under Past activity while the
 * Completed tab said 0. Now every visit falls into exactly one bucket, so the tab counts always add up:
 * - upcoming: still to come, or happening now (until its end time)
 * - completed: attended (completed, or started and now over)
 * - missed: the time has passed with no check-in, or the clinic marked a no-show
 * - cancelled
 *
 * Display only: nothing is written back to the visit.
 */
export type PatientVisitBucket = 'upcoming' | 'completed' | 'missed' | 'cancelled';

interface VisitLike {
  status: AppointmentStatus;
  scheduled_at: string;
  duration_minutes?: number | null;
}

export const DEFAULT_VISIT_MINUTES = 30;

export const visitEndMs = (visit: VisitLike): number =>
  new Date(visit.scheduled_at).getTime() + (visit.duration_minutes || DEFAULT_VISIT_MINUTES) * 60_000;

export function patientVisitBucket(visit: VisitLike, now: number = Date.now()): PatientVisitBucket {
  switch (visit.status) {
    case 'cancelled':
      return 'cancelled';
    case 'no_show':
      return 'missed';
    case 'completed':
      return 'completed';
    case 'in_progress':
      return now <= visitEndMs(visit) ? 'upcoming' : 'completed';
    default:
      // scheduled / confirmed: still on until the visit's end time, then missed (nobody checked the patient in)
      return now <= visitEndMs(visit) ? 'upcoming' : 'missed';
  }
}
