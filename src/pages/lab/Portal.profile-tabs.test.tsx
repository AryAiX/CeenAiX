import { fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabFacilityMeta, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabProfile } from './Portal';
import { labImagingStudy, labNabidhEvent, labPortalData, labSample } from './test-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const meta: LabFacilityMeta = {
  shortCode: 'QA',
  arabicName: null,
  facilityType: null,
  operatingHours: null,
  website: null,
  ceenaixIntegration: 'Orders and results',
  dhaLabLicense: 'DHA-LAB-TEST',
  dhaLabExpiry: 'Mar 2027',
  dhaLabAccreditations: 'CAP Accredited ✅ | ISO 15189:2022 ✅',
  dhaRadiologyLicense: 'DHA-RAD-TEST',
  dhaRadiologyExpiry: null,
  dhaRadiologyAccreditations: null,
  nabidhVendorId: 'NABIDH-VENDOR-TEST',
  radiologistName: null,
  radiologistCredentials: null,
  technicianName: null,
  technicianCredentials: null,
};

const renderProfile = (overrides: Partial<LabPortalData> = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      facilityMeta: meta,
      samples: [
        labSample({ id: 's1', testNames: ['Glucose', 'HbA1c'] }),
        labSample({ id: 's2', testNames: ['Glucose'] }),
      ],
      imagingStudies: [
        labImagingStudy({ id: 'i1', accession: 'A1', studyName: 'CT Chest', status: 'released' }),
        labImagingStudy({ id: 'i2', accession: 'A2', studyName: 'MRI Knee', status: 'rejected' }),
      ],
      nabidhEvents: [
        labNabidhEvent({ id: 'n1', referenceCode: 'N1', status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z' }),
        labNabidhEvent({ id: 'n2', referenceCode: 'N2', status: 'failed' }),
      ],
      ...overrides,
    }),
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

const openTab = (page: HTMLElement, name: string) => {
  fireEvent.click(within(page).getByRole('tab', { name }));
  return within(page).getByRole('tabpanel');
};

describe('Lab profile tabs (QA-456)', () => {
  it('each tab shows its own content', () => {
    const page = renderProfile();

    expect(within(page).getByRole('tab', { name: '🏥 Facility info' })).toHaveAttribute('aria-selected', 'true');
    const lab = openTab(page, '🧪 Lab accreditation');
    expect(lab).toHaveTextContent('DHA-LAB-TEST');
    expect(within(lab).getAllByRole('listitem')).toHaveLength(2);
    expect(lab).toHaveTextContent('CAP Accredited');
    expect(lab).toHaveTextContent('ISO 15189:2022');
    expect(lab).not.toHaveTextContent('Accredited ✅');

    const rad = openTab(page, '🩻 Radiology accreditation');
    expect(rad).toHaveTextContent('DHA-RAD-TEST');
    expect(rad).toHaveTextContent('No expiry date recorded');
    expect(rad).toHaveTextContent('None recorded.');
  });

  it('the tests & imaging tab lists what the lab has received, from real orders', () => {
    const page = renderProfile();
    const menu = openTab(page, '📋 Tests & imaging');

    expect(menu).toHaveTextContent('Lab tests (2)');
    expect(within(menu).getByText('Glucose').closest('li')).toHaveTextContent('ordered 2 times');
    expect(within(menu).getByText('HbA1c').closest('li')).toHaveTextContent('ordered 1 time');
    expect(menu).toHaveTextContent('Imaging studies (1)');
    expect(menu).toHaveTextContent('CT Chest');
    expect(menu).not.toHaveTextContent('MRI Knee');
  });

  it('the integrations tab shows the recorded vendor ID and real NABIDH figures', () => {
    const page = renderProfile();
    const integrations = openTab(page, '⚙️ Integrations');

    expect(integrations).toHaveTextContent('NABIDH-VENDOR-TEST');
    expect(integrations).toHaveTextContent('Sent to NABIDH: 1 of 2 records');
    expect(integrations).toHaveTextContent('0 pending · 1 failed');
    expect(integrations).toHaveTextContent('Orders and results');
    expect(within(integrations).getByRole('link', { name: 'Open the NABIDH page' })).toHaveAttribute('href', '/lab/nabidh');
  });

  it('arrow keys move between tabs', () => {
    const page = renderProfile();
    const first = within(page).getByRole('tab', { name: '🏥 Facility info' });
    first.focus();

    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(within(page).getByRole('tab', { name: '🧪 Lab accreditation' })).toHaveFocus();
    expect(within(page).getByRole('tab', { name: '🧪 Lab accreditation' })).toHaveAttribute('aria-selected', 'true');
  });

  it('does not fill in details that are not recorded', () => {
    const page = renderProfile({ facilityMeta: null });

    expect(page).not.toHaveTextContent(/Diagnostic Centre|24\/7|✅/);
    // The initials come from the facility name ("QA Test Lab"), not "DM".
    expect(page).toHaveTextContent('QT');
    expect(within(page).getByText('Opening hours').parentElement).toHaveTextContent('—');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderProfile();

    expect(within(page).getByRole('tab', { name: '📋 التحاليل والأشعة' })).toBeInTheDocument();
    const menu = openTab(page, '📋 التحاليل والأشعة');
    expect(within(menu).getByText('Glucose').closest('li')).toHaveTextContent('طُلب مرتين');
  });
});
