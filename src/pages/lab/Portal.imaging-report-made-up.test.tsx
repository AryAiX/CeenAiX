import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabPortalData, type LabPortalImagingStudy } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabRadiologyReports } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderReports = (studies: LabPortalImagingStudy[], overrides: Partial<LabPortalData> = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: studies, ...overrides }),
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

describe('Radiology reports made-up content (QA-434)', () => {
  it('does not show a made-up radiologist, viewer, tools or target', () => {
    const page = renderReports([labImagingStudy({ tatMinutes: 90, contrast: null, doctorSpecialty: null })]);

    expect(page).not.toHaveTextContent(/Rania|FRCR|on duty|Slice 45|45 \/ 120|Target|AI Assist|Clinician|performed/);
    expect(within(page).queryByRole('button', { name: /W\/L|Zoom|Lung|Prev|Next/ })).not.toBeInTheDocument();
    expect(page).toHaveTextContent('1 report waiting');
  });

  it('shows the radiologist only when recorded', () => {
    const facilityMeta = { ...labPortalData().facilityMeta, radiologistName: 'Test Radiologist', radiologistCredentials: 'MD' };
    const page = renderReports([labImagingStudy()], { facilityMeta } as Partial<LabPortalData>);

    expect(page).toHaveTextContent('Test Radiologist MD');
  });

  it('has a checklist the radiologist ticks, saved with the report', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'study-1' }, error: null } as never);
    const page = renderReports([labImagingStudy()]);

    const indication = within(page).getByRole('checkbox', { name: 'Clinical indication referenced' });
    expect(indication).not.toBeChecked();
    expect(within(page).getByRole('checkbox', { name: 'All anatomical regions documented' })).not.toBeChecked();
    expect(page).not.toHaveTextContent('✅');

    fireEvent.click(indication);
    await act(async () => {
      fireEvent.click(within(page).getByRole('button', { name: 'Save draft' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_set_imaging_study_status', expect.objectContaining({
      p_report_checklist: { indication: true },
    }));
  });

  it('shows a saved checklist, locked once released', () => {
    const page = renderReports([
      labImagingStudy({ status: 'released', impression: 'Normal study.', reportChecklist: { regions: true } }),
    ]);
    fireEvent.click(within(page).getByRole('button', { name: /^Done/ }));

    const regions = within(page).getByRole('checkbox', { name: 'All anatomical regions documented' });
    expect(regions).toBeChecked();
    expect(regions).toBeDisabled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderReports([labImagingStudy()]);

    expect(within(page).getByRole('checkbox', { name: 'قسم الانطباع مكتمل' })).toBeInTheDocument();
    expect(page).toHaveTextContent('تقرير واحد بانتظار الكتابة');
  });
});
