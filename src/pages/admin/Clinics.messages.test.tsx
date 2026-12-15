import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
const clinicsRefetch = vi.fn();
const unlinkedRefetch = vi.fn();
let clinicsError: string | null = null;
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    // QA-497: the page reads clinics 50 at a time.
    useAdminClinicList: vi.fn(() => ({
      rows: [
        {
          facility_id: 'clinic-1',
          name: 'Test Clinic',
          name_en: 'Test Clinic',
          name_ar: null,
          city: 'Dubai',
          address: 'Test address',
          phone: null,
          email: null,
          license_number: null,
          is_active: true,
          organization_id: 'org-1',
          organization_name: 'Test Clinic',
          organization_status: 'active',
          doctor_count: 0,
          admin_count: 1,
          pending_invitations: 0,
          created_at: '2026-12-01T08:00:00Z',
        },
      ],
      loading: false,
      error: clinicsError,
      total: 1,
      extra: {},
      loadingMore: false,
      loadMore: vi.fn(),
      refetch: clinicsRefetch,
    })),
    useAdminUnlinkedDoctorList: vi.fn(() => ({
      rows: [{ doctor_user_id: 'doc-1', full_name: 'Test Doctor', email: 'doctor@test.local' }],
      loading: false,
      error: null,
      total: 1,
      extra: {},
      loadingMore: false,
      loadMore: vi.fn(),
      refetch: unlinkedRefetch,
    })),
  };
});

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
import { ClinicsView } from './Clinics';

const rpcMock = vi.mocked(supabase.rpc);
const renderPage = () =>
  render(
    <MemoryRouter>
      <ClinicsView />
    </MemoryRouter>
  );

const doctors = [
  { staff_id: 's1', doctor_user_id: 'd1', full_name: 'Test Doctor Admin Linked', email: null, specialization: 'Cardiology', invitation_status: 'active', consultation_fee: 150, is_available: true },
  { staff_id: 's2', doctor_user_id: 'd2', full_name: 'Test Doctor Invited', email: null, specialization: null, invitation_status: 'pending', consultation_fee: null, is_available: true },
];
let doctorsFail = false;

beforeEach(() => {
  clinicsError = null;
  doctorsFail = false;
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_get_clinic_doctors'
        ? doctorsFail
          ? { data: null, error: { message: 'permission denied for function admin_get_clinic_doctors' } }
          : { data: doctors, error: null }
        : { data: [], error: null }
    )) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

/** The currency format uses a no-break space; the matcher normalises spaces in the page text only. */
const plain = (value: string) => value.replace(/\s+/g, ' ');

const viewDoctors = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'View doctors' }));
  });
};

describe('Clinics page messages (QA-495)', () => {
  it('a failed clinic list load does not show the raw error', () => {
    clinicsError = 'permission denied for function admin_list_clinics';
    renderPage();

    const alert = screen.getAllByRole('alert')[0];
    expect(alert).toHaveTextContent(i18n.t('admin.clinics.loadFailed'));
    expect(alert).not.toHaveTextContent(/permission denied/);
  });

  it('a failed doctors load shows a plain message with Try again', async () => {
    doctorsFail = true;
    renderPage();

    await viewDoctors();
    const alert = await screen.findByText("This clinic's doctors couldn't be loaded.");
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();

    doctorsFail = false;
    await act(async () => {
      fireEvent.click(within(alert.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('Test Doctor Admin Linked')).toBeInTheDocument();
  });

  it('shows the link status in words and the fee in AED format', async () => {
    renderPage();

    await viewDoctors();
    const linked = (await screen.findByText('Test Doctor Admin Linked')).closest('li') as HTMLElement;
    expect(linked).toHaveTextContent(plain(`Linked by an admin · ${formatLocaleCurrency(150, 'en')}`));
    const invited = screen.getByText('Test Doctor Invited').closest('li') as HTMLElement;
    expect(invited).toHaveTextContent('Invitation pending');
    expect(invited.querySelector('p.text-xs')).toHaveTextContent(/^Invitation pending$/);
  });

  it('link status and fee in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPage();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.viewDoctors') }));
    });
    const linked = (await screen.findByText('Test Doctor Admin Linked')).closest('li') as HTMLElement;
    expect(linked).toHaveTextContent('ربطه مسؤول');
    expect(linked).toHaveTextContent(plain(formatLocaleCurrency(150, 'ar')));
    expect(linked.textContent ?? '').not.toContain('active');
  });
});
