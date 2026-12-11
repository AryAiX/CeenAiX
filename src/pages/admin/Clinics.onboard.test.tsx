import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../components/OpsShell', () => ({
  OpsShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminClinics: vi.fn(() => ({ data: [], loading: false, error: null, refetch: vi.fn() })),
    useAdminUnlinkedDoctors: vi.fn(() => ({ data: [], loading: false, error: null, refetch: vi.fn() })),
  };
});

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { AdminClinics } from './Clinics';

const rpcMock = vi.mocked(supabase.rpc);

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminClinics />
    </MemoryRouter>
  );

const onboard = async (adminEmail: string) => {
  fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.onboardClinic', { ns: 'common' }) }));
  const form = screen.getByRole('heading', { name: i18n.t('admin.clinics.onboardClinic', { ns: 'common' }) }).closest('form') as HTMLFormElement;
  const inputs = within(form).getAllByRole('textbox');
  fireEvent.change(inputs[0], { target: { value: 'Test Clinic' } });
  fireEvent.change(inputs[inputs.length - 1], { target: { value: adminEmail } });
  await act(async () => {
    fireEvent.submit(form);
  });
  return form;
};

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Clinic onboarding never changes a role (QA-493)', () => {
  it('the form says the admin email must be a clinic account', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('admin.clinics.onboardClinic', { ns: 'common' }) }));

    expect(screen.getByText(/must belong to an active clinic account/)).toBeInTheDocument();
  });

  it('a non-clinic account is refused with a plain message', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'The clinic admin email belongs to an account that is not a clinic account.', code: 'P0001' },
    } as never);
    renderPage();

    await onboard('doctor@test.local');

    expect(screen.getByText(/Change its role on the Users page first/)).toBeInTheDocument();
    expect(console.error).toHaveBeenCalledWith(
      '[admin] save failed:',
      'The clinic admin email belongs to an account that is not a clinic account.'
    );
  });

  it('a suspended clinic account is refused with a plain message', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'The clinic admin account is not active.' } } as never);
    renderPage();

    await onboard('clinic@test.local');

    expect(screen.getByText(/Reactivate it on the Users page first/)).toBeInTheDocument();
  });

  it('an unknown error says "Try again", not the raw text', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'duplicate key value violates unique constraint' } } as never);
    renderPage();

    await onboard('clinic@test.local');

    expect(screen.getByText("The change couldn't be saved. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/duplicate key/)).not.toBeInTheDocument();
  });

  it('the refusal is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'The clinic admin email belongs to an account that is not a clinic account.' },
    } as never);
    renderPage();

    await onboard('doctor@test.local');

    expect(screen.getByText(/ليس حساب عيادة/)).toBeInTheDocument();
  });
});
