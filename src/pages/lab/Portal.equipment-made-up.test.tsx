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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabEquipment } from './Portal';
import { labEquipment, labPortalData, labQcRun } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderEquipment = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      equipment: [
        labEquipment({
          id: 'eq-1',
          name: 'QA Analyzer',
          reagents: [],
          todayCount: 312,
          uptimePercent: 99,
          qcStatus: 'QC passed 08:00',
        }),
      ],
      qcRuns: [labQcRun({ instrumentName: 'QA Analyzer', status: 'failed' })],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabEquipment />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Equipment made-up figures (QA-443)', () => {
  it('has no link to statistics that do not exist', () => {
    const page = renderEquipment();

    expect(within(page).queryByRole('link', { name: /Stats/ })).not.toBeInTheDocument();
    expect(page.querySelector('a[href="/lab/analytics"]')).toBeNull();
  });

  it('does not show fixed "Today" and "Uptime" numbers or stale QC text', () => {
    const page = renderEquipment();

    // QA-627 (B-L05): "Uptime" is now worked out from the status log; the stored 99% is never shown.
    expect(page).not.toHaveTextContent(/Today|312|99%|QC passed 08:00/);
    expect(within(page).getByTestId('equipment-uptime')).toHaveTextContent('—');
    expect(page).toHaveTextContent('Last QCFailed');
  });
});
