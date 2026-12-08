import { render, screen } from '@testing-library/react';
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
import { LabQueue } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab queue CSV export (QA-397)', () => {
  it('has no one-click export of patient, doctor and clinic details', () => {
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        samples: [labSample({ patientName: 'Test Patient Export', tests: [labSampleTest({ testName: 'Glucose' })] })],
      }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <LabQueue />
      </MemoryRouter>
    );

    const page = screen.getByRole('main');
    expect(screen.getByText('Test Patient Export')).toBeInTheDocument();
    expect(page).not.toHaveTextContent(/Export CSV/i);
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });
});
