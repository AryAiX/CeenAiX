import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalCriticalValue, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { LabQueue } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

const sample = (id: string, overrides: Partial<LabPortalSample> = {}) =>
  labSample({
    id,
    orderCode: `LAB-${id}`,
    patientName: `Test Patient ${id}`,
    tests: [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose' })],
    ...overrides,
  });

const notDone = (id: string) => [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', status: 'processing', resultValue: null })];

const samples = [
  sample('ordered', { status: 'ordered', tests: notDone('ordered') }),
  sample('collected', { status: 'collected', tests: notDone('collected') }),
  sample('processing', { status: 'processing', tests: notDone('processing') }),
  sample('resulted', { status: 'resulted' }),
  sample('released', { status: 'resulted', releasedAt: '2026-12-04T05:00:00.000Z' }),
  sample('reviewed', { status: 'reviewed' }),
];

const renderQueue = (rows: LabPortalSample[] = samples, criticalValues: LabPortalCriticalValue[] = []) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: rows, criticalValues }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabQueue />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const statusOf = (page: HTMLElement, id: string) => {
  const row = within(page).getByText(`Test Patient ${id}`).closest('tr') as HTMLElement;
  return row.querySelectorAll('td')[6].textContent ?? '';
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue status (QA-399)', () => {
  it('shows the real stage of each sample', () => {
    const page = renderQueue();

    expect(statusOf(page, 'ordered')).toBe('Ordered');
    expect(statusOf(page, 'collected')).toBe('Collected');
    expect(statusOf(page, 'processing')).toBe('Processing');
    expect(statusOf(page, 'resulted')).toBe('Resulted');
    expect(statusOf(page, 'released')).toBe('Released');
    expect(statusOf(page, 'reviewed')).toBe('Reviewed by doctor');
    for (const id of ['ordered', 'collected', 'processing', 'resulted', 'released', 'reviewed']) {
      expect(statusOf(page, id)).not.toMatch(/Received|Accessioned|Pending Verify|Verified/);
    }
  });

  it('filters by the real stage', () => {
    const page = renderQueue();

    fireEvent.click(within(page).getByRole('checkbox', { name: 'Released' }));
    expect(within(page).queryByText('Test Patient released')).not.toBeInTheDocument();
    expect(within(page).getByText('Test Patient resulted')).toBeInTheDocument();
    expect(within(page).getByText('Test Patient reviewed')).toBeInTheDocument();

    fireEvent.click(within(page).getByRole('checkbox', { name: 'Resulted' }));
    expect(within(page).queryByText('Test Patient resulted')).not.toBeInTheDocument();
    expect(within(page).queryByRole('checkbox', { name: 'NABIDH Submitted' })).not.toBeInTheDocument();
  });

  it('flags a critical result only while the doctor has not been told', () => {
    const critical = (id: string) =>
      sample(id, { tests: [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', flag: 'HH', statusCategory: 'critical' })], criticalValue: 'Glucose: 31 mmol/L' });
    const page = renderQueue(
      [critical('told'), critical('waiting')],
      [
        labCriticalValue({ id: 'cv-told', labOrderItemId: 'told-item', status: 'notified' }),
        labCriticalValue({ id: 'cv-waiting', labOrderItemId: 'waiting-item', status: 'pending' }),
      ]
    );

    expect(statusOf(page, 'told')).toBe('Resulted');
    expect(statusOf(page, 'waiting')).toContain('Critical — doctor not told');
    expect(page).not.toHaveTextContent(/CRITICAL UNNOTIFIED/);
  });

  it('shows the stages in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    expect(statusOf(page, 'released')).toBe('أُرسلت للمريض');
    expect(within(page).getByRole('checkbox', { name: 'صدرت النتيجة' })).toBeInTheDocument();
  });
});
