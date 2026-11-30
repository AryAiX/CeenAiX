import type { InsurancePreAuthorization } from '../../hooks';

type PreAuthTiming = Pick<InsurancePreAuthorization, 'status' | 'slaDueAt'>;

/** Waiting for a decision (approved and denied are final, QA-318). */
export const isPreAuthOpen = (item: Pick<InsurancePreAuthorization, 'status'>): boolean =>
  item.status === 'review' || item.status === 'overdue';

/**
 * QA-325: "overdue" was a saved status that nothing updated when the SLA time
 * passed. An open pre-auth is overdue once its SLA due time has passed; the
 * saved status is only used when the due time is missing or unreadable.
 */
export const isPreAuthOverdue = (item: PreAuthTiming, now: number = Date.now()): boolean => {
  if (!isPreAuthOpen(item)) return false;
  const due = Date.parse(item.slaDueAt);
  if (!Number.isFinite(due)) return item.status === 'overdue';
  return due < now;
};

/** Open pre-auths, overdue ones first, then by SLA due time. */
export const openPreAuthsByUrgency = <T extends PreAuthTiming>(items: ReadonlyArray<T>, now: number = Date.now()): T[] =>
  items
    .filter(isPreAuthOpen)
    .slice()
    .sort((a, b) => {
      const overdueDiff = Number(isPreAuthOverdue(b, now)) - Number(isPreAuthOverdue(a, now));
      if (overdueDiff !== 0) return overdueDiff;
      return (Date.parse(a.slaDueAt) || 0) - (Date.parse(b.slaDueAt) || 0);
    });

/** "2h 15m remaining" / "45 min overdue" for an open pre-auth. */
export const formatSlaRemaining = (slaDueAt: string, now: number = Date.now()): string => {
  const due = Date.parse(slaDueAt);
  if (!Number.isFinite(due)) return '—';
  const deltaMinutes = Math.round((due - now) / 60_000);
  const absolute = Math.abs(deltaMinutes);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;
  const label = hours > 0 ? `${hours}h ${minutes}m` : `${minutes} min`;
  return deltaMinutes < 0 ? `${label} overdue` : `${label} remaining`;
};
