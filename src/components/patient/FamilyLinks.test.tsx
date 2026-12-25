import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../lib/supabase';
import { FamilyLinks } from './FamilyLinks';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

const rpc = vi.mocked(supabase.rpc);
const EMPTY = { can_link: 'ok', members: [], incoming: [], sent: [] };
const FULL = {
  can_link: 'ok',
  members: [{ id: 'l1', name: 'Test Member', relationship: 'spouse', since: '2026-12-20T08:00:00Z' }],
  incoming: [{ id: 'l2', name: 'Test Sender', email: 'sender@example.test', relationship: 'parent', expires_at: '2027-01-20T08:00:00Z' }],
  sent: [{ id: 'l3', email: 'asked@example.test', relationship: 'sibling', expires_at: '2027-01-21T08:00:00Z' }],
};
const VISITS = [
  { at: '2026-12-28T06:30:00Z', clinic: 'Test Clinic', clinic_ar: 'عيادة الاختبار' },
  { at: '2026-12-30T06:30:00Z', clinic: null, clinic_ar: null },
];

let answers: Record<string, { data?: unknown; error?: unknown }>;
const calls = (name: string) => rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);

const Page = ({ adding = false }: { adding?: boolean }) => {
  const [open, setOpen] = useState(adding);
  return <FamilyLinks adding={open} onCloseAdd={() => setOpen(false)} />;
};

describe('Family links (QA-646)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = { patient_family_overview: { data: FULL }, patient_family_appointments: { data: VISITS } };
    rpc.mockImplementation(((name: string) =>
      Promise.resolve({ data: answers[name]?.data ?? null, error: answers[name]?.error ?? null })) as never);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('en');
  });

  it('loads the visits only when asked, with Dubai time and clinic', async () => {
    render(<Page />);
    const show = await screen.findByRole('button', { name: 'Upcoming visits' });
    expect(calls('patient_family_appointments')).toHaveLength(0);
    fireEvent.click(show);
    const list = await screen.findByTestId('family-visits');
    expect(calls('patient_family_appointments')).toEqual([{ p_id: 'l1' }]);
    expect(list).toHaveTextContent(/Dec 28, 2026 · 10:30/);
    expect(list).toHaveTextContent('Test Clinic');
    expect(list).toHaveTextContent('Clinic not listed');
  });

  it('says what is shared before accepting, and sends the answer', async () => {
    render(<Page />);
    const box = await screen.findByRole('region', { name: 'Requests to answer' });
    expect(box).toHaveTextContent('Test Sender');
    expect(box).toHaveTextContent('sender@example.test');
    expect(box).toHaveTextContent(/date, time and clinic of each other's upcoming visits/);
    fireEvent.click(within(box).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('You are now linked as family.')).toBeInTheDocument();
    expect(calls('patient_family_answer')).toEqual([{ p_id: 'l2', p_accept: true }]);

    fireEvent.click(await screen.findByRole('button', { name: 'No, thanks' }));
    await waitFor(() => expect(calls('patient_family_answer')).toHaveLength(2));
    expect(calls('patient_family_answer')[1]).toEqual({ p_id: 'l2', p_accept: false });
  });

  it('ends a link only after the question, and refreshes the list', async () => {
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const sheet = screen.getByRole('dialog', { name: 'End this family link?' });
    expect(calls('patient_family_remove')).toHaveLength(0);
    answers.patient_family_overview = { data: EMPTY };
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('No family members linked yet.')).toBeInTheDocument();
    expect(calls('patient_family_remove')).toEqual([{ p_id: 'l1' }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends a request, and never says whether the email has an account', async () => {
    answers.patient_family_overview = { data: EMPTY };
    render(<Page adding />);
    const send = await screen.findByRole('button', { name: 'Agree and send' });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' asked@example.test ' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'child' } });
    fireEvent.click(send);
    expect(await screen.findByText(/If this email has a CeenAiX account/)).toBeInTheDocument();
    expect(calls('patient_family_request')).toEqual([{ p_email: 'asked@example.test', p_relationship: 'child' }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['own_email', 'This is your own email.'],
    ['new row violates row-level security', "This didn't work. Please try again."],
  ])('shows a plain reason for %s and keeps the form', async (message, text) => {
    answers.patient_family_request = { error: { message } };
    render(<Page adding />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'a@example.test' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agree and send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('textbox')).toHaveValue('a@example.test');
  });

  it.each([
    ['under_18', /only for people aged 18 or older/],
    ['no_birth_date', /Add your date of birth/],
  ])('has no form for %s', async (can_link, text) => {
    answers.patient_family_overview = { data: { ...EMPTY, can_link } };
    render(<Page adding />);
    expect(await screen.findByRole('dialog')).toHaveTextContent(text);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows an empty answer as a failure, not as no family', async () => {
    answers = {};
    render(<Page />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Your family links couldn't be loaded.");
    expect(screen.queryByText('No family members linked yet.')).not.toBeInTheDocument();
    answers.patient_family_overview = { data: FULL };
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Upcoming visits' }));
    expect(await screen.findByText("The visits couldn't be loaded.", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText('No upcoming visits.')).not.toBeInTheDocument();
  });

  it('is in Arabic, with the Arabic clinic name', async () => {
    await i18n.changeLanguage('ar');
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'الزيارات القادمة' }));
    expect(await screen.findByTestId('family-visits')).toHaveTextContent('عيادة الاختبار');
    expect(screen.getByText('طلبات بانتظار ردك')).toBeInTheDocument();
  });
});
