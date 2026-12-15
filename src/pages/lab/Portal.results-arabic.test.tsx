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
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          patientName: 'Test Patient Arabic',
          patientAge: 40,
          patientGender: 'female',
          status: 'processing',
          // 23:15 on 6 Dec UTC = 03:15 on 7 Dec in Dubai.
          collectedAt: '2026-12-06T23:15:00.000Z',
          receivedAt: '2026-12-07T00:05:00.000Z',
          tests: [labSampleTest({ testName: 'Glucose', loincCode: '2345-7', referenceText: '3.9–5.5', status: 'processing', resultValue: null })],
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

const renderResults = () => {
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab results in Arabic (QA-422)', () => {
  it('shows the page in Arabic with Dubai times', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();

    expect(page).toHaveTextContent('معلومات العينة');
    expect(page).toHaveTextContent('وقت الجمع٠٣:١٥');
    expect(page).toHaveTextContent('وقت الاستلام٠٤:٠٥');
    expect(page).toHaveTextContent('٤٠ سنة · أنثى');
    expect(page).toHaveTextContent('المرجع: 3.9–5.5');
    expect(within(page).getByRole('heading', { name: 'إدخال النتائج' })).toBeInTheDocument();
    expect(page).toHaveTextContent('٠ من ١ مُعلَّمة');
  });

  it('shows Dubai times in English too', () => {
    const page = renderResults();

    expect(page).toHaveTextContent('Collected03:15');
    expect(page).toHaveTextContent('Received04:05');
  });

  it('uses logical classes only', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();

    const classes = Array.from(page.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)(-|\s|$)/);
  });
});
