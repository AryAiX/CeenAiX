import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { ClinicsView } from './Clinics';

const rpcMock = vi.mocked(supabase.rpc);

const makeClinic = (n: number) => ({
  facility_id: `clinic-${n}`,
  name: `Test Clinic ${String(n).padStart(3, '0')}`,
  name_en: `Test Clinic ${String(n).padStart(3, '0')}`,
  name_ar: null,
  city: n === 7 ? 'Sharjah' : 'Dubai',
  address: 'Test address',
  phone: null,
  email: null,
  license_number: `TEST-CL-${n}`,
  is_active: true,
  organization_id: `org-${n}`,
  organization_name: null,
  organization_status: 'active',
  doctor_count: 12,
  admin_count: 1,
  pending_invitations: 0,
  created_at: '2026-12-01T08:00:00Z',
});
const makeDoctor = (n: number) => ({
  doctor_user_id: `doctor-${n}`,
  full_name: `Test Doctor ${String(n).padStart(3, '0')}`,
  email: `doctor${n}@test.local`,
  specialization: n === 3 ? 'Dermatology' : 'Cardiology',
  license_number: `TEST-LIC-${n}`,
});

let clinics = Array.from({ length: 120 }, (_, i) => makeClinic(i + 1));
let doctors = Array.from({ length: 80 }, (_, i) => makeDoctor(i + 1));
let failDoctors = false;

type Args = { p_search?: string | null; p_limit?: number; p_offset?: number };
const page = <Row,>(rows: Row[], args: Args, text: (row: Row) => string) => {
  const term = (args.p_search ?? '').toLowerCase();
  const chosen = rows.filter((row) => term === '' || text(row).toLowerCase().includes(term));
  const offset = args.p_offset ?? 0;
  return { data: { total: chosen.length, rows: chosen.slice(offset, offset + (args.p_limit ?? 50)) }, error: null };
};

const lastCall = (name: string) => callsTo(name).slice(-1)[0];
const callsTo = (name: string) => rpcMock.mock.calls.filter(([called]) => called === name).map(([, args]) => args as Args);

const renderPage = () =>
  render(
    <MemoryRouter>
      <ClinicsView />
    </MemoryRouter>
  );

