import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { supabase } from '../../lib/supabase';
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const refetch = vi.fn();
const noResult = (id: string) => [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', status: 'ordered', resultValue: null })];

const newOrder = labSample({ id: 'new', orderCode: 'LAB-NEW', patientName: 'Test Patient New', status: 'ordered', tests: noResult('new') });
const released = labSample({
  id: 'released',
  orderCode: 'LAB-REL',
  patientName: 'Test Patient Released',
  status: 'resulted',
  releasedAt: '2026-12-06T05:00:00.000Z',
});

const renderOrders = () => {
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  // "All" tab: every order.
  fireEvent.click(screen.getByRole('button', { name: /^All \(/ }));
  return screen.getByRole('main');
};

const card = (page: HTMLElement, patient: string) => within(page).getByText(patient).closest('article') as HTMLElement;

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: [newOrder, released] }),
    loading: false,
    error: null,
    refetch,
  });
  vi.spyOn(window, 'prompt').mockReturnValue('');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab orders reject (QA-406)', () => {
  it('offers Reject only for orders without results', () => {
    const page = renderOrders();

    expect(within(card(page, 'Test Patient New')).getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    expect(within(card(page, 'Test Patient Released')).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('asks for a required reason in a dialog, not a browser prompt', () => {
    const page = renderOrders();

    fireEvent.click(within(card(page, 'Test Patient New')).getByRole('button', { name: 'Reject' }));

    expect(window.prompt).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('LAB-NEW')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reject order' })).toBeDisabled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('rejects with the reason after confirmation', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    const page = renderOrders();
    fireEvent.click(within(card(page, 'Test Patient New')).getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Sample haemolysed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject order' }));

    expect(await screen.findByRole('main')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('lab_reject_order', {
      target_order_id: 'new',
      rejection_reason: 'Sample haemolysed',
    });
    expect(refetch).toHaveBeenCalled();
  });

  it('shows a plain message when the database refuses', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Only orders without results can be rejected.' },
    } as never);
    const page = renderOrders();
    fireEvent.click(within(card(page, 'Test Patient New')).getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Wrong tube' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject order' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("This order already has results, so it can't be rejected.");
  });

  it('shows the dialog in Arabic with logical classes only', async () => {
    await i18n.changeLanguage('ar');
    render(
      <MemoryRouter>
        <LabOrders />
      </MemoryRouter>
    );
    const page = screen.getByRole('main');
    fireEvent.click(within(card(page, 'Test Patient New')).getByRole('button', { name: 'رفض' }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByRole('heading', { name: 'رفض هذا الطلب' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('السبب')).toBeInTheDocument();
    const classes = Array.from(dialog.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)(-|\s|$)/);
  });
});
