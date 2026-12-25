import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

import i18n from '../i18n';
import { supabase } from '../lib/supabase';
import { BookedValueReport } from './BookedValueReport';

const rpcMock = vi.mocked(supabase.rpc);
const plain = (text: string | null) => (text ?? '').replace(/\u00a0/g, ' ').replace(/[\u200e\u200f]/g, '');

const report = (overrides: Record<string, unknown> = {}) => ({
  from: '2026-11-26',
  to: '2026-12-25',
  current: { booked_value: 1250.5, visits: 7, without_price: 2 },
  previous: { booked_value: 100, visits: 1, without_price: 0 },
  places: [
    { facility_id: 'f1', organization_id: 'o1', name: 'Test Clinic', booked_value: 1250.5, visits: 5, without_price: 0 },
    { facility_id: null, organization_id: null, name: null, booked_value: null, visits: 2, without_price: 2 },
  ],
  ...overrides,
});

const answer = (data: unknown, error: { message: string } | null = null) =>
  rpcMock.mockImplementation((() => Promise.resolve({ data, error })) as never);

beforeEach(() => {
  rpcMock.mockReset();
  answer(report());
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('BookedValueReport (QA-637)', () => {
  it('shows the total, the period before and each clinic, and says it is not payments', async () => {
    render(<BookedValueReport scope="doctor" />);

    const total = await screen.findByTestId('booked-value-total');
    expect(plain(total.textContent)).toBe('AED 1,250.507 visits · Without a saved price: 2Nov 26, 2026 to Dec 25, 2026, Dubai time');
    expect(plain(screen.getByTestId('booked-value-before').textContent)).toBe('Previous 30 days: AED 100 · 1 visit');
    expect(screen.getByRole('heading', { name: 'Booked value (not payments)' })).toBeInTheDocument();
    expect(screen.getByText(/Payments, payouts and VAT are not recorded/)).toBeInTheDocument();

    const [clinic, independent] = screen.getAllByTestId('booked-value-place');
    expect(plain(clinic.textContent)).toBe('Test Clinic5 visitsAED 1,250.50');
    expect(plain(independent.textContent)).toBe('No clinic (independent doctor)2 visits · Without a saved price: 2—');
  });

  it('asks for the right scope and period', async () => {
    const { unmount } = render(<BookedValueReport scope="doctor" />);
    await screen.findByTestId('booked-value-total');
    expect(rpcMock).toHaveBeenLastCalledWith('doctor_booked_value', { p_days: 30 });
    unmount();

    render(<BookedValueReport scope="admin" />);
    await screen.findByTestId('booked-value-total');
    expect(rpcMock).toHaveBeenLastCalledWith('admin_booked_value', { p_days: 30 });

    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    await waitFor(() => expect(rpcMock).toHaveBeenLastCalledWith('admin_booked_value', { p_days: 90 }));
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByTestId('booked-value-before')).toHaveTextContent('Previous 90 days');
  });

  it('shows a dash, not AED 0, when nothing was booked', async () => {
    const none = { booked_value: null, visits: 0, without_price: 0 };
    answer(report({ current: none, previous: none, places: [] }));
    render(<BookedValueReport scope="doctor" />);

    expect(await screen.findByTestId('booked-value-total')).toHaveTextContent('—0 visits');
    expect(screen.getByText('No visits in this period.')).toBeInTheDocument();
    expect(screen.queryByTestId('booked-value-before')).not.toBeInTheDocument();
    expect(screen.queryByText(/AED 0/)).not.toBeInTheDocument();
  });

  it('a failure shows a plain message and can be tried again', async () => {
    answer(null, { message: 'permission denied for function doctor_booked_value' });
    render(<BookedValueReport scope="doctor" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The booked value couldn't be loaded.");
    expect(alert).not.toHaveTextContent('permission denied');

    answer(report());
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByTestId('booked-value-total')).toBeInTheDocument();
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const { container } = render(<BookedValueReport scope="admin" />);

    const total = await screen.findByTestId('booked-value-total');
    expect(total).toHaveTextContent('١٬٢٥٠٫٥٠');
    expect(total).toHaveTextContent('٧ زيارات · دون سعر محفوظ: ٢');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('قيمة الحجوزات (ليست مدفوعات)');
    expect((container.textContent ?? '').replace('Test Clinic', '').match(/[A-Za-z]{2,}|[0-9]/g)).toBeNull();
  });
});