beforeEach(() => {
  clinics = Array.from({ length: 120 }, (_, i) => makeClinic(i + 1));
  doctors = Array.from({ length: 80 }, (_, i) => makeDoctor(i + 1));
  failDoctors = false;
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Args) => {
    if (name === 'admin_list_clinics_page')
      return Promise.resolve(page(clinics, args, (c) => [c.name_en, c.city, c.license_number].join(' ')));
    if (name === 'admin_list_unlinked_doctors_page')
      return Promise.resolve(
        failDoctors
          ? { data: null, error: { message: 'permission denied for function admin_list_unlinked_doctors_page' } }
          : page(doctors, args, (d) => [d.full_name, d.email, d.specialization].join(' '))
      );
    if (name === 'admin_get_clinic_doctors')
      return Promise.resolve({
        data: [
          {
            staff_id: 's1',
            doctor_user_id: 'd1',
            full_name: 'Test Linked Doctor',
            email: 'linked@test.local',
            specialization: null,
            invitation_status: 'active',
            consultation_fee: null,
            is_available: true,
          },
        ],
        error: null,
      });
    if (name === 'admin_link_doctor_to_clinic')
      return Promise.resolve({ data: { success: true, staff_id: 'staff-new' }, error: null });
    return Promise.resolve({ data: [], error: null });
  }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const cardCount = () => screen.queryAllByRole('button', { name: 'View doctors' }).length;

describe('Clinics list, 50 at a time (QA-497)', () => {
  it('reads the first 50 clinics from the database and shows more on request', async () => {
    renderPage();

    await screen.findByText('Test Clinic 001');
    expect(callsTo('admin_list_clinics_page')[0]).toEqual({ p_search: null, p_limit: 50, p_offset: 0 });
    expect(cardCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 120 clinics')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    });
    await screen.findByText('Test Clinic 100');
    expect(cardCount()).toBe(100);
    expect(screen.getByText('Showing 100 of 120 clinics')).toBeInTheDocument();
  });

  it('searches on the server, and says when nothing matches', async () => {
    renderPage();
    await screen.findByText('Test Clinic 001');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search clinics' }), { target: { value: '  Sharjah  ' } });
    await waitFor(() => expect(cardCount()).toBe(1));
    expect(lastCall('admin_list_clinics_page')).toEqual({ p_search: 'Sharjah', p_limit: 50, p_offset: 0 });
    expect(screen.getByText('Test Clinic 007')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search clinics' }), { target: { value: 'nothing here' } });
    expect(await screen.findByText('No clinics match this search.')).toBeInTheDocument();
  });
});

const openLinkForm = async () => {
  await screen.findByText('Test Clinic 001');
  fireEvent.click(screen.getByRole('button', { name: 'Link doctor to clinic' }));
  return screen.getByRole('button', { name: 'Link doctor' }).closest('form') as HTMLElement;
};

describe('Link a doctor: pickers with a search (QA-497)', () => {
  it('lists the first 50 doctors without a clinic, and a search narrows the list on the server', async () => {
    renderPage();
    const form = await openLinkForm();

    const doctorSelect = within(form).getByRole('combobox', { name: 'Standalone doctor' });
    await waitFor(() => expect(within(doctorSelect).getAllByRole('option')).toHaveLength(51));
    const doctorPicker = doctorSelect.parentElement as HTMLElement;
    expect(within(doctorPicker).getByText('Showing the first 50 of 80 matches. Type to narrow the list.')).toBeInTheDocument();

    fireEvent.change(within(form).getByRole('searchbox', { name: 'Search doctors without a clinic' }), {
      target: { value: 'dermatology' },
    });
    await waitFor(() => expect(within(doctorSelect).getAllByRole('option')).toHaveLength(2));
    expect(lastCall('admin_list_unlinked_doctors_page')).toEqual({ p_search: 'dermatology', p_limit: 50, p_offset: 0 });
    expect(within(doctorPicker).queryByText(/Type to narrow the list/)).not.toBeInTheDocument();
  });

  it('a clinic and doctor found by search are linked, and the choice stays while searching again', async () => {
    renderPage();
    const form = await openLinkForm();

    const clinicSelect = within(form).getByRole('combobox', { name: 'Clinic' });
    fireEvent.change(within(form).getByRole('searchbox', { name: 'Search clinics' }), { target: { value: 'Test Clinic 110' } });
    await waitFor(() => expect(within(clinicSelect).getAllByRole('option')).toHaveLength(2));
    fireEvent.change(clinicSelect, { target: { value: 'clinic-110' } });

    const doctorSelect = within(form).getByRole('combobox', { name: 'Standalone doctor' });
    fireEvent.change(within(form).getByRole('searchbox', { name: 'Search doctors without a clinic' }), {
      target: { value: 'Test Doctor 075' },
    });
    await waitFor(() => expect(within(doctorSelect).getAllByRole('option')).toHaveLength(2));
    fireEvent.change(doctorSelect, { target: { value: 'doctor-75' } });

    // Searching for something else keeps the chosen doctor.
    fireEvent.change(within(form).getByRole('searchbox', { name: 'Search doctors without a clinic' }), {
      target: { value: 'Test Doctor 001' },
    });
    await waitFor(() =>
      expect(lastCall('admin_list_unlinked_doctors_page')).toEqual({ p_search: 'Test Doctor 001', p_limit: 50, p_offset: 0 })
    );
    expect(doctorSelect).toHaveValue('doctor-75');

    fireEvent.change(within(form).getByRole('textbox', { name: 'Reason (required)' }), { target: { value: 'Moved clinic' } });
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Link doctor' }));
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_link_doctor_to_clinic', {
      p_facility_id: 'clinic-110',
      p_doctor_user_id: 'doctor-75',
      p_reason: 'Moved clinic',
    });
  });

  it('starts from the clinic open in the doctors panel', async () => {
    renderPage();
    await screen.findByText('Test Clinic 001');
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'View doctors' })[2]);
    });

    const form = await openLinkForm();
    expect(within(form).getByRole('combobox', { name: 'Clinic' })).toHaveValue('clinic-3');
  });

  it('a picker load error is a plain message with Try again', async () => {
    failDoctors = true;
    renderPage();
    const form = await openLinkForm();

    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent("The list couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);

    failDoctors = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() =>
      expect(within(within(form).getByRole('combobox', { name: 'Standalone doctor' })).getAllByRole('option')).toHaveLength(51)
    );
  });
});

const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

describe('Clinics page in Arabic (QA-497)', () => {
  it('counts in Arabic digits, licence and emails left to right, start/end classes only', async () => {
    await i18n.changeLanguage('ar');
    const { container } = renderPage();
    await screen.findByText('Test Clinic 001');

    const card = screen.getByText('Test Clinic 001').closest('article') as HTMLElement;
    expect(card).toHaveTextContent(formatLocaleDigits(12, 'ar'));
    expect(within(card).getByText('TEST-CL-1')).toHaveAttribute('dir', 'ltr');

    await act(async () => {
      fireEvent.click(within(card).getByRole('button', { name: i18n.t('admin.clinics.viewDoctors') }));
    });
    expect(await screen.findByText('linked@test.local')).toHaveAttribute('dir', 'ltr');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.onboardClinic') }));
    const onboard = screen.getByRole('button', { name: i18n.t('admin.clinics.createClinic') }).closest('form') as HTMLElement;
    for (const label of ['fieldEmail', 'fieldAdminEmail', 'fieldPhone', 'fieldLicense']) {
      expect(within(onboard).getByLabelText(i18n.t(`admin.clinics.${label}`))).toHaveAttribute('dir', 'ltr');
    }
    fireEvent.click(within(onboard).getByRole('button', { name: i18n.t('clinic.actions.cancel') }));

    fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.migrateDoctor') }));
    const doctorSelect = screen.getByRole('combobox', { name: i18n.t('admin.clinics.unlinkedDoctor') });
    await waitFor(() => expect(within(doctorSelect).getAllByRole('option')).toHaveLength(51));
    expect(within(doctorSelect).getAllByRole('option')[1].textContent).toBe('Test Doctor 001 (⁦doctor1@test.local⁩)');

    expect(physicalClasses(container)).toEqual([]);
  });
});
