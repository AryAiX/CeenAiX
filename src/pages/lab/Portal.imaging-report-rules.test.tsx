import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
// QA-641: the image link has its own tests.
vi.mock('./ViewerLinkCard', () => ({ ViewerLinkCard: () => null }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalImagingStudy } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabRadiologyReports } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const renderReports = (studies: LabPortalImagingStudy[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: studies }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabRadiologyReports />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Radiology report rules from the database (QA-431)', () => {
  it.each([
    ['This report is released and can no longer be changed.', 'This report is signed and released. It can no longer be changed.'],
    ['This imaging step is not allowed (ordered to released).', "This study can't move to that step from where it is now."],
    ['The report text is too long (2000 characters at most each).', 'The report text is too long (2000 characters at most each).'],
  ])('shows "%s" as a plain message', async (raw, shown) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: raw } } as never);
    const page = renderReports([labImagingStudy()]);

    await act(async () => {
      fireEvent.click(within(page).getByRole('button', { name: 'Save draft' }));
    });

    expect(within(page).getByRole('alert')).toHaveTextContent(shown);
  });

  it('shows when a released report was signed, in Dubai time', async () => {
    const released = labImagingStudy({ status: 'released', impression: 'Normal study.', releasedAt: '2026-12-07T06:30:00.000Z' });
    const page = renderReports([released]);
    fireEvent.click(within(page).getByRole('button', { name: /^Done/ }));
    expect(page).toHaveTextContent('Signed and released Dec 7 10:30. It can no longer be changed.');
  });
});
