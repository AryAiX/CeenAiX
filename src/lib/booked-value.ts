/**
 * QA-637 (Q1, decided by Parnia on 24 Dec 2026): booked value, which is not a payment. It is the AED
 * price saved on a visit when it was booked (CLN-05); cancelled visits and no-shows are left out.
 * The database works out the periods (doctor_booked_value / admin_booked_value); this file has the
 * same rule for the visits a page already holds (today, this week).
 */
export const BOOKED_VALUE_DAYS = [30, 90, 365] as const;
export type BookedValueDays = (typeof BOOKED_VALUE_DAYS)[number];

export interface PricedVisit {
  status: string;
  price_amount?: number | string | null;
  price_currency?: string | null;
}

export interface BookedValue {
  /** AED, or null when none of the visits has a saved price. */
  value: number | null;
  /** Visits that count: not cancelled and not a no-show. */
  visits: number;
  /** Visits left out of the value because no AED price was saved. */
  withoutPrice: number;
}

/** The price saved at booking in AED, or null when none was saved. */
export const savedPrice = ({ price_amount: amount, price_currency: currency }: Omit<PricedVisit, 'status'>): number | null => {
  if (amount === null || amount === undefined || amount === '' || currency !== 'AED') return null;
  const price = Number(amount);
  return Number.isFinite(price) ? price : null;
};

export function bookedValueOf(visits: PricedVisit[]): BookedValue {
  const counted = visits.filter((visit) => visit.status !== 'cancelled' && visit.status !== 'no_show');
  const prices = counted.map(savedPrice).filter((price): price is number => price !== null);
  return {
    value: prices.length > 0 ? prices.reduce((total, price) => total + price, 0) : null,
    visits: counted.length,
    withoutPrice: counted.length - prices.length,
  };
}

export interface BookedValuePlace extends BookedValue {
  /** null: visits booked without a clinic. */
  facilityId: string | null;
  organizationId: string | null;
  name: string | null;
}

export interface BookedValueReport {
  /** First and last Dubai day of the period (YYYY-MM-DD). */
  from: string;
  to: string;
  current: BookedValue;
  /** The same number of days before. */
  previous: BookedValue;
  places: BookedValuePlace[];
}

interface BookedValueJson {
  booked_value: number | string | null;
  visits: number;
  without_price: number;
}

interface BookedValueReportJson {
  from: string;
  to: string;
  current: BookedValueJson;
  previous: BookedValueJson;
  places: (BookedValueJson & { facility_id: string | null; organization_id: string | null; name: string | null })[];
}

const toBookedValue = (json: BookedValueJson): BookedValue => ({
  value: json.booked_value === null ? null : Number(json.booked_value),
  visits: Number(json.visits),
  withoutPrice: Number(json.without_price),
});

export const toBookedValueReport = (json: BookedValueReportJson): BookedValueReport => ({
  from: json.from,
  to: json.to,
  current: toBookedValue(json.current),
  previous: toBookedValue(json.previous),
  places: json.places.map((place) => ({
    ...toBookedValue(place),
    facilityId: place.facility_id,
    organizationId: place.organization_id,
    name: place.name,
  })),
});

/** Booked value per organization: an organization can have more than one clinic. */
export function bookedValueByOrganization(places: BookedValuePlace[]): Map<string, BookedValue> {
  const totals = new Map<string, BookedValue>();
  for (const place of places) {
    if (!place.organizationId) continue;
    const total = totals.get(place.organizationId) ?? { value: null, visits: 0, withoutPrice: 0 };
    totals.set(place.organizationId, {
      value: place.value === null ? total.value : (total.value ?? 0) + place.value,
      visits: total.visits + place.visits,
      withoutPrice: total.withoutPrice + place.withoutPrice,
    });
  }
  return totals;
}
