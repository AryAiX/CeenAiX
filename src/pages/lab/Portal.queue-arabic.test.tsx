import { render, screen, within } from '@testing-library/react';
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
import { LabQueue } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  // A browser outside Dubai: times must still be Dubai times.
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          patientName: 'Test Patient Arabic',
          patientAge: 40,
          patientGender: 'female',
          priority: 'STAT',
          // 23:30 on 3 Dec UTC = 03:30 on 4 Dec in Dubai.
          orderedAt: '2026-12-03T23:30:00.000Z',
          receivedAt: '2026-12-04T00:15:00.000Z',
          tatMinutes: 150,
          tests: [labSampleTest({ testName: 'Glucose' })],
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(async () => {
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderQueue = () => {
  render(
    <MemoryRouter>
      <LabQueue />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab queue in Arabic (QA-404)', () => {
  it('shows the filters, columns and row in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    expect(within(page).getByText('الأولوية', { selector: 'div' })).toBeInTheDocument();
    expect(within(page).getByRole('radio', { name: 'روتيني' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'إعادة الضبط' })).toBeInTheDocument();
    expect(within(page).getByRole('columnheader', { name: 'المريض' })).toBeInTheDocument();
    expect(within(page).getByRole('columnheader', { name: 'مدة الإنجاز' })).toBeInTheDocument();

    const row = within(page).getByText('Test Patient Arabic').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('٤٠ سنة · أنثى');
    expect(row).toHaveTextContent('فوري (STAT)');
    expect(row).toHaveTextContent('٢٫٥ س');
    expect(within(row).getByRole('checkbox', { name: /^تحديد العينة / })).toBeInTheDocument();
  });

  it('shows Dubai times with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    const row = within(page).getByText('Test Patient Arabic').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('٠٣:٣٠');
    expect(row).toHaveTextContent('الاستلام: ٠٤:١٥');
    expect(row).toHaveTextContent('٤ ديسمبر');
  });

  it('shows Dubai times in English too', () => {
    const page = renderQueue();

    const row = within(page).getByText('Test Patient Arabic').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Dec 4 · 03:30');
    expect(row).toHaveTextContent('Received: 04:15');
    expect(row).toHaveTextContent('40F');
    expect(row).toHaveTextContent('2.5h');
  });

  it('uses logical classes only', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    const classes = Array.from(page.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)(-|\s|$)/);
  });
});
