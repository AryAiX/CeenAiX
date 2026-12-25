import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useDoctorDashboard } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
import { DoctorEarnings } from './Earnings';

vi.mock('../../hooks', () => ({ useDoctorDashboard: vi.fn() }));
vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => new Promise(() => undefined)) },
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

/** Intl puts a non-breaking space between the currency and the amount, so they never wrap apart. */
const plain = (value: string) => value.replace(/\u00a0/g, ' ');

const renderEarnings = (overrides: Record<string, unknown> = {}, fee: number | null = 300) => {
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' }, doctorProfile: { consultation_fee: fee } } as never);
  vi.mocked(useDoctorDashboard).mockReturnValue({
    data: {
      completedTodayAppointments: 2,
      todayAppointments: 5,
      bookedToday: { value: 450, visits: 3, withoutPrice: 1 },
      pendingReviews: 9,
      todaySchedule: [
        { id: 'a1', patientName: 'Done Patient', chiefComplaint: 'Follow-up', type: 'in_person', status: 'completed', bookedPrice: 250 },
        { id: 'a2', patientName: 'Later Patient', chiefComplaint: null, type: 'in_person', status: 'scheduled', bookedPrice: 200 },
        { id: 'a3', patientName: 'Unpriced Patient', chiefComplaint: null, type: 'in_person', status: 'confirmed', bookedPrice: null },
      ],
      ...overrides,
    },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);
  return render(
    <MemoryRouter>
      <DoctorEarnings />
    </MemoryRouter>
  );
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
});

describe('DoctorEarnings (QA-158)', () => {
  it('has no placeholder tabs, dead export button or developer notes', () => {
    const { container } = renderEarnings();
    const text = container.textContent ?? '';
    for (const leftover of ['Transactions', 'Claims', 'Analytics', 'Export tab data', 'data model', 'billing model', 'CPD']) {
      expect(text).not.toContain(leftover);
    }
    expect(screen.queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
  });

  it('shows completed / scheduled appointments instead of unrelated clinical reviews', () => {
    renderEarnings();
    expect(screen.getByText(i18n.t('doctor.earnings.appointmentsToday'))).toBeInTheDocument();
    expect(screen.getByText('2 / 5')).toBeInTheDocument();
    expect(screen.queryByText('9')).not.toBeInTheDocument();
  });

  it('says the figures are booked value, not payments (QA-637)', () => {
    const { container } = renderEarnings();
    expect(screen.getByText('Booked value today (not payments)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Booked value (not payments)' })).toBeInTheDocument();
    expect(screen.getByText(/Payments, payouts and VAT are not recorded/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Earned today|estimate/i);
  });

  it('uses the price saved on each visit, not the fee the doctor has now (QA-637)', () => {
    const { container } = renderEarnings();
    const text = plain(container.textContent ?? '');
    expect(plain(screen.getByRole('heading', { level: 1 }).textContent ?? '')).toBe('AED 450');
    expect(text).toContain('Without a saved price: 1');
    expect(text).toContain('AED 250Completed visits today');
    expect(text).toContain('AED 200Still to come today');
    expect(text).toContain('AED 300Consultation fee');
    expect(text).toContain('Later PatientIn-personAED 200'.replace('In-person', 'in_person'));
    expect(text).not.toMatch(/AED (600|1,500)/);
  });
});

describe('money formatting (QA-159)', () => {
  it('formats AED for each language', () => {
    expect(plain(formatLocaleCurrency(300, 'en'))).toBe('AED 300');
    expect(plain(formatLocaleCurrency(1250.5, 'en'))).toBe('AED 1,250.50');
    expect(formatLocaleCurrency(300, 'ar')).toContain('٣٠٠');
    expect(formatLocaleCurrency(300, 'ar')).toContain('د.إ');
    expect(formatLocaleCurrency(300, 'ar')).not.toContain('AED');
  });
});

describe('DoctorEarnings language and labels (QA-159)', () => {
  it('labels the big number and shows money in Arabic format', async () => {
    await i18n.changeLanguage('ar');
    const { container } = renderEarnings();
    const text = container.textContent ?? '';
    expect(screen.getByText('قيمة حجوزات اليوم (ليست مدفوعات)')).toBeInTheDocument();
    expect(plain(text)).toContain(plain(formatLocaleCurrency(450, 'ar')));
    for (const english of ['AED', 'Retry', 'Completed today', "Today's projection", 'Consultation fee', 'completed']) {
      expect(text).not.toContain(english);
    }
  });

  it('shows dashes instead of zero when there is no fee and no saved price', () => {
    renderEarnings({ bookedToday: { value: null, visits: 0, withoutPrice: 0 }, todaySchedule: [] }, null);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('—');
    expect(screen.queryByText(/AED 0/)).not.toBeInTheDocument();
  });
});
