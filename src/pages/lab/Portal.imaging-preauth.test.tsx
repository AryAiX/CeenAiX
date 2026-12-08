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
import { LabImagingOrders } from './Portal';
import { labImagingStudy, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const studies = [
  labImagingStudy({
    id: 'new',
    accession: 'MRI-0001',
    status: 'ordered',
    studyName: 'MRI Knee',
    patientName: 'Test Patient One',
    clinicalIndication: 'Knee pain after a fall',
    insurancePlan: 'Test Insurance',
    preauthStatus: 'Pre-auth required',
  }),
  labImagingStudy({ id: 'sched', accession: 'CT-0002', status: 'scheduled', preauthStatus: 'Pre-auth required' }),
  labImagingStudy({ id: 'done', accession: 'CT-0003', status: 'released', preauthStatus: 'Approved' }),
  labImagingStudy({ id: 'none', accession: 'CT-0004', status: 'ordered', preauthStatus: null }),
];

const renderOrders = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ imagingStudies: studies }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabImagingOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Imaging pre-auth (QA-432)', () => {
  it('does not put patient details into an email', () => {
    const page = renderOrders();

    expect(page.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(within(page).queryByText(/Request Pre-Auth/)).not.toBeInTheDocument();
    // The recorded pre-auth status is still shown.
    expect(page).toHaveTextContent('Pre-auth: Test Insurance — Pre-auth required');
  });

  it('has no dead "Pre-Auth Tracker" button', () => {
    const page = renderOrders();

    expect(within(page).queryByRole('button', { name: /Pre-Auth Tracker/ })).not.toBeInTheDocument();
  });

  it('counts new and scheduled orders with a pre-auth status, not only scheduled ones', () => {
    const page = renderOrders();

    expect(page).toHaveTextContent('2 open orders with a pre-authorization status');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    expect(page).toHaveTextContent('طلبان مفتوحان بحالة موافقة مسبقة');
  });
});
