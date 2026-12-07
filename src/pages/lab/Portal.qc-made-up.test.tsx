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
import { LabQualityControl } from './Portal';
import { labEquipment, labPortalData, labQcRun } from './test-fixtures';

const renderQc = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabQualityControl />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab QC made-up content (QA-426)', () => {
  it('does not say "No QC failures today ✅" when there are failures', () => {
    const page = renderQc({ qcRuns: [labQcRun({ id: 'f1', status: 'failed' }), labQcRun({ id: 'p1' })] });

    expect(page).not.toHaveTextContent(/No QC failures today|All instruments today/);
    expect(page).toHaveTextContent('1 failed run to review');
  });

  it('shows only recorded maintenance details, not a fixed ETA, reason or backup analyser', () => {
    const page = renderQc({
      equipment: [labEquipment({ name: 'QA Coag', equipmentType: 'Coagulation', status: 'maintenance', alert: 'Probe blocked' })],
    });

    // QA-429: the heading is translated (was fixed English "— Under Maintenance").
    expect(page).toHaveTextContent('QA Coag (Coagulation) — under maintenance');
    expect(page).toHaveTextContent('Probe blocked');
    expect(page).not.toHaveTextContent(/ETA: 3:00 PM|ISI calibration|Sysmex CA-600|All coagulation samples/);
  });

  it('labels lab runs "Laboratory", and has no link to a Levey-Jennings chart that does not exist', () => {
    const page = renderQc({ qcRuns: [labQcRun()] });

    const row = within(page).getByText('QA Analyzer').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Laboratory');
    expect(row).not.toHaveTextContent('Chemistry');
    expect(within(page).queryByRole('link', { name: 'Levey-Jennings' })).not.toBeInTheDocument();
  });
});
