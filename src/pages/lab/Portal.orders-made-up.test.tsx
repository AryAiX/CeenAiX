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

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-06T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderCard = (overrides: Partial<LabPortalSample>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          orderCode: 'LAB-20261204-0007',
          patientName: 'Test Patient Card',
          status: 'ordered',
          tests: [labSampleTest({ testName: 'Glucose', status: 'ordered', resultValue: null })],
          ...overrides,
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  return within(screen.getByRole('main')).getByText('Test Patient Card').closest('article') as HTMLElement;
};

describe('Lab orders made-up content (QA-410)', () => {
  it('says "Not recorded" instead of making up "Fasting: Not required"', () => {
    const card = renderCard({ fastingInstructions: null });

    expect(card).toHaveTextContent('Fasting: Not recorded');
    expect(card).not.toHaveTextContent('Not required');
  });

  it('shows no made-up source, specialty or verified licence', () => {
    const card = renderCard({ sourceLabel: null, doctorSpecialty: null, doctorDhaLicense: 'DHA-12345' });

    expect(card).not.toHaveTextContent(/CeenAiX ePrescription|Clinician|✅/);
    expect(card).toHaveTextContent('DHA licence: DHA-12345');
  });

  it('shows the recorded pre-auth text without a guessed ✅ or ⚠️', () => {
    const card = renderCard({ preauthStatus: 'Covered by plan' });

    expect(card).toHaveTextContent('Insurance pre-auth: Covered by plan');
    expect(card).not.toHaveTextContent(/✅|⚠️/);
  });

  it('shows the real order code, date and priority', () => {
    const card = renderCard({
      priority: 'Routine',
      orderedAt: '2026-12-04T05:30:00.000Z',
      criticalValue: 'Glucose: 31 mmol/L',
      tests: [labSampleTest({ testName: 'Glucose', status: 'ordered', resultValue: null })],
    });

    expect(card).toHaveTextContent('LAB-20261204-0007');
    expect(card).not.toHaveTextContent('ORD-');
    expect(card).toHaveTextContent('Dec 4 · 09:30');
    expect(card).not.toHaveTextContent(/Today/);
    expect(card).not.toHaveTextContent('STAT');
    expect(within(card).getAllByRole('columnheader').map((cell) => cell.textContent)).not.toContain('Priority');
  });

  it('counts new orders without a source claim', () => {
    renderCard({});

    const page = screen.getByRole('main');
    expect(within(page).getByText('1 new order')).toBeInTheDocument();
    expect(page).not.toHaveTextContent(/new orders received — CeenAiX ePrescription/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const card = renderCard({ fastingInstructions: null });

    expect(card).toHaveTextContent('الصيام: غير مسجّل');
    expect(within(screen.getByRole('main')).getByText('طلب جديد واحد')).toBeInTheDocument();
  });
});
