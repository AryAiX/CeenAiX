import type { LabPortalEquipment, LabPortalQcRun } from '../../hooks';
import { clinicDateKey, clinicTodayKey } from '../../lib/clinic-booking-time';

/**
 * QA-608 (B-L03): the instruments a result can be recorded on, and each instrument's QC status.
 * QC runs name their instrument (lab_portal_qc_runs.instrument_name), so they are matched by
 * name within the laboratory department.
 */
export interface ResultInstrumentOption {
  id: string;
  name: string;
  /** The saved instrument is no longer online (kept so the saved value still shows). */
  notOnline: boolean;
}

/** The lab's online laboratory instruments by name, plus the saved one when it is not online now. */
export const resultInstrumentOptions = (
  equipment: readonly LabPortalEquipment[],
  savedId: string | null | undefined
): ResultInstrumentOption[] => {
  const online = equipment
    .filter((item) => item.department === 'laboratory' && item.status === 'online')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) => ({ id: item.id, name: item.name, notOnline: false }));
  if (savedId && !online.some((item) => item.id === savedId)) {
    const saved = equipment.find((item) => item.id === savedId);
    online.push({ id: savedId, name: saved?.name ?? '—', notOnline: true });
  }
  return online;
};

export interface InstrumentQcStatus {
  /** The newest QC run on this instrument (any day), or null when it has none. */
  latest: LabPortalQcRun | null;
  /** The newest run today (Dubai) failed. */
  failedToday: boolean;
  /** A run failed earlier today and a later one did not. */
  failedEarlierToday: boolean;
  ranToday: boolean;
}

export const instrumentQcStatus = (
  instrumentName: string,
  qcRuns: readonly LabPortalQcRun[],
  todayKey: string = clinicTodayKey()
): InstrumentQcStatus => {
  const runs = qcRuns
    .filter((run) => run.department === 'laboratory' && run.instrumentName === instrumentName)
    .sort((a, b) => b.runAt.localeCompare(a.runAt));
  const today = runs.filter((run) => clinicDateKey(run.runAt) === todayKey);
  const failedToday = today[0]?.status === 'failed';
  return {
    latest: runs[0] ?? null,
    failedToday,
    failedEarlierToday: !failedToday && today.some((run) => run.status === 'failed'),
    ranToday: today.length > 0,
  };
};
