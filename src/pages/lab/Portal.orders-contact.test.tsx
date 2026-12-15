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
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab orders contact doctor (QA-409)', () => {
  it('has no email link that puts the patient name in the subject', () => {
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        samples: [
          labSample({
            patientName: 'Test Patient Mail',
            doctorName: 'Dr Test',
            status: 'ordered',
            tests: [labSampleTest({ status: 'ordered', resultValue: null })],
          }),
        ],
      }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <LabOrders />
      </MemoryRouter>
    );

    const page = screen.getByRole('main');
    expect(within(page).getByText('Test Patient Mail')).toBeInTheDocument();
    expect(within(page).queryByRole('link', { name: /contact doctor/i })).not.toBeInTheDocument();
    expect(page.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});
