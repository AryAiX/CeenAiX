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

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabImagingEquipment } from './Portal';
import { labEquipment, labPortalData, labQcRun } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderEquipment = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabImagingEquipment />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const scanner = (overrides = {}) =>
  labEquipment({ id: 'ct', name: 'Test CT', department: 'radiology', status: 'online', reagents: [], ...overrides });

describe('Imaging equipment (QA-437)', () => {
  it('shows the last QC of each machine, not ✅ for every one', () => {
    const page = renderEquipment({
      equipment: [scanner(), scanner({ id: 'mri', name: 'Test MRI' })],
      qcRuns: [
        labQcRun({ id: 'new', department: 'radiology', instrumentName: 'Test CT', status: 'failed' }),
        labQcRun({ id: 'old', department: 'radiology', instrumentName: 'Test CT', status: 'passed' }),
      ],
    });

    expect(page).not.toHaveTextContent('✅');
    // Test CT: its newest run failed. Test MRI: no QC run recorded.
    // QA-443: the label comes first now ("Last QC", then the result).
    expect(page).toHaveTextContent('Last QCFailed');
    expect(page).toHaveTextContent('Last QC—');
  });

  it('shows the recorded status, not one guessed from text', () => {
    const page = renderEquipment({
      equipment: [
        scanner({ id: 'w', name: 'Warning CT', status: 'warning', alert: 'QA phantom due' }),
        scanner({ id: 'o', name: 'Online MRI', status: 'online', activeRemainingLabel: '20 min remaining' }),
      ],
    });

    expect(page).not.toHaveTextContent(/SCHEDULED|QA IN PROGRESS|SCANNING/);
    expect(page).toHaveTextContent('Warning');
    expect(page).toHaveTextContent('Online');
  });

  it('has no links back to this page or to the lab equipment page', () => {
    const page = renderEquipment({ equipment: [scanner()] });

    expect(within(page).queryByRole('link', { name: /Schedule|Maintenance/ })).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment({ equipment: [scanner({ status: 'maintenance' })] });

    expect(page).toHaveTextContent('صيانة');
    expect(page).toHaveTextContent('آخر ضبط جودة');
  });
});
