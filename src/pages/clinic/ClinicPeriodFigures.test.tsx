import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import type { PeriodVisit } from '../../lib/clinic-period-figures';
import { ClinicPeriodFigures } from './ClinicPeriodFigures';

let seq = 0;
const many = (count: number, scheduled_at: string, status: string, price_amount: number | null = null): PeriodVisit[] =>
  Array.from({ length: count }, () => {
    seq += 1;
    return { id: `v${seq}`, patient_id: `p${seq}`, doctor_id: 'd1', scheduled_at, status, price_amount };
  });
const NOW_IN = '2026-11-10T06:00:00Z'; // 10:00 Dubai, in the last 30 days
const BEFORE = '2026-10-10T06:00:00Z'; // in the 30 days before
const card = (key: string) => screen.getByTestId(`clinic-period-${key}`);
const show = (visits: PeriodVisit[], historyComplete = true) =>
  render(<ClinicPeriodFigures visits={visits} historyComplete={historyComplete} />);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-24T08:00:00Z'));
});
afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

describe('Clinic figures per period (QA-636)', () => {
  it('shows rates and arrows against the 30 days before', () => {
    show([
      ...many(16, NOW_IN, 'completed', 100),
      ...many(4, NOW_IN, 'no_show', 100),
      ...many(5, NOW_IN, 'cancelled', 100),
      ...many(9, BEFORE, 'completed', 100),
      ...many(1, BEFORE, 'no_show', 100),
      ...many(10, BEFORE, 'cancelled', 100),
    ]);
    expect(screen.getByText('Oct 26, 2026 to Nov 24, 2026, clinic time (Dubai)')).toBeInTheDocument();
    expect(card('booked')).toHaveTextContent('25');
    expect(card('booked')).toHaveTextContent('Up 25% from the previous 30 days');
    expect(card('no-show')).toHaveTextContent('20%');
    expect(card('no-show')).toHaveTextContent('Up 10 points from the previous 30 days');
    expect(card('cancelled')).toHaveTextContent('20%');
    expect(card('cancelled')).toHaveTextContent('Down 30 points from the previous 30 days');
    expect(card('new-patients')).toHaveTextContent('16');
    expect(card('booked-value')).toHaveTextContent('Booked value (not payments)');
    expect(card('booked-value')).toHaveTextContent(/AED\s1,600/);
    // More no-shows is bad news, fewer cancellations is good news.
    expect(within(card('no-show')).getByText(/Up 10/).parentElement).toHaveClass('text-red-700');
    expect(within(card('cancelled')).getByText(/Down 30/).parentElement).toHaveClass('text-emerald-700');
  });

  it('under 10 visits: counts and differences, no percentages', () => {
    show([...many(5, NOW_IN, 'completed', 100), ...many(2, NOW_IN, 'no_show'), ...many(3, BEFORE, 'completed', 100)]);
    expect(card('booked')).toHaveTextContent('Up 4 from the previous 30 days');
    expect(card('no-show')).toHaveTextContent('2 of 7');
    expect(card('booked-value')).toHaveTextContent(/Up AED\s200 from/);
    expect(screen.getByText('Percentages are shown from 10 visits.')).toBeInTheDocument();
    expect(screen.getByTestId('clinic-period')).not.toHaveTextContent('%');
  });

  it('no arrow when the period before is empty, and no value without saved prices', () => {
    show(many(12, NOW_IN, 'completed'));
    expect(screen.getByTestId('clinic-period')).not.toHaveTextContent(/Up |Down |Same as/);
    expect(screen.getByText('No visits in the previous 30 days to compare with.')).toBeInTheDocument();
    expect(screen.queryByTestId('clinic-period-booked-value')).toBeNull();
  });

  it('says how many visits have no saved price, and hides new patients when old visits could not be read', () => {
    show([...many(2, NOW_IN, 'completed', 100), ...many(3, NOW_IN, 'completed')], false);
    expect(card('booked-value')).toHaveTextContent('Visits without a saved price: 3');
    expect(screen.queryByTestId('clinic-period-new-patients')).toBeNull();
  });

  it('shows visits by status and by clinic hour, and changes with the period', async () => {
    show([...many(2, NOW_IN, 'completed'), ...many(1, '2026-11-10T08:00:00Z', 'scheduled'), ...many(1, BEFORE, 'cancelled')]);
    expect(screen.getByTestId('clinic-period-status-open')).toHaveTextContent('Booked, not finished1');
    expect(screen.getByRole('img', { name: /Visits per hour: 10 AM 2, 11 AM 0, 12 PM 1/ })).toBeInTheDocument();
    expect(screen.getByTestId('clinic-period-status-cancelled')).toHaveTextContent('0');

    await userEvent.click(screen.getByRole('button', { name: '90 days' }));
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('clinic-period-status-cancelled')).toHaveTextContent('1');
  });

  it('says so when the period is empty', () => {
    show(many(1, '2025-01-01T06:00:00Z', 'completed'));
    expect(screen.getByText('No visits in this period.')).toBeInTheDocument();
  });

  it('speaks Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    show([...many(9, NOW_IN, 'completed'), ...many(1, NOW_IN, 'no_show'), ...many(7, BEFORE, 'completed'), ...many(3, BEFORE, 'no_show')]);
    expect(card('no-show')).toHaveTextContent('انخفاض بمقدار ٢٠ نقطة عن الفترة السابقة (٣٠ يومًا)');
    expect(card('booked')).toHaveTextContent('كما في الفترة السابقة');
    expect(screen.getByTestId('clinic-period').textContent).not.toMatch(/[A-Za-z0-9]/);
  });
});
