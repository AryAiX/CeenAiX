import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabFacilityMeta } from '../../hooks';
import i18n from '../../i18n';
import { licenceLastValidDay, licenceStatus } from './licence-status';
import { LabProfile } from './Portal';
import { labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 02:00 on 9 Dec in Dubai (still 8 Dec in New York).
  vi.setSystemTime(new Date('2026-12-08T22:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const meta = (overrides: Partial<LabFacilityMeta>): LabFacilityMeta => ({
  shortCode: 'QA',
  arabicName: null,
  facilityType: null,
  operatingHours: null,
  website: null,
  ceenaixIntegration: null,
  dhaLabLicense: 'DHA-LAB-TEST',
  dhaLabExpiry: null,
  dhaLabAccreditations: null,
  dhaRadiologyLicense: 'DHA-RAD-TEST',
  dhaRadiologyExpiry: null,
  dhaRadiologyAccreditations: null,
  nabidhVendorId: null,
  radiologistName: null,
  radiologistCredentials: null,
  technicianName: null,
  technicianCredentials: null,
  ...overrides,
});

const renderProfile = (facilityMeta: LabFacilityMeta) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ facilityMeta }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabProfile />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('DHA licence status (QA-455)', () => {
  it('reads the recorded expiry', () => {
    expect(licenceLastValidDay('Dec 2026')).toBe('2026-12-31');
    expect(licenceLastValidDay('February 2028')).toBe('2028-02-29');
    expect(licenceLastValidDay('2027-03-15')).toBe('2027-03-15');
    expect(licenceLastValidDay('soon')).toBeNull();
    expect(licenceStatus('Nov 2026', '2026-12-09')).toBe('expired');
    expect(licenceStatus('2026-12-08', '2026-12-09')).toBe('expired');
    expect(licenceStatus('Dec 2026', '2026-12-09')).toBe('expiring');
    expect(licenceStatus('Mar 2027', '2026-12-09')).toBe('valid');
    expect(licenceStatus('soon', '2026-12-09')).toBe('unknown');
    expect(licenceStatus(null, '2026-12-09')).toBe('missing');
  });

  it('does not show an expired licence as valid', () => {
    // 8 Dec has ended in Dubai.
    const page = renderProfile(meta({ dhaLabExpiry: '2026-12-08', dhaRadiologyExpiry: 'Mar 2027' }));

    expect(page).toHaveTextContent('❌ Expired — 2026-12-08');
    expect(page).toHaveTextContent('✅ Valid — expires Mar 2027');
  });

  it('warns before expiry, and never shows ✅ without a date', () => {
    const page = renderProfile(meta({ dhaLabExpiry: 'Dec 2026', dhaRadiologyExpiry: null }));

    expect(page).toHaveTextContent('⚠️ Expires soon — Dec 2026');
    expect(page).toHaveTextContent('No expiry date recorded');
    expect(page).not.toHaveTextContent('Valid — expires —');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderProfile(meta({ dhaLabExpiry: 'Nov 2026' }));

    expect(page).toHaveTextContent('❌ منتهي — Nov 2026');
  });
});
