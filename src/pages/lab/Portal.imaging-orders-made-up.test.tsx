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

import { useLabOpsPortal, type LabPortalImagingStudy } from '../../hooks';
import i18n from '../../i18n';
import { LabImagingOrders } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
});

afterEach(async () => {
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderOrders = (study: LabPortalImagingStudy) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: [study] }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabImagingOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Imaging orders made-up content (QA-435)', () => {
  it('shows the real accession and the real date in Dubai time', () => {
    // 20:00 UTC on 3 Dec = 00:00 on 4 Dec in Dubai.
    const page = renderOrders(labImagingStudy({ status: 'ordered', accession: 'MRI-0042', scheduledAt: '2026-12-03T20:00:00.000Z' }));

    expect(page).toHaveTextContent('MRI-0042');
    expect(page).not.toHaveTextContent('IORD');
    expect(page).toHaveTextContent('Dec 4 · 00:00');
    expect(page).not.toHaveTextContent(/Today/);
  });

  it('does not invent a source, a verified licence, a specialty, contrast or prep', () => {
    const page = renderOrders(labImagingStudy({
      status: 'ordered',
      sourceLabel: null,
      doctorSpecialty: null,
      doctorDhaLicense: 'DHA-TEST-1',
      contrast: null,
      prepInstructions: null,
      roomsAvailableSummary: '2 rooms free',
    }));

    const card = page.querySelector('article') as HTMLElement;
    expect(card).not.toHaveTextContent(/CeenAiX ePrescription|Clinician|Contrast: No|No prep required|✅/);
    expect(card).toHaveTextContent('DHA-TEST-1');
    expect(card).toHaveTextContent('2 rooms free');
  });

  it('shows contrast, prep and source when they are recorded', () => {
    const page = renderOrders(labImagingStudy({
      status: 'ordered',
      sourceLabel: 'Walk-in',
      contrast: 'IV gadolinium',
      prepInstructions: 'Fast for 4 hours',
    }));

    expect(page).toHaveTextContent('Walk-in');
    expect(page).toHaveTextContent('Contrast: IV gadolinium');
    expect(page).toHaveTextContent('Prep: Fast for 4 hours');
  });
});
