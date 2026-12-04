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
import { LabQueue } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const sampleWith = (id: string, patientName: string, testName: string) =>
  labSample({ id, orderCode: `LAB-${id}`, patientName, tests: [labSampleTest({ itemId: `${id}-item`, testName })] });

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab queue department filter (QA-398)', () => {
  it('shows every sample, whatever its test name', () => {
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        samples: [
          sampleWith('vitd', 'Test Patient Vitamin', 'Vitamin D (25-OH)'),
          sampleWith('ferr', 'Test Patient Ferritin', 'Ferritin'),
          sampleWith('lft', 'Test Patient Liver', 'Liver Function Test'),
          sampleWith('k', 'Test Patient Potassium', 'Potassium'),
          sampleWith('glu', 'Test Patient Glucose', 'Glucose'),
        ],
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
    for (const name of ['Vitamin', 'Ferritin', 'Liver', 'Potassium', 'Glucose']) {
      expect(within(page).getByText(`Test Patient ${name}`)).toBeInTheDocument();
    }
  });

  it('has no department filter guessed from test names', () => {
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({ samples: [] }),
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
    expect(within(page).queryByText('DEPARTMENT')).not.toBeInTheDocument();
    expect(within(page).queryByRole('checkbox', { name: 'Haematology' })).not.toBeInTheDocument();
  });
});
