import { fireEvent, render, screen, within } from '@testing-library/react';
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
import { LabAnalytics } from './Portal';
import { labCriticalValue, labPortalData, labSample } from './test-fixtures';

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Analytics exports (QA-450)', () => {
  it('has no export that downloads patient data or "DHA reports"', () => {
    const createObjectURL = vi.fn(() => 'blob:test');
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        samples: [labSample({ patientName: '=HYPERLINK("x")' })],
        criticalValues: [labCriticalValue()],
      }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <LabAnalytics />
      </MemoryRouter>
    );
    const page = screen.getByRole('main');

    expect(within(page).queryByRole('button', { name: /^Export$/ })).not.toBeInTheDocument();
    expect(within(page).queryByText(/Export Reports|DHA Monthly Lab Report|DHA Radiology Report|Critical Value Log|Full Diagnostics Ledger|QC Summary Report/)).not.toBeInTheDocument();
    within(page).queryAllByRole('button').forEach((button) => fireEvent.click(button));
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
