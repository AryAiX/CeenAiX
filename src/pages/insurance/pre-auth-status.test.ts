import { describe, expect, it } from 'vitest';
import { formatSlaRemaining, isPreAuthOpen, isPreAuthOverdue, openPreAuthsByUrgency } from './pre-auth-status';

const NOW = Date.parse('2026-11-30T10:00:00.000Z');

describe('pre-auth status rules (QA-325)', () => {
  it('only review / overdue are open', () => {
    expect(isPreAuthOpen({ status: 'review' })).toBe(true);
    expect(isPreAuthOpen({ status: 'overdue' })).toBe(true);
    expect(isPreAuthOpen({ status: 'approved' })).toBe(false);
    expect(isPreAuthOpen({ status: 'denied' })).toBe(false);
  });

  it('overdue comes from the SLA time, not the saved status', () => {
    expect(isPreAuthOverdue({ status: 'review', slaDueAt: '2026-11-30T09:59:00.000Z' }, NOW)).toBe(true);
    expect(isPreAuthOverdue({ status: 'overdue', slaDueAt: '2026-11-30T12:00:00.000Z' }, NOW)).toBe(false);
    expect(isPreAuthOverdue({ status: 'approved', slaDueAt: '2026-11-01T00:00:00.000Z' }, NOW)).toBe(false);
  });

  it('falls back to the saved status when the SLA time is unreadable', () => {
    expect(isPreAuthOverdue({ status: 'overdue', slaDueAt: 'not a date' }, NOW)).toBe(true);
    expect(isPreAuthOverdue({ status: 'review', slaDueAt: '' }, NOW)).toBe(false);
  });

  it('sorts open pre-auths overdue first, then by SLA time', () => {
    const rows = [
      { id: 'later', status: 'review' as const, slaDueAt: '2026-11-30T15:00:00.000Z' },
      { id: 'done', status: 'approved' as const, slaDueAt: '2026-11-01T00:00:00.000Z' },
      { id: 'soon', status: 'review' as const, slaDueAt: '2026-11-30T11:00:00.000Z' },
      { id: 'late', status: 'review' as const, slaDueAt: '2026-11-30T09:00:00.000Z' },
    ];
    expect(openPreAuthsByUrgency(rows, NOW).map((row) => row.id)).toEqual(['late', 'soon', 'later']);
  });

  it('formats the time left or overdue', () => {
    expect(formatSlaRemaining('2026-11-30T12:15:00.000Z', NOW)).toBe('2h 15m remaining');
    expect(formatSlaRemaining('2026-11-30T09:15:00.000Z', NOW)).toBe('45 min overdue');
    expect(formatSlaRemaining('bad', NOW)).toBe('—');
  });
});
