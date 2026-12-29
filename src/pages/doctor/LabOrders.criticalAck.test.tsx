import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useDoctorLabOrders } from '../../hooks';
import type { DoctorCriticalAlert } from '../../hooks/use-doctor-lab-orders';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { DoctorLabOrders } from './LabOrders';

vi.mock('../../hooks', () => ({ useDoctorLabOrders: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

/**
 * QA-618 (Q5, B-D06): the doctor acknowledges a critical result in the app, as its own recorded step
 * (opening it is not acknowledging it). The minutes are shown as the doctor's target.
 */
const labItem = (id: string, testName: string, overrides: Record<string, unknown> = {}) => ({
  id,
  test_name: testName,
  test_name_ar: null,
  test_code: null,
  status: 'resulted',
  result_value: '6.9',
  numeric_value: null,
  result_unit: 'mmol/L',
  reference_range: '3.5-5.1',
  is_abnormal: true,
  flag: 'HH',
  status_category: null,
  resulted_at: '2026-12-24T05:00:00Z',
  lab_test_catalog_suggestion_id: null,
  ...overrides,
});

const alert = (itemId: string, overrides: Partial<DoctorCriticalAlert> = {}): DoctorCriticalAlert => ({
  id: `alert-${itemId}`,
  labOrderItemId: itemId,
  alertedAt: '2026-12-24T05:01:00Z',
  acknowledgedAt: null,
  escalatedAt: null,
  ...overrides,
});

const order = (id: string, items: ReturnType<typeof labItem>[], criticalAlerts: DoctorCriticalAlert[] | undefined) => ({
  id,
  patient_id: `patient-${id}`,
  appointment_id: null,
  status: 'resulted',
  ordered_at: '2026-12-24T04:00:00Z',
  results_released_at: null as string | null,
  patientName: 'Critical Patient',
  patientEmail: null,
  items,
  criticalAlerts,
});

let refetch: ReturnType<typeof vi.fn>;
const renderWith = (orders: ReturnType<typeof order>[]) => {
  refetch = vi.fn().mockResolvedValue(undefined);
  vi.mocked(useDoctorLabOrders).mockReturnValue({ data: orders, loading: false, error: null, refetch } as never);
  return render(
    <MemoryRouter>
      <DoctorLabOrders />
    </MemoryRouter>
  );
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
  vi.mocked(supabase.rpc).mockReset();
});

describe('Acknowledging a critical result (QA-618)', () => {
  it('shows the target and an Acknowledge button, on the banner and on the result', () => {
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k')])]);
    const pending = screen.getAllByTestId('critical-ack-pending');
    expect(pending).toHaveLength(2);
    expect(pending[0]).toHaveTextContent(
      'Your target: acknowledge it now. Reminders follow at 15 and 30 minutes; at 60 minutes the lab supervisor and the clinic are told.'
    );
    expect(screen.getAllByRole('button', { name: 'Acknowledge result' })).toHaveLength(2);
    // Showing the result does not acknowledge it.
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('records the acknowledgement through the database, then reloads', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: '2026-12-24T05:10:00Z', error: null } as never);
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k')])]);
    await userEvent.click(screen.getAllByTestId('critical-acknowledge')[0]);
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(supabase.rpc).toHaveBeenCalledWith('doctor_acknowledge_critical_result', { p_lab_order_item_id: 'k' });
    expect(await screen.findByText('Critical result acknowledged.')).toBeInTheDocument();
  });

  it('says so when it could not be saved', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } } as never);
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k')])]);
    await userEvent.click(screen.getAllByTestId('critical-acknowledge')[0]);
    expect(await screen.findByText("Couldn't record the acknowledgement. Try again.")).toBeInTheDocument();
    expect(refetch).not.toHaveBeenCalled();
  });

  it('shows who-acknowledged time instead of the button once acknowledged', () => {
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k', { acknowledgedAt: '2026-12-24T05:10:00Z' })])]);
    expect(screen.queryByTestId('critical-acknowledge')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('critical-acknowledged')[0]).toHaveTextContent('Acknowledged on Dec 24, 2026 at 09:10');
  });

  it('says when it was escalated', () => {
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k', { escalatedAt: '2026-12-24T06:01:00Z' })])]);
    expect(screen.getAllByTestId('critical-escalated')[0]).toHaveTextContent(
      'Not acknowledged after 60 minutes: the lab supervisor and the clinic have been told.'
    );
    expect(screen.getAllByTestId('critical-acknowledge').length).toBeGreaterThan(0);
  });

  it('shows no button for a result that was never sent as an alert (older results)', () => {
    renderWith([order('1', [labItem('k', 'Potassium')], [])]);
    expect(screen.queryByTestId('critical-acknowledge')).not.toBeInTheDocument();
    renderWith([order('2', [labItem('j', 'Sodium')], undefined)]);
    expect(screen.queryByTestId('critical-acknowledge')).not.toBeInTheDocument();
  });

  it('asks again when an acknowledged result is corrected to another critical value (QA-652)', () => {
    // Both alerts carry the time of the result, so the older one can come first.
    renderWith([
      order('1', [labItem('k', 'Potassium', { corrected_at: '2026-12-24T05:20:00Z' })], [
        alert('k', { id: 'old', acknowledgedAt: '2026-12-24T05:10:00Z' }),
        alert('k', { id: 'new' }),
      ]),
    ]);
    expect(screen.getAllByTestId('critical-acknowledge')).toHaveLength(2);
    expect(screen.queryByTestId('critical-acknowledged')).not.toBeInTheDocument();
  });

  it('keeps the button of an open alert when the result is corrected to a normal value (QA-652)', () => {
    const corrected = labItem('k', 'Potassium', { flag: 'N', is_abnormal: false, result_value: '4.1', corrected_at: '2026-12-24T05:20:00Z' });
    const { unmount } = renderWith([order('1', [corrected], [alert('k')])]);
    expect(screen.getAllByTestId('critical-acknowledge')).toHaveLength(1);
    unmount();
    renderWith([order('1', [corrected], [alert('k', { acknowledgedAt: '2026-12-24T05:10:00Z' })])]);
    expect(screen.queryByTestId('critical-acknowledge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('critical-acknowledged')).not.toBeInTheDocument();
  });

  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderWith([order('1', [labItem('k', 'Potassium')], [alert('k')])]);
    const [pending] = screen.getAllByTestId('critical-ack-pending');
    expect(within(pending).getByRole('button')).toHaveTextContent('تأكيد الاطلاع على النتيجة');
    expect(pending.textContent ?? '').toMatch(/^هدفك: تأكيد الاطلاع الآن/);
    expect(pending.textContent ?? '').not.toMatch(/[A-Za-z0-9]/);
  });
});
