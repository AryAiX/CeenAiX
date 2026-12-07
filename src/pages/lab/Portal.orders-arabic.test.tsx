import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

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
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          orderCode: 'LAB-20261206-0001',
          patientName: 'Test Patient Arabic',
          patientAge: 40,
          patientGender: 'female',
          status: 'ordered',
          // 22:30 on 5 Dec UTC = 02:30 on 6 Dec in Dubai.
          orderedAt: '2026-12-05T22:30:00.000Z',
          clinicalNotes: 'Test note',
          specimenSummary: 'Serum',
          tests: [labSampleTest({ testName: 'Glucose', loincCode: '2345-7', status: 'ordered', resultValue: null })],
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

const renderOrders = () => {
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab orders in Arabic (QA-414)', () => {
  it('shows the card in Arabic with Dubai time', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    const card = within(page).getByText('Test Patient Arabic').closest('article') as HTMLElement;
    expect(card).toHaveTextContent('المريض');
    expect(card).toHaveTextContent('٤٠ سنة · أنثى');
    expect(card).toHaveTextContent('ملاحظات سريرية:');
    expect(card).toHaveTextContent('العينة: Serum');
    expect(within(card).getByRole('columnheader', { name: 'رمز LOINC' })).toBeInTheDocument();
    expect(card).toHaveTextContent('٦ ديسمبر · ٠٢:٣٠');
  });

  it('shows the empty tab message in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    fireEvent.click(within(page).getByRole('button', { name: /مرفوضة/ }));
    expect(within(page).getByText('لا طلبات في هذا التبويب.')).toBeInTheDocument();
  });

  it('uses logical classes only', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    const classes = Array.from(page.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)(-|\s|$)/);
  });

  it('keeps the card readable on a phone (no wide table outside its own scroll box)', () => {
    const restore = mockScreen(true);
    try {
      const page = renderOrders();
      const table = within(page).getByRole('table');
      expect(table.parentElement?.className).toContain('overflow-x-auto');
      expect(page.querySelector('[class*="min-w-[1100px]"]')).toBeNull();
    } finally {
      restore();
    }
  });
});
