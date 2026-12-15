import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
const clinicsRefetch = vi.fn();
const unlinkedRefetch = vi.fn();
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
      error: null,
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
import { ClinicsView } from './Clinics';

const rpcMock = vi.mocked(supabase.rpc);
const renderPage = () =>
  render(
    <MemoryRouter>
      <ClinicsView />
    </MemoryRouter>
  );
const changeCalls = (name: string) => rpcMock.mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockResolvedValue({ data: [], error: null } as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Suspending a clinic needs a confirmation and a reason (QA-494)', () => {
  it('opens a confirmation; nothing is saved without a reason', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'admin_set_clinic_status'
          ? { data: { success: true, facility_id: 'clinic-1', is_active: false }, error: null }
          : { data: [], error: null }
      )) as never);
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Suspend clinic' }));
    const dialog = screen.getByRole('dialog', { name: 'Suspend Test Clinic' });
    expect(dialog).toHaveTextContent(/can no longer book/);
    expect(changeCalls('admin_set_clinic_status')).toHaveLength(0);
    const confirm = within(dialog).getByRole('button', { name: 'Suspend clinic' });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: '  DHA inspection ' } });
    await act(async () => {
      fireEvent.click(confirm);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_set_clinic_status', {
      p_facility_id: 'clinic-1',
      p_is_active: false,
      p_reason: 'DHA inspection',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Clinic suspended.')).toBeInTheDocument();
    expect(clinicsRefetch).toHaveBeenCalled();
  });

  it('a database refusal shows a plain message in the dialog', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'admin_set_clinic_status'
          ? { data: null, error: { message: 'The clinic already has this status.' } }
          : { data: [], error: null }
      )) as never);
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Suspend clinic' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend clinic' }));
    });

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The clinic already has this status.');
  });

  it('Escape closes without saving', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Suspend clinic' }));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(changeCalls('admin_set_clinic_status')).toHaveLength(0);
  });

  it('the confirmation is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.suspend') }));
    const dialog = screen.getByRole('dialog', { name: 'إيقاف Test Clinic' });
    expect((dialog.textContent ?? '').replace('Test Clinic', '')).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe('Linking a doctor to a clinic needs a reason (QA-494)', () => {
  const openLink = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Link doctor to clinic' }));
    const form = screen.getByRole('heading', { name: 'Link doctor to clinic' }).closest('form') as HTMLFormElement;
    const [clinicSelect, doctorSelect] = within(form).getAllByRole('combobox');
    fireEvent.change(clinicSelect, { target: { value: 'clinic-1' } });
    fireEvent.change(doctorSelect, { target: { value: 'doc-1' } });
    return form;
  };

  it('sends the reason with the link', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'admin_link_doctor_to_clinic'
          ? { data: { success: true, staff_id: 'staff-1' }, error: null }
          : { data: [], error: null }
      )) as never);
    renderPage();

    const form = openLink();
    expect(within(form).getByLabelText('Reason (required)')).toBeRequired();
    fireEvent.change(within(form).getByLabelText('Reason (required)'), { target: { value: ' Moved from the old app ' } });
    await act(async () => {
      fireEvent.submit(form);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_link_doctor_to_clinic', {
      p_facility_id: 'clinic-1',
      p_doctor_user_id: 'doc-1',
      p_reason: 'Moved from the old app',
    });
    expect(await screen.findByText('Doctor linked to clinic.')).toBeInTheDocument();
  });

  it('a refusal shows a plain message in the form, not the raw text', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'admin_link_doctor_to_clinic'
          ? { data: null, error: { message: 'This doctor is already linked to this clinic.' } }
          : { data: [], error: null }
      )) as never);
    renderPage();

    const form = openLink();
    fireEvent.change(within(form).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.submit(form);
    });

    expect(await within(form).findByRole('alert')).toHaveTextContent('This doctor is already linked to this clinic.');
  });
});
