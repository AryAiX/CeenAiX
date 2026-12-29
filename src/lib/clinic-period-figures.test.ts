import { describe, expect, it } from 'vitest';
import { changeOfNumber, changeOfShare, clinicPeriodFigures, doctorShares, sharePercent, type PeriodVisit } from './clinic-period-figures';

// 24 Nov 2026, 12:00 in Dubai. Last 30 days: 26 Oct to 24 Nov. The 30 days before: 26 Sep to 25 Oct.
const NOW = new Date('2026-11-24T08:00:00Z');
let seq = 0;
const visit = (scheduled_at: string, status = 'completed', patient_id = 'p1', price_amount: number | string | null = null): PeriodVisit => ({
  id: `v${(seq += 1)}`,
  doctor_id: 'd1',
  patient_id,
  scheduled_at,
  status,
  price_amount,
});

describe('clinicPeriodFigures (QA-636)', () => {
  it('uses whole Dubai days, with today, and compares with the same number of days before', () => {
    const { current, previous } = clinicPeriodFigures(
      [
        visit('2026-10-25T19:59:00Z', 'completed', 'before'), // 25 Oct 23:59 Dubai
        visit('2026-10-25T20:00:00Z', 'completed', 'first'), // 26 Oct 00:00 Dubai
        visit('2026-11-24T19:59:00Z', 'scheduled', 'tonight'), // today 23:59 Dubai
        visit('2026-11-24T20:00:00Z', 'scheduled', 'tomorrow'),
        visit('2026-09-25T20:00:00Z', 'completed', 'oldest'), // 26 Sep 00:00 Dubai
        visit('2026-09-25T19:59:00Z', 'completed', 'too old'),
      ],
      30,
      NOW
    );
    expect(current).toMatchObject({ booked: 2, completed: 1, open: 1 });
    expect(previous).toMatchObject({ booked: 2, completed: 2 });
  });

  it('no-show rate leaves out cancelled and open visits; cancellation rate is of all booked', () => {
    const { current } = clinicPeriodFigures(
      ['completed', 'completed', 'completed', 'no_show', 'cancelled', 'cancelled', 'scheduled', 'confirmed', 'in_progress'].map((status) =>
        visit('2026-11-10T06:00:00Z', status)
      ),
      30,
      NOW
    );
    expect(current.noShowShare).toEqual({ part: 1, whole: 4 });
    expect(current.cancelledShare).toEqual({ part: 2, whole: 9 });
    expect(current.open).toBe(3);
  });

  it('a patient is new when their first completed visit here is in the period', () => {
    const { current, previous } = clinicPeriodFigures(
      [
        visit('2026-11-01T06:00:00Z', 'completed', 'new'),
        visit('2026-11-08T06:00:00Z', 'completed', 'new'),
        visit('2025-01-01T06:00:00Z', 'completed', 'back'),
        visit('2026-11-02T06:00:00Z', 'completed', 'back'),
        // Missed the first visit long ago: the first completed one is what counts.
        visit('2026-01-01T06:00:00Z', 'no_show', 'missed'),
        visit('2026-11-03T06:00:00Z', 'completed', 'missed'),
        visit('2026-11-04T06:00:00Z', 'cancelled', 'never came'),
        visit('2026-10-01T06:00:00Z', 'completed', 'october'),
        visit('2026-11-05T06:00:00Z', 'completed', 'october'),
      ],
      30,
      NOW
    );
    expect(current).toMatchObject({ newPatients: 2, returningPatients: 2 });
    expect(previous).toMatchObject({ newPatients: 1, returningPatients: 0 });
  });

  it('booked value uses saved prices, without cancelled visits and no-shows', () => {
    const at = '2026-11-10T06:00:00Z';
    const { current } = clinicPeriodFigures(
      [
        visit(at, 'completed', 'a', '250.50'),
        visit(at, 'scheduled', 'b', 100),
        visit(at, 'completed', 'c', 0),
        visit(at, 'completed', 'd', null),
        visit(at, 'cancelled', 'e', 900),
        visit(at, 'no_show', 'f', 900),
      ],
      30,
      NOW
    );
    expect(current).toMatchObject({ bookedValue: 350.5, withoutPrice: 1 });
    expect(clinicPeriodFigures([visit(at)], 30, NOW).current).toMatchObject({ bookedValue: null, withoutPrice: 1 });
  });

  it('busiest hours are clinic hours, without gaps and without cancelled visits', () => {
    const { hours } = clinicPeriodFigures(
      [visit('2026-11-10T05:30:00Z'), visit('2026-11-11T05:00:00Z'), visit('2026-11-10T07:00:00Z', 'no_show'), visit('2026-11-10T12:00:00Z', 'cancelled')],
      30,
      NOW
    );
    expect(hours).toEqual([
      { hour: 9, count: 2 },
      { hour: 10, count: 0 },
      { hour: 11, count: 1 },
    ]);
  });

  it('an empty clinic, and an empty period before', () => {
    expect(clinicPeriodFigures([], 30, NOW)).toMatchObject({ current: { booked: 0, bookedValue: null }, previous: null, hours: [] });
    expect(clinicPeriodFigures([visit('2026-11-10T06:00:00Z')], 30, NOW).previous).toBeNull();
  });
});

describe('percentages and changes (QA-636)', () => {
  it('shows a percentage from 10 visits', () => {
    expect(sharePercent({ part: 3, whole: 9 })).toBeNull();
    expect(sharePercent({ part: 3, whole: 10 })).toBe(30);
  });

  it('compares numbers in percent, or as a difference when there are few visits', () => {
    expect(changeOfNumber(15, 12, true)).toEqual({ unit: 'percent', value: 25 });
    expect(changeOfNumber(6, 4, false)).toEqual({ unit: 'count', value: 2 });
    expect(changeOfNumber(3, 0, true)).toEqual({ unit: 'count', value: 3 });
  });

  it('compares rates in points, and only when both are percentages', () => {
    expect(changeOfShare({ part: 1, whole: 10 }, { part: 3, whole: 20 })).toEqual({ unit: 'points', value: -5 });
    expect(changeOfShare({ part: 1, whole: 10 }, { part: 3, whole: 9 })).toBeNull();
  });

  it('gives each doctor their own shares', () => {
    const shares = doctorShares([visit('2026-11-10T06:00:00Z'), visit('2026-11-10T06:00:00Z', 'no_show'), { ...visit('2026-11-10T06:00:00Z', 'cancelled'), doctor_id: 'd2' }]);
    expect(shares.get('d1')).toEqual({ noShow: { part: 1, whole: 2 }, cancelled: { part: 0, whole: 2 } });
    expect(shares.get('d2')).toEqual({ noShow: { part: 0, whole: 0 }, cancelled: { part: 1, whole: 1 } });
  });
});
