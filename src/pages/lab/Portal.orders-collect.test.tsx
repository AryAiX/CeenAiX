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
const newOrder = (id: string) =>
  labSample({
    id,
    orderCode: `LAB-${id}`,
    patientName: `Test Patient ${id}`,
    status: 'ordered',
    tests: [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', status: 'ordered', resultValue: null })],
  });

const renderOrders = () => {
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const card = (page: HTMLElement, patient: string) => within(page).getByText(patient).closest('article') as HTMLElement;

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: [newOrder('one'), newOrder('two')] }),
    loading: false,
    error: null,
    refetch,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

/** The database answers for one sample: claim, then confirm specimen. */
const collectedOk = (id: string) => {
  vi.mocked(supabase.rpc)
    .mockResolvedValueOnce({ data: { id }, error: null } as never)
    .mockResolvedValueOnce({ data: { id, status: 'collected' }, error: null } as never);
};

describe('Lab orders: mark sample collected (QA-408)', () => {
  it('says what the button really does, and asks before saving', () => {
    const page = renderOrders();

    fireEvent.click(within(card(page, 'Test Patient one')).getByRole('button', { name: 'Mark sample collected' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/saved as collected now/)).toBeInTheDocument();
    expect(within(dialog).getByText('Test Patient one')).toBeInTheDocument();
    expect(within(dialog).queryByText('Test Patient two')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('marks it collected after confirmation and reports the result', async () => {
    collectedOk('one');
    const page = renderOrders();
    fireEvent.click(within(card(page, 'Test Patient one')).getByRole('button', { name: 'Mark sample collected' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark collected' }));

    expect(await within(dialog).findByText('Marked 1 of 1 as collected.')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('lab_confirm_specimen', { target_order_id: 'one' });
    expect(refetch).toHaveBeenCalled();
  });

  it('"Mark all collected" lists every new order first, and keeps going after a failure', async () => {
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: null, error: { message: 'Order not found or already claimed by another lab.' } } as never);
    collectedOk('two');
    const page = renderOrders();

    fireEvent.click(within(page).getByRole('button', { name: 'Mark all collected (2)' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Test Patient one')).toBeInTheDocument();
    expect(within(dialog).getByText('Test Patient two')).toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark collected' }));

    expect(await within(dialog).findByText('Marked 1 of 2 as collected.')).toBeInTheDocument();
    expect(within(dialog).getByText(/LAB-one/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/already claimed by another lab/)).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    fireEvent.click(within(page).getByRole('button', { name: 'تسجيل جمع الكل (٢)' }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'تسجيل جمع العينات' })).toBeInTheDocument();
  });
});
