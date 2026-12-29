import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'patient-1' } }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, usePatientInsurance: vi.fn() };
});

import { usePatientInsurance } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { PatientInsurance } from './Insurance';

const plan = {
  id: 'cover-1',
  planName: 'Care One',
  providerCompany: 'Test Insurer',
  coverageType: null,
  networkType: null,
  coPayPercent: 20,
  annualLimit: 1000,
  annualLimitUsed: 0,
  policyNumber: null,
  memberId: 'MEM-77',
  cardPhotoUrl: null,
  validFrom: null,
  validUntil: null,
  isPrimary: true,
  isActive: true,
};
const contact = {
  phone: '+971 4 000 0000',
  email: 'help@insurer.test',
  website: 'https://insurer.test/help',
  hours: 'Sunday to Thursday, 8 to 5',
  updated_at: '2026-12-20T08:00:00Z',
};

let answer: { data: unknown; error: unknown };

const openContact = async (button: string | RegExp = /^Contact .*Test Insurer/) => {
  render(
    <MemoryRouter>
      <PatientInsurance />
    </MemoryRouter>
  );
  await act(async () => undefined);
  fireEvent.click(screen.getByRole('button', { name: button }));
  return screen.getAllByTestId('contact-insurer-info')[0];
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  answer = { data: { 'cover-1': contact }, error: null };
  vi.mocked(supabase.rpc).mockImplementation((() => Promise.resolve(answer)) as never);
  vi.mocked(usePatientInsurance).mockReturnValue({
    data: { patientName: 'Test Patient', email: null, plans: [plan], primaryPlan: plan, activity: [] },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Contact insurer (QA-640, B-M04)', () => {
  it("shows the insurer's own details as links, with the member ID", async () => {
    const note = await openContact();
    expect(supabase.rpc).toHaveBeenCalledWith('patient_insurer_contacts');
    expect(within(note).getByRole('link', { name: '+971 4 000 0000' })).toHaveAttribute('href', 'tel:+97140000000');
    expect(within(note).getByRole('link', { name: 'help@insurer.test' })).toHaveAttribute('href', 'mailto:help@insurer.test');
    const site = within(note).getByRole('link', { name: 'insurer.test/help' });
    expect(site).toHaveAttribute('href', 'https://insurer.test/help');
    expect(site).toHaveAttribute('rel', 'noopener noreferrer');
    expect(note).toHaveTextContent('Sunday to Thursday, 8 to 5');
    expect(note).toHaveTextContent('MEM-77');
    expect(note).toHaveTextContent('Updated Dec 20, 2026');
    expect(note).not.toHaveTextContent("aren't in the app yet");
  });

  it('shows only what the insurer filled in', async () => {
    answer = { data: { 'cover-1': { ...contact, email: null, website: null, hours: null } }, error: null };
    const note = await openContact();
    expect(within(note).getAllByRole('link')).toHaveLength(1);
    expect(note).not.toHaveTextContent(/Email|Website|Opening hours/);
  });

  it.each([
    ['there are none', {}],
    ['they belong to another insurance record', { 'cover-2': contact }],
  ])('says to call the number on the card when %s', async (_name, data) => {
    answer = { data, error: null };
    const note = await openContact();
    expect(note).toHaveTextContent("aren't in the app yet. Call the number on your insurance card and give your member ID: MEM-77");
    expect(within(note).queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([
    ['an error', { data: null, error: { message: 'permission denied for function patient_insurer_contacts' } }],
    ['an empty answer', { data: null, error: null }],
  ])('%s is a plain message, never "no details"', async (_name, failed) => {
    answer = failed;
    const note = await openContact();
    expect(note).toHaveTextContent("Contact details couldn't be loaded. Call the number on your insurance card.");
    expect(note).toHaveTextContent('MEM-77');
    expect(note).not.toHaveTextContent(/permission denied|aren't in the app/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const note = await openContact(/^التواصل مع .*Test Insurer/);
    for (const text of ['الهاتف', 'البريد الإلكتروني', 'الموقع الإلكتروني', 'ساعات العمل', 'اذكر رقم عضويتك', '٢٠٢٦']) {
      expect(note).toHaveTextContent(text);
    }
    expect(within(note).getByRole('link', { name: '+971 4 000 0000' })).toHaveAttribute('dir', 'ltr');
  });
});
