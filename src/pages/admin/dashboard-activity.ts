import type { Organization } from '../../types';

/** QA-611 (B-A08): helpers for the dashboard's Recent activity and Organizations by city cards. */
export const RECENT_ACTIVITY_ROWS = 10;
export const ORG_KINDS = ['hospital', 'clinic', 'lab', 'pharmacy', 'insurance'] as const;

export interface CityCount {
  /** The city as recorded (first spelling seen), or null when none is set. */
  city: string | null;
  total: number;
  byKind: Partial<Record<(typeof ORG_KINDS)[number], number>>;
}

/** Organizations that are not archived, counted by city (most first, then by name; no city last). */
export const organizationsByCity = (organizations: readonly Organization[]): CityCount[] => {
  const groups = new Map<string, CityCount>();
  organizations
    .filter((org) => org.status !== 'archived')
    .forEach((org) => {
      const city = (org.city ?? '').trim().replace(/\s+/g, ' ');
      const key = city.toLowerCase();
      const group = groups.get(key) ?? { city: city || null, total: 0, byKind: {} };
      group.total += 1;
      const kind = org.kind as (typeof ORG_KINDS)[number];
      group.byKind[kind] = (group.byKind[kind] ?? 0) + 1;
      groups.set(key, group);
    });
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.city === null) - Number(b.city === null) || b.total - a.total || (a.city ?? '').localeCompare(b.city ?? '')
  );
};
