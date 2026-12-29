// QA-321: the browser here is NOT in Dubai, so "today" must still be the Dubai day.
process.env.TZ = 'America/New_York';

import { describe, expect, it } from 'vitest';
import type { InsuranceClaim, InsuranceMember, InsurancePreAuthorization } from '../../hooks';
import { formatChartMonth, insuranceDashboardFigures, monthOverMonthPercent, monthlyClaimsVolume } from './dashboard-figures';

// 2026-12-01 01:30 in Dubai, but still 2026-11-30 16:30 in New York.
const NOW = new Date('2026-11-30T21:30:00.000Z');

const claim = (id: string, submittedAt: string, amountAed: number): InsuranceClaim => ({
  id,
  externalRef: id,
  patientName: 'Demo',
  planName: 'Plan',
  planTier: null,
  claimType: null,
  providerName: 'Clinic',
  amountAed,
  status: 'submitted',
  submittedAt,
});

const preAuth = (
  id: string,
  status: InsurancePreAuthorization['status'],
  requestedAt: string,
  decisionAt: string | null
): InsurancePreAuthorization => ({
  id,
  externalRef: id,
  patientName: 'Demo',
  patientAge: null,
  patientGender: null,
  planTier: null,
  planLabel: null,
  clinicianName: 'Dr',
  providerName: 'Clinic',
  procedureName: 'Procedure',
  procedureIcdCode: null,
  priority: 'routine',
  status,
  requestedAmountAed: 100,
  approvedAmountAed: null,
  coverageLabel: null,
  coveragePercent: null,
  isCeenaixEprescribed: false,
  requestedAt,
  slaDueAt: requestedAt,
  requestType: null,
  decisionAt,
  decisionNote: null,
});

const member = (id: string, isActive: boolean): InsuranceMember => ({
  id,
  externalMemberId: id,
  patientName: 'Demo',
  planName: 'Plan',
  utilizationPercent: 0,
  claimCount: 0,
  riskLevel: 'low',
  isActive,
});

describe('insuranceDashboardFigures (QA-321)', () => {
  it('counts claims submitted on the Dubai day, not the browser day', () => {
    const figures = insuranceDashboardFigures(
      {
        claims: [
          claim('dubai-today', '2026-11-30T20:30:00.000Z', 450), // 00:30 Dubai, 1 Dec
          claim('dubai-yesterday', '2026-11-30T19:00:00.000Z', 900), // 23:00 Dubai, 30 Nov (still "today" in New York)
          claim('older', '2026-11-20T10:00:00.000Z', 1200),
        ],
        preAuthorizations: [],
        members: [],
      },
      NOW
    );
    expect(figures.claimsToday).toEqual({ count: 1, amountAed: 450 });
    expect(figures.todaysClaims.map((item) => item.id)).toEqual(['dubai-today']);
  });

  it('counts pre-auths approved / denied on the Dubai day; open ones never count', () => {
    const figures = insuranceDashboardFigures(
      {
        claims: [],
        preAuthorizations: [
          preAuth('a1', 'approved', '2026-11-30T18:00:00.000Z', '2026-11-30T20:45:00.000Z'),
          preAuth('d1', 'denied', '2026-11-30T18:00:00.000Z', '2026-11-30T21:00:00.000Z'),
          preAuth('a-yesterday', 'approved', '2026-11-30T10:00:00.000Z', '2026-11-30T19:30:00.000Z'),
          preAuth('open', 'review', '2026-11-30T20:00:00.000Z', null),
        ],
        members: [],
      },
      NOW
    );
    expect(figures.decidedToday).toEqual({ approved: 1, denied: 1 });
  });

  it('averages request-to-decision hours over the last 30 days only', () => {
    const figures = insuranceDashboardFigures(
      {
        claims: [],
        preAuthorizations: [
          preAuth('two-hours', 'approved', '2026-11-30T10:00:00.000Z', '2026-11-30T12:00:00.000Z'),
          preAuth('five-hours', 'denied', '2026-11-29T10:00:00.000Z', '2026-11-29T15:00:00.000Z'),
          preAuth('too-old', 'approved', '2026-10-01T00:00:00.000Z', '2026-10-05T00:00:00.000Z'),
          preAuth('open', 'overdue', '2026-11-30T00:00:00.000Z', null),
        ],
        members: [],
      },
      NOW
    );
    expect(figures.avgDecisionHours).toBe(3.5);
    expect(figures.decidedInWindow).toBe(2);
  });

  it('shows no average when nothing was decided', () => {
    const figures = insuranceDashboardFigures({ claims: [], preAuthorizations: [], members: [] }, NOW);
    expect(figures.avgDecisionHours).toBeNull();
    expect(figures.decidedInWindow).toBe(0);
  });

  it('counts active members from the member list', () => {
    const figures = insuranceDashboardFigures(
      { claims: [], preAuthorizations: [], members: [member('m1', true), member('m2', true), member('m3', false)] },
      NOW
    );
    expect(figures.members).toEqual({ active: 2, total: 3 });
  });
});

describe('monthlyClaimsVolume (QA-324)', () => {
  it('builds the last 6 Dubai months, current month last, from the claims', () => {
    // NOW is 1 Dec 2026 in Dubai (still 30 Nov in New York).
    const points = monthlyClaimsVolume(
      [
        claim('dec', '2026-11-30T20:30:00.000Z', 450), // 00:30 Dubai, 1 Dec
        claim('nov-a', '2026-11-30T19:00:00.000Z', 900), // 23:00 Dubai, 30 Nov
        claim('nov-b', '2026-11-01T08:00:00.000Z', 100),
        claim('oct', '2026-10-31T19:30:00.000Z', 1000), // 23:30 Dubai, 31 Oct
        claim('too-old', '2026-05-15T08:00:00.000Z', 5000),
      ],
      NOW
    );
    expect(points.map((point) => point.key)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(points.map((point) => point.claimsCount)).toEqual([0, 0, 0, 1, 2, 1]);
    expect(points.map((point) => point.claimsValueAed)).toEqual([0, 0, 0, 1000, 1000, 450]);
    expect(points.filter((point) => point.isCurrentMonth).map((point) => point.key)).toEqual(['2026-12']);
  });

  it('crosses the year boundary', () => {
    const points = monthlyClaimsVolume([], new Date('2026-02-10T08:00:00.000Z'), 4);
    expect(points.map((point) => point.key)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('works out the change against the month before, or null without data', () => {
    const [prev, current] = monthlyClaimsVolume(
      [claim('a', '2026-10-10T08:00:00.000Z', 1000), claim('b', '2026-11-10T08:00:00.000Z', 1250)],
      new Date('2026-11-20T08:00:00.000Z'),
      2
    );
    expect(monthOverMonthPercent(current, prev)).toBe(25);
    expect(monthOverMonthPercent(prev, { ...prev, claimsValueAed: 0 })).toBeNull();
  });

  it('names the month without using the browser time zone', () => {
    expect(formatChartMonth(2026, 12)).toBe('Dec');
    expect(formatChartMonth(2026, 1, 'en', 'long')).toBe('January');
  });
});
