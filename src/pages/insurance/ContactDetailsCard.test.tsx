import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsuranceSettings } from './Portal';

const rpcMock = vi.mocked(supabase.rpc);
const empty = { phone: null, email: null, website: null, hours: null, updated_at: null, linked: false };
let loadAnswer: { data: unknown; error: unknown };
let saveAnswer: (args: Record<string, unknown>) => { data: unknown; error: unknown };

const renderSettings = async () => {
  render(
    <MemoryRouter>
      <InsuranceSettings />
    </MemoryRouter>
  );
  await act(async () => undefined);
};
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saveButton = () => screen.getByRole('button', { name: 'Save contact details' });
const save = () => act(async () => void fireEvent.click(saveButton()));
const saves = () => rpcMock.mock.calls.filter(([name]) => name === 'insurance_save_contact_details');

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  loadAnswer = { data: empty, error: null };
  saveAnswer = (args) => ({
    data: { phone: args.p_phone, email: args.p_email, website: args.p_website, hours: args.p_hours, updated_at: '2026-12-25T08:00:00Z', linked: false },
    error: null,
  });
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) =>
    Promise.resolve(
      name === 'insurance_contact_details' ? loadAnswer : name === 'insurance_save_contact_details' ? saveAnswer(args) : { data: null, error: null }
    )) as never);
  vi.mocked(useInsurancePortal).mockReturnValue({
    data: {
      organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa', city: 'Dubai' },
      profile: null,
      preAuthorizations: [],
      claims: [],
      members: [],
      fraudAlerts: [],
      networkProviders: [],
      riskSegments: [],
      reportRuns: [],
      settings: [],
    },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Insurer contact details (QA-640, B-M04)', () => {
  it('saves what the insurer typed, and says patients wait for the admin', async () => {
    await renderSettings();
    expect(rpcMock).toHaveBeenCalledWith('insurance_contact_details', { p_organization_id: 'org-1' });
    expect(screen.getByTestId('contact-visibility')).toHaveTextContent("Patients don't see contact details yet.");
    expect(saveButton()).toBeDisabled();

    fill('Phone', ' 800 100 ');
    fill('Website', 'www.insurer.test');
    await save();
    expect(saves()).toEqual([
      ['insurance_save_contact_details', { p_organization_id: 'org-1', p_phone: '800 100', p_email: null, p_website: 'https://www.insurer.test', p_hours: null }],
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('Contact details saved.');
    expect(screen.getByLabelText('Website')).toHaveValue('https://www.insurer.test');
    expect(screen.getByTestId('contact-visibility')).toHaveTextContent('first confirms which plans are yours');
    expect(saveButton()).toBeDisabled();
  });

  it('says when patients can see them', async () => {
    loadAnswer = { data: { ...empty, phone: '800 100', linked: true }, error: null };
    await renderSettings();
    expect(screen.getByLabelText('Phone')).toHaveValue('800 100');
    expect(screen.getByTestId('contact-visibility')).toHaveTextContent('Patients with your plans can see these details.');
  });

  it('opening hours alone are not a way to reach the insurer', async () => {
    loadAnswer = { data: { ...empty, hours: '8 to 5', linked: true }, error: null };
    await renderSettings();
    expect(screen.getByTestId('contact-visibility')).toHaveTextContent("Patients don't see contact details yet.");
  });

  it('shows a mistake next to its field and does not save', async () => {
    await renderSettings();
    fill('Phone', '800 CARE');
    fill('Email', 'help');
    fill('Website', 'http://insurer.test');
    expect(screen.getByLabelText('Phone')).toHaveAccessibleDescription(/digits only/);
    expect(screen.getByLabelText('Email')).toBeInvalid();
    expect(screen.getByLabelText('Website')).toHaveAccessibleDescription(/starts with https/);
    expect(saveButton()).toBeDisabled();
    fireEvent.submit(saveButton().closest('form') as HTMLFormElement);
    expect(saves()).toHaveLength(0);
  });

  it('a refusal is a plain message and keeps what was typed', async () => {
    saveAnswer = () => ({ data: null, error: { message: 'The contact phone is not valid.' } });
    await renderSettings();
    fill('Phone', '800 100');
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a phone number with digits only');
    expect(screen.getByLabelText('Phone')).toHaveValue('800 100');

    saveAnswer = () => ({ data: null, error: { message: 'violates check constraint "insurer_contact_details_website_chk"' } });
    await save();
    expect(screen.getByRole('alert')).not.toHaveTextContent(/constraint/);
  });

  it('a failed load is a plain message with a retry, never an empty form', async () => {
    loadAnswer = { data: null, error: null };
    await renderSettings();
    expect(screen.getByRole('alert')).toHaveTextContent("Contact details couldn't be loaded.");
    expect(screen.queryByLabelText('Phone')).not.toBeInTheDocument();
    loadAnswer = { data: { ...empty, email: 'help@insurer.test' }, error: null };
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByLabelText('Email')).toHaveValue('help@insurer.test');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderSettings();
    expect(screen.getByRole('region', { name: 'بيانات التواصل للمرضى' })).toBeInTheDocument();
    expect(screen.getByLabelText('الهاتف')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByLabelText('ساعات العمل')).toBeInTheDocument();
  });
});
