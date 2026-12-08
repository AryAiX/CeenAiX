import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalNabidhEvent } from '../../hooks';
import i18n from '../../i18n';
import { LabNabidhSync } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderNabidh = (events: LabPortalNabidhEvent[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ nabidhEvents: events }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabNabidhSync />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const sent = (id: string, resourceType: string, referenceCode: string) =>
  labNabidhEvent({ id, resourceType, referenceCode, status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z' });

describe('NABIDH made-up content (QA-448)', () => {
  it('does not claim a live connection or real-time sync', () => {
    const page = renderNabidh([]);

    expect(page).not.toHaveTextContent(/Connected|Last sync|12 seconds|Real-time/);
  });

  it('counts the submitted FHIR resources from the real events', () => {
    const page = renderNabidh([
      sent('a', 'Observation', 'OBS-1'),
      sent('b', 'Observation', 'OBS-2'),
      sent('c', 'DiagnosticReport', 'LAB-DR-1'),
      sent('d', 'ImagingStudy', 'IMG-1'),
      labNabidhEvent({ id: 'e', resourceType: 'Observation', referenceCode: 'OBS-3', status: 'pending' }),
    ]);

    expect(page).not.toHaveTextContent(/3,241|189|47|28 ✅|25 ✅|ServiceRequest/);
    const lab = within(page).getAllByText('FHIR resources submitted')[0].parentElement as HTMLElement;
    expect(lab).toHaveTextContent('Observation2');
    expect(lab).toHaveTextContent('DiagnosticReport1');
    const rad = within(page).getAllByText('FHIR resources submitted')[1].parentElement as HTMLElement;
    expect(rad).toHaveTextContent('ImagingStudy1');
  });

  it('says when nothing has been submitted, and the failed card has no ✅', () => {
    const page = renderNabidh([labNabidhEvent({ status: 'failed' })]);

    expect(within(page).getAllByText('None submitted yet.')).toHaveLength(2);
    const failedCard = within(page).getByText('failed', { selector: 'div' }).parentElement as HTMLElement;
    expect(failedCard).not.toHaveTextContent('✅');
    expect(page).not.toHaveTextContent('Last bulk');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderNabidh([sent('a', 'Observation', 'OBS-1')]);

    expect(page).toHaveTextContent('موارد FHIR المُرسلة');
    expect(page).toHaveTextContent('السجل الصحي الوطني الموحد');
  });
});
