import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsurerLinksSection } from './InsurerLinksSection';

const rpcMock = vi.mocked(supabase.rpc);
const insurers = [
  { id: 'org-a', name: 'Alpha National Health' },
  { id: 'org-b', name: 'Beta Cover' },
];
const open = {
  key: 'alpha',
  name: 'Alpha',
  plans: 2,
  patients: 1250,
  confirmed_at: null,
  insurer: null,
  suggestion: { id: 'org-a', name: 'Alpha National Health' },
};
const linkedTo = (over: Record<string, unknown> = {}) => ({
  ...open,
  key: 'beta',
  name: 'Beta',
  confirmed_at: '2026-12-20T08:00:00Z',
  insurer: { id: 'org-b', name: 'Beta Cover', status: 'active', has_details: true, ...over },
  suggestion: null,
});
let listAnswer: { data: unknown; error: unknown };
let saveAnswer: (args: Record<string, unknown>) => { data: unknown; error: unknown };

const renderSection = async () => {
  render(<InsurerLinksSection />);
  await act(async () => undefined);
};
const rows = () => screen.getAllByTestId('insurer-link');
const saves = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_set_insurer_company_link').map(([, args]) => args);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  listAnswer = { data: { companies: [open, linkedTo()], insurers }, error: null };
  saveAnswer = (args) => ({ data: { key: 'x', organization_id: args.p_organization_id }, error: null });
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) =>
    Promise.resolve(name === 'admin_insurer_company_links' ? listAnswer : saveAnswer(args))) as never);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Insurer names on the plans (QA-640, B-M04)', () => {
  it('a matching name is only a suggestion: nothing is chosen or saved until the admin does it', async () => {
    await renderSection();
    const [first] = rows();
    expect(first).toHaveTextContent('Plans: 2 · Patients: 1250');
    expect(first).toHaveTextContent('Possible match: Alpha National Health.');
    expect(within(first).getByRole('combobox')).toHaveValue('');
    expect(within(first).getByRole('button', { name: 'Confirm link for Alpha' })).toBeDisabled();

    fireEvent.click(within(first).getByRole('button', { name: 'Choose it' }));
    expect(within(first).getByRole('combobox')).toHaveValue('org-a');
    expect(saves()).toEqual([]);

    listAnswer = { data: { companies: [linkedTo()], insurers }, error: null };
    await act(async () => void fireEvent.click(within(first).getByRole('button', { name: 'Confirm link for Alpha' })));
    expect(saves()).toEqual([{ p_company_name: 'Alpha', p_organization_id: 'org-a' }]);
    expect(screen.getByRole('status')).toHaveTextContent('Alpha is linked.');
    expect(rows()).toHaveLength(1);
  });

  it('the admin can choose another insurer', async () => {
    await renderSection();
    fireEvent.change(within(rows()[0]).getByRole('combobox', { name: 'Insurer for Alpha' }), { target: { value: 'org-b' } });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Confirm link for Alpha' })));
    expect(saves()).toEqual([{ p_company_name: 'Alpha', p_organization_id: 'org-b' }]);
  });

  it('a confirmed link shows its date and can be removed', async () => {
    await renderSection();
    const linked = rows()[1];
    expect(linked).toHaveTextContent('Linked to Beta Cover · confirmed Dec 20, 2026');
    expect(linked).toHaveTextContent('Contact details are ready for patients.');
    await act(async () => void fireEvent.click(within(linked).getByRole('button', { name: 'Remove link for Beta' })));
    expect(saves()).toEqual([{ p_company_name: 'Beta', p_organization_id: null }]);
    expect(screen.getByRole('status')).toHaveTextContent('The link for Beta is removed.');
  });

  it.each([
    [{ has_details: false }, "This insurer hasn't added contact details yet."],
    [{ status: 'suspended' }, "This insurer is not active, so patients don't see its details."],
  ])('says why patients see nothing: %o', async (over, text) => {
    listAnswer = { data: { companies: [linkedTo(over)], insurers }, error: null };
    await renderSection();
    expect(rows()[0]).toHaveTextContent(text);
    expect(rows()[0]).not.toHaveTextContent('ready for patients');
  });

  it('a refusal, and an answer that is not what was sent, are plain messages', async () => {
    await renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Choose it' }));
    saveAnswer = () => ({ data: null, error: { message: 'Choose an active insurer.' } });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Confirm link for Alpha' })));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an active insurer.');
    saveAnswer = () => ({ data: { key: 'alpha', organization_id: null }, error: null });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Confirm link for Alpha' })));
    expect(screen.getByRole('alert')).toHaveTextContent("couldn't be saved");
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('a failed load is a message with a retry, never "no names"', async () => {
    listAnswer = { data: null, error: null };
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent("Insurer names couldn't be loaded.");
    expect(screen.queryByText('No plan has an insurer name yet.')).not.toBeInTheDocument();
  });

  it('is in Arabic, with Arabic numerals', async () => {
    await i18n.changeLanguage('ar');
    await renderSection();
    expect(rows()[0]).toHaveTextContent('الخطط: ٢ · المرضى: ١٬٢٥٠');
    expect(within(rows()[0]).getByRole('button', { name: 'تأكيد ربط Alpha' })).toBeInTheDocument();
  });
});
