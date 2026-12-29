import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useAppointments, useQuery } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { DoctorAppointments } from './Appointments';

vi.mock('../../hooks', () => ({ useAppointments: vi.fn(), useQuery: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

const plain = (text: string | null) => (text ?? '').replace(/\u00a0/g, ' ').replace(/[\u200e\u200f]/g, '');

const visit = (id: string, scheduled_at: string, status: string, price_amount: number | null) => ({
  id,
  patient_id: `p-${id}`,
  doctor_id: 'doc-1',
  type: 'in_person',
  status,
  scheduled_at,
  duration_minutes: 30,
  chief_complaint: `Reason ${id}`,
  price_amount,
  price_currency: price_amount === null ? null : 'AED',
});

const renderPage = (appointments: unknown[]) => {
  vi.mocked(useAppointments).mockReturnValue({ data: appointments, loading: false, error: null, refetch: vi.fn() } as never);
  render(
    <MemoryRouter initialEntries={['/doctor/appointments']}>
      <DoctorAppointments />
    </MemoryRouter>
  );
};

const bookedCard = (name: RegExp) => plain(screen.getByRole('button', { name }).textContent);

describe('Doctor appointments: booked value (QA-637)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Wednesday 23 Dec 2026, 12:00 in Dubai.
    vi.setSystemTime(new Date('2026-12-23T08:00:00Z'));
    // The doctor's fee is 300 now; the visits below were booked at other prices.
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doc-1' }, doctorProfile: { consultation_fee: 300 } } as never);
    vi.mocked(useQuery).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await i18n.changeLanguage('en');
  });

  it('adds the prices saved at booking for the week and today, without cancelled visits and no-shows', () => {
    renderPage([
      visit('a', '2026-12-22T08:00:00Z', 'completed', 250),
      visit('b', '2026-12-23T07:00:00Z', 'completed', 200),
      visit('c', '2026-12-23T10:00:00Z', 'scheduled', 150),
      visit('d', '2026-12-23T11:00:00Z', 'cancelled', 999),
      visit('e', '2026-12-22T11:00:00Z', 'no_show', 999),
      visit('f', '2026-11-03T08:00:00Z', 'completed', 999),
    ]);

    const card = bookedCard(/Booked value this week \(not payments\)/);
    expect(card).toContain('AED 600');
    expect(card).toContain('Today: AED 350');
    expect(screen.queryByText('Week Revenue')).not.toBeInTheDocument();
  });

  it('shows the saved price of a visit on the calendar, and none when none was saved', () => {
    renderPage([visit('a', '2026-12-23T07:00:00Z', 'completed', 250), visit('b', '2026-12-23T10:00:00Z', 'scheduled', null)]);

    expect(plain(screen.getAllByText('Reason a')[0].closest('button')?.textContent ?? '')).toContain('AED 250');
    expect(plain(screen.getAllByText('Reason b')[0].closest('button')?.textContent ?? '')).not.toContain('AED');
  });

  it('shows a dash when no price was saved, in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    renderPage([visit('b', '2026-12-23T10:00:00Z', 'scheduled', null)]);

    expect(bookedCard(/قيمة حجوزات هذا الأسبوع/)).toMatch(/—.*اليوم: —/);
  });
});
