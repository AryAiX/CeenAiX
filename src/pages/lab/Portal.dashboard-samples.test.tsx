import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn(), useLabUnreadNotifications: vi.fn(() => 0) };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabDashboard } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderDashboard = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(overrides), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const rows = (page: HTMLElement) =>
  within(page)
    .getAllByRole('article')
    .filter((row) => row.textContent?.includes('LAB-'));

const lowPotassium = labSample({
  id: 'low',
  orderCode: 'LAB-20261207-0002',
  patientName: 'Low Patient',
  priority: 'Routine',
  status: 'resulted',
  criticalValue: 'Potassium: 2.1 mEq/L',
  tests: [labSampleTest({ itemId: 'low-item', flag: 'LL', status: 'resulted' })],
});

describe('Lab dashboard sample list (QA-391)', () => {
  it('shows the full order code and puts STAT first, then Urgent, then Routine', () => {
    const page = renderDashboard({
      samples: [
        labSample({ id: 'r', orderCode: 'LAB-20261207-0001', patientName: 'Routine Patient', priority: 'Routine' }),
        labSample({ id: 'u', orderCode: 'LAB-20261207-0003', patientName: 'Urgent Patient', priority: 'Urgent' }),
        labSample({ id: 's', orderCode: 'LAB-20261207-0004', patientName: 'Stat Patient', priority: 'STAT' }),
      ],
    });

    const list = rows(page);
    expect(list.map((row) => within(row).getByText(/Patient$/).textContent?.trim().split(' ·')[0])).toEqual([
      'Stat Patient',
      'Urgent Patient',
      'Routine Patient',
    ]);
    expect(list[0]).toHaveTextContent('LAB-20261207-0004');
  });

  it('shows the real direction of a critical value (↓↓ for a low one)', () => {
    const page = renderDashboard({ samples: [lowPotassium] });

    const critical = within(page).getByTestId('dashboard-critical-value');
    expect(critical).toHaveTextContent('Potassium: 2.1 mEq/L ↓↓ Critically low');
    expect(critical).not.toHaveTextContent('↑↑');
  });

  it('says "doctor not told" only while the critical value is still pending', () => {
    const pending = renderDashboard({
      samples: [lowPotassium],
      criticalValues: [labCriticalValue({ labOrderItemId: 'low-item', status: 'pending' })],
    });
    expect(rows(pending)[0]).toHaveTextContent('Critical — doctor not told');
  });

  it('drops the warning once the doctor was told and shows the real stage', () => {
    const page = renderDashboard({
      samples: [lowPotassium],
      criticalValues: [labCriticalValue({ labOrderItemId: 'low-item', status: 'notified' })],
    });

    expect(rows(page)[0]).not.toHaveTextContent('doctor not told');
    expect(rows(page)[0]).not.toHaveTextContent('CRITICAL UNNOTIFIED');
    expect(rows(page)[0]).toHaveTextContent('Resulted');
  });

  it('shows a released sample as Released and an ordered one as Ordered', () => {
    const page = renderDashboard({
      samples: [
        labSample({ id: 'o', orderCode: 'LAB-1', patientName: 'Ordered Patient', status: 'ordered' }),
        labSample({ id: 'rel', orderCode: 'LAB-2', patientName: 'Released Patient', status: 'resulted', releasedAt: '2026-12-07T05:00:00.000Z' }),
      ],
    });

    expect(rows(page)[0]).toHaveTextContent('Ordered');
    expect(rows(page)[0]).not.toHaveTextContent('Received');
    expect(rows(page)[1]).toHaveTextContent('Released');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard({ samples: [lowPotassium] });

    expect(within(page).getByTestId('dashboard-critical-value')).toHaveTextContent('منخفض بشكل حرج');
  });
});
