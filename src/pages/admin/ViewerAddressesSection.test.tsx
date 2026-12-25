import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { viewerHostFrom } from '../../lib/viewer-address';
import { ViewerAddressesSection } from './ViewerAddressesSection';

const rpcMock = vi.mocked(supabase.rpc);
const labs = [
  { id: 'lab-a', name: 'Alpha Lab', is_active: true, addresses: [{ host: 'pacs.alpha.test', added_at: '2026-12-20T08:00:00Z', links: 1250 }] },
  { id: 'lab-b', name: 'Beta Lab', is_active: true, addresses: [] },
  { id: 'lab-c', name: 'Closed Lab', is_active: false, addresses: [{ host: 'old.test', added_at: '2026-12-01T08:00:00Z', links: 0 }] },
];
let listAnswer: { data: unknown; error: unknown };
let saveAnswer: (args: Record<string, unknown>) => { data: unknown; error: unknown };

const renderSection = async () => {
  render(<ViewerAddressesSection />);
  await act(async () => undefined);
};
const saves = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_set_lab_viewer_address').map(([, args]) => args);
const add = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Allow address' })));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  listAnswer = { data: { labs }, error: null };
  saveAnswer = (args) => ({ data: { host: args.p_host, allowed: args.p_allowed }, error: null });
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) =>
    Promise.resolve(name === 'admin_lab_viewer_addresses' ? listAnswer : saveAnswer(args))) as never);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Image viewer addresses (QA-641, B-L09)', () => {
  it('takes the server name out of a pasted link', () => {
    expect(viewerHostFrom(' https://PACS.Lab.test:443/viewer?x=1 ')).toBe('pacs.lab.test');
    expect(viewerHostFrom('img.lab.test:8443')).toBe('img.lab.test:8443');
    for (const bad of ['', 'pacs', '*.lab.test', 'http://pacs.lab.test', 'user@pacs.lab.test', '10.0.0.1']) expect(viewerHostFrom(bad)).toBeNull();
  });

  it('allows an address for a lab', async () => {
    await renderSection();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose a lab', 'Alpha Lab', 'Beta Lab']);
    fireEvent.change(screen.getByLabelText('Lab'), { target: { value: 'lab-b' } });
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'pacs' } });
    expect(screen.getByLabelText('Address')).toBeInvalid();
    expect(screen.getByRole('button', { name: 'Allow address' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'https://pacs.beta.test/viewer' } });
    await add();
    expect(saves()).toEqual([{ p_lab_id: 'lab-b', p_host: 'pacs.beta.test', p_allowed: true }]);
    expect(screen.getByRole('status')).toHaveTextContent('pacs.beta.test is allowed.');
    expect(screen.getByLabelText('Address')).toHaveValue('');
  });

  it('lists the labs that have one, and removes it', async () => {
    await renderSection();
    const rows = screen.getAllByTestId('viewer-lab');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('pacs.alpha.test · Links: 1250');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove pacs.alpha.test from Alpha Lab' })));
    expect(saves()).toEqual([{ p_lab_id: 'lab-a', p_host: 'pacs.alpha.test', p_allowed: false }]);
    expect(screen.getByRole('status')).toHaveTextContent('pacs.alpha.test is no longer allowed. Its links are hidden.');
  });

  it('a refusal is a plain message', async () => {
    saveAnswer = () => ({ data: null, error: { message: 'Laboratory not found.' } });
    await renderSection();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove pacs.alpha.test from Alpha Lab' })));
    expect(screen.getByRole('alert')).toHaveTextContent('This lab no longer exists.');
  });

  it('says so when nothing is allowed yet, and never when the list failed', async () => {
    listAnswer = { data: { labs: [labs[1]] }, error: null };
    await renderSection();
    expect(screen.getByText('No address is allowed yet.')).toBeInTheDocument();
    cleanup();
    listAnswer = { data: null, error: null };
    await renderSection();
    expect(screen.getByRole('alert')).toHaveTextContent("Viewer addresses couldn't be loaded.");
    expect(screen.queryByText('No address is allowed yet.')).not.toBeInTheDocument();
  });

  it('is in Arabic, with Arabic numerals', async () => {
    await i18n.changeLanguage('ar');
    await renderSection();
    expect(within(screen.getAllByTestId('viewer-lab')[0]).getByText(/الروابط: ١٬٢٥٠/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'عناوين أنظمة الصور' })).toBeInTheDocument();
  });
});
