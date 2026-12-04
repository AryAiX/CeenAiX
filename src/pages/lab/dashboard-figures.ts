import type { LabPortalNabidhEvent } from '../../hooks';

export type NabidhDepartment = 'lab' | 'radiology';

/**
 * Which department a NABIDH record belongs to: imaging studies and radiology
 * reports (reference with "RAD") are radiology; observations and other
 * diagnostic reports are lab. Anything else counts in the total only.
 */
export const nabidhDepartment = (event: Pick<LabPortalNabidhEvent, 'resourceType' | 'referenceCode'>): NabidhDepartment | null => {
  if (event.resourceType === 'ImagingStudy') return 'radiology';
  if (event.resourceType === 'DiagnosticReport') {
    return event.referenceCode.toUpperCase().includes('RAD') ? 'radiology' : 'lab';
  }
  if (event.resourceType === 'Observation') return 'lab';
  return null;
};

export interface NabidhLineFigures {
  submitted: number;
  total: number;
  /** Whole percent sent, or null when there is nothing to send. */
  percent: number | null;
}

export interface NabidhSummary {
  lab: NabidhLineFigures;
  radiology: NabidhLineFigures;
  total: number;
  pending: number;
  failed: number;
}

const line = (events: LabPortalNabidhEvent[]): NabidhLineFigures => {
  const submitted = events.filter((event) => event.status === 'submitted').length;
  return {
    submitted,
    total: events.length,
    percent: events.length === 0 ? null : Math.round((submitted / events.length) * 100),
  };
};

/**
 * QA-387: the NABIDH card showed the same all-records figures on the Lab and the
 * Radiology lines, 0% when nothing was pending, and left failed records out.
 */
export const summarizeNabidh = (events: LabPortalNabidhEvent[]): NabidhSummary => ({
  lab: line(events.filter((event) => nabidhDepartment(event) === 'lab')),
  radiology: line(events.filter((event) => nabidhDepartment(event) === 'radiology')),
  total: events.length,
  pending: events.filter((event) => event.status === 'pending').length,
  failed: events.filter((event) => event.status === 'failed').length,
});
