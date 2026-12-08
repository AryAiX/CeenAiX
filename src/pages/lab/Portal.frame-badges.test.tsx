import { render, screen, within } from '@testing-library/react';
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
import { LabProfile } from './Portal';
import { labPortalData } from './test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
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
  dhaLabLicense: null,
  dhaLabExpiry: null,
  dhaLabAccreditations: null,
  dhaRadiologyLicense: null,
  dhaRadiologyExpiry: null,
  dhaRadiologyAccreditations: null,
  nabidhVendorId: null,
  radiologistName: null,
  radiologistCredentials: null,
  technicianName: null,
  technicianCredentials: null,
  ...overrides,
});

const renderSidebar = (facilityMeta: LabFacilityMeta) => {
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
  return screen.getByRole('complementary');
};

describe('Side menu licence badges (QA-460)', () => {
  it('shows the real licence status, not always ✅', () => {
    const sidebar = renderSidebar(meta({ dhaLabExpiry: 'Nov 2026', dhaRadiologyExpiry: 'Mar 2027' }));

    expect(sidebar).toHaveTextContent('DHA Lab ❌ expired');
    expect(sidebar).toHaveTextContent('DHA Radiology ✅');
    expect(sidebar).not.toHaveTextContent('DHA Licensed');
  });

  it('says when a licence has no expiry recorded, or expires soon', () => {
    const sidebar = renderSidebar(meta({ dhaLabExpiry: 'Dec 2026', dhaRadiologyExpiry: null }));

    expect(sidebar).toHaveTextContent('DHA Lab ⚠️ expires soon');
    expect(sidebar).toHaveTextContent('DHA Radiology: no expiry recorded');
  });

  it('has no fixed shift or version text', () => {
    const sidebar = renderSidebar(meta({}));

    expect(sidebar).not.toHaveTextContent(/Day Shift|v2\.4\.1|Production/);
    expect(within(sidebar).getByText('Test Lab User')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const sidebar = renderSidebar(meta({ dhaLabExpiry: 'Nov 2026' }));

    expect(sidebar).toHaveTextContent('ترخيص المختبر ❌ منتهي');
  });
});
