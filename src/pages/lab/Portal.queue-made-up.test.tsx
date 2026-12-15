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
import i18n from '../../i18n';
import { LabQueue } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const renderQueue = (overrides: Partial<LabPortalSample>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [labSample({ patientName: 'Test Patient Row', tests: [labSampleTest({ testName: 'Glucose' })], ...overrides })],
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
  return within(screen.getByRole('main')).getByText('Test Patient Row').closest('tr') as HTMLElement;
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue made-up content (QA-401)', () => {
  it('shows no fake barcode and no fixed TAT target', () => {
    const row = renderQueue({ tatMinutes: 300 });

    expect(row).not.toHaveTextContent('▐▌▌▐');
    expect(row).not.toHaveTextContent(/Target/);
    expect(row).toHaveTextContent('5h');
  });

  it('says "Not recorded" instead of a made-up doctor, clinic or received time', () => {
    const row = renderQueue({ doctorName: null, clinicName: null, receivedAt: null });

    expect(row).not.toHaveTextContent(/Ordering clinician|Dubai Care Clinic|Clinician/);
    expect(row).toHaveTextContent('Not recorded');
    expect(row).toHaveTextContent('Received: Not recorded');
  });

  it('shows no made-up technician initial', () => {
    const row = renderQueue({ technicianName: null, technicianInitials: null });

    const techCell = row.querySelectorAll('td')[9];
    expect(techCell.textContent).toBe('Not assigned');
  });

  it('shows the real doctor, clinic and received time when they are recorded', () => {
    const row = renderQueue({ doctorName: 'Dr Real Test', clinicName: 'Real Test Clinic', technicianName: 'Tech Test', technicianInitials: 'TT' });

    expect(row).toHaveTextContent('Dr Real Test');
    expect(row).toHaveTextContent('Real Test Clinic');
    expect(row).toHaveTextContent('TT');
    expect(row).not.toHaveTextContent('Received: Not recorded');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const row = renderQueue({ doctorName: null, receivedAt: null, technicianName: null, technicianInitials: null });

    expect(row).toHaveTextContent('الاستلام: غير مسجّل');
    expect(row).toHaveTextContent('غير مُسند');
  });
});
