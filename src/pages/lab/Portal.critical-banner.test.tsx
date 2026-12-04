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

import { useLabOpsPortal, type LabPortalCriticalValue } from '../../hooks';
import i18n from '../../i18n';
import { LabDashboard } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

const withValues = (criticalValues: LabPortalCriticalValue[]) =>
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ criticalValues }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );

const banner = () => screen.getByRole('region', { name: /Critical values|قيم حرجة/ });
/** The page itself (the frame repeats some figures). */
const page = () => screen.getByRole('main');

let previousTz: string | undefined;

beforeEach(() => {
  // A browser outside Dubai: times must still be Dubai times.
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 10:00 in Dubai.
  vi.setSystemTime(new Date('2026-12-04T06:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab dashboard critical banner (QA-384)', () => {
  it('shows no made-up doctor or reference range', () => {
    withValues([labCriticalValue()]);
    renderDashboard();

    const region = page();
    expect(region).not.toHaveTextContent('Maryam');
    expect(region).not.toHaveTextContent('Al Zahra');
    expect(region).not.toHaveTextContent('3.5–5.0');
    expect(region).not.toHaveTextContent(/Reference|Doctor:/);
  });

  it('shows the Dubai time it was found and how long ago, not "0 min ago"', () => {
    withValues([labCriticalValue({ observedAt: '2026-12-04T05:45:00.000Z', notifiedInMinutes: null })]);
    renderDashboard();

    const region = page();
    expect(region).toHaveTextContent('09:45 · 15m ago');
    expect(region).not.toHaveTextContent('0 min ago');
  });

  it('lists every value still waiting, oldest first, with the count', () => {
    withValues([
      labCriticalValue({ id: 'newer', patientName: 'Test Patient Newer', observedAt: '2026-12-04T05:55:00.000Z' }),
      labCriticalValue({ id: 'older', patientName: 'Test Patient Older', observedAt: '2026-12-04T05:30:00.000Z' }),
      labCriticalValue({ id: 'done', patientName: 'Test Patient Done', status: 'notified', notifiedInMinutes: 5 }),
    ]);
    renderDashboard();

    expect(page()).not.toHaveTextContent('Test Patient Done');
    const region = banner();
    expect(region).toHaveTextContent('2 waiting');
    const rows = within(region).getAllByRole('article');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Test Patient Older', 'Test Patient Newer']);
    expect(region).not.toHaveTextContent('Test Patient Done');
  });

  it('opens the dialog for the value whose button was pressed', () => {
    withValues([
      labCriticalValue({ id: 'first', patientName: 'Test Patient First', observedAt: '2026-12-04T05:30:00.000Z' }),
      labCriticalValue({ id: 'second', patientName: 'Test Patient Second', testName: 'Sodium', observedAt: '2026-12-04T05:50:00.000Z' }),
    ]);
    renderDashboard();

    const second = within(banner()).getByRole('article', { name: 'Test Patient Second' });
    fireEvent.click(within(second).getByRole('button', { name: 'Mark Doctor Notified' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Test Patient Second')).toBeInTheDocument();
    expect(within(dialog).getByText('Sodium')).toBeInTheDocument();
  });

  it('shows no banner when every critical value has been notified', () => {
    withValues([labCriticalValue({ status: 'notified', notifiedInMinutes: 12 })]);
    renderDashboard();

    expect(within(page()).queryByRole('region', { name: /Critical values/ })).not.toBeInTheDocument();
    expect(within(page()).queryByText('CRITICAL VALUE — UNNOTIFIED')).not.toBeInTheDocument();
    expect(within(page()).queryByText(/Doctor notified/)).not.toBeInTheDocument();
  });

  it('is in Arabic with Arabic digits and logical classes only', async () => {
    await i18n.changeLanguage('ar');
    withValues([
      labCriticalValue({ id: 'a', observedAt: '2026-12-04T05:45:00.000Z' }),
      labCriticalValue({ id: 'b', patientName: 'Test Patient Two', observedAt: '2026-12-04T05:50:00.000Z' }),
    ]);
    renderDashboard();

    const region = banner();
    expect(within(region).getByRole('heading', { name: /قيم حرجة — لم يُبلَّغ الطبيب بعد/ })).toBeInTheDocument();
    expect(region).toHaveTextContent('قيمتان بانتظار الإبلاغ');
    expect(region).toHaveTextContent('٠٩:٤٥');
    expect(region).toHaveTextContent('منذ ١٥ دقيقة');
    expect(within(region).getAllByRole('button', { name: 'تسجيل إبلاغ الطبيب' })).toHaveLength(2);
    const classes = [region, ...Array.from(region.querySelectorAll('[class]'))].map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)-/);
  });
});
