import { describe, expect, it } from 'vitest';
import { bookedValueByOrganization, bookedValueOf, savedPrice, type BookedValuePlace } from './booked-value';

const visit = (status: string, price_amount: number | string | null, price_currency: string | null = 'AED') => ({
  status,
  price_amount,
  price_currency,
});

describe('booked value rules (QA-637)', () => {
  it('adds the saved prices and leaves out cancelled visits and no-shows', () => {
    expect(
      bookedValueOf([visit('completed', 300), visit('scheduled', '150.50'), visit('cancelled', 1000), visit('no_show', 1000)])
    ).toEqual({ value: 450.5, visits: 2, withoutPrice: 0 });
  });

  it('counts a visit without a saved AED price, and never as AED 0', () => {
    expect(bookedValueOf([visit('completed', null, null), visit('completed', 200, 'USD')])).toEqual({
      value: null,
      visits: 2,
      withoutPrice: 2,
    });
    expect(bookedValueOf([visit('completed', 0)])).toEqual({ value: 0, visits: 1, withoutPrice: 0 });
    expect(savedPrice({})).toBeNull();
  });

  it('adds the clinics of one organization and skips visits without one', () => {
    const place = (organizationId: string | null, value: number | null, withoutPrice = 0): BookedValuePlace => ({
      facilityId: 'f',
      organizationId,
      name: 'Clinic',
      value,
      visits: 2,
      withoutPrice,
    });
    const totals = bookedValueByOrganization([place('o1', 100), place('o1', 50.5), place('o1', null, 2), place('o2', null, 2), place(null, 70)]);
    expect([...totals]).toEqual([
      ['o1', { value: 150.5, visits: 6, withoutPrice: 2 }],
      ['o2', { value: null, visits: 2, withoutPrice: 2 }],
    ]);
  });
});
