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

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const renderWith = (overrides: Partial<LabPortalSample>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          patientId: 'abc12345',
          patientName: 'Test Patient Made Up',
          status: 'processing',
          priority: 'STAT',
          tests: [labSampleTest({ testName: 'Glucose', loincCode: '2345-7', status: 'processing', resultValue: null })],
          ...overrides,
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('Lab results made-up content (QA-418)', () => {
  it('makes no QC claim and has no instrument picker that saves nothing', () => {
    const page = renderWith({});

    expect(page).not.toHaveTextContent(/QC PASS|Passed for this run|QC-2026/);
    expect(within(page).queryByRole('button', { name: /Roche|Cobas|Manual Entry/ })).not.toBeInTheDocument();
    expect(page).not.toHaveTextContent('Select Instrument');
  });

  it('shows the recorded specimen, or "Not recorded", never a fixed one', () => {
    expect(renderWith({ specimenSummary: null })).toHaveTextContent('TypeNot recorded');
  });

  it('shows no fake patient number, notes or fallbacks', () => {
    const page = renderWith({ doctorSpecialty: null, doctorDhaLicense: 'DHA-777', technicianName: null });

    expect(page).not.toHaveTextContent(/PT-ABC/);
    expect(page).not.toHaveTextContent(/Emirates ID|technician PIN|Accessioned|Clinician|Lab Tech|✅/);
    expect(page).toHaveTextContent('DHA licence: DHA-777');
    expect(page).toHaveTextContent('Not assigned');
  });

  it('does not copy the order priority onto each test', () => {
    const page = renderWith({});

    expect(within(page).getByText('2345-7')).toBeInTheDocument();
    expect(page).not.toHaveTextContent('2345-7 · STAT');
  });
});
