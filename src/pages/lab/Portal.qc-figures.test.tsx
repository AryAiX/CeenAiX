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

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabQualityControl } from './Portal';
import { labEquipment, labPortalData, labQcRun } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 7 Dec in Dubai.
  vi.setSystemTime(new Date('2026-12-07T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderQc = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabQualityControl />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const card = (page: HTMLElement, title: string) => within(page).getByText(title).parentElement as HTMLElement;

describe('Lab QC figures (QA-427)', () => {
  it('counts today in Dubai time, not the newest runs', () => {
    const page = renderQc({
      qcRuns: [
        // 01:00 on 7 Dec in Dubai (6 Dec in New York): today.
        labQcRun({ id: 'a', runAt: '2026-12-06T21:00:00.000Z', status: 'passed' }),
        labQcRun({ id: 'b', runAt: '2026-12-07T06:00:00.000Z', status: 'warning' }),
        labQcRun({ id: 'c', runAt: '2026-12-07T07:00:00.000Z', status: 'failed' }),
        // 23:00 on 6 Dec in Dubai: yesterday.
        labQcRun({ id: 'd', runAt: '2026-12-06T19:00:00.000Z', status: 'passed' }),
        labQcRun({ id: 'e', runAt: '2026-12-05T08:00:00.000Z', status: 'failed', reviewedAt: '2026-12-05T09:00:00.000Z' }),
      ],
    });

    expect(card(page, 'Passed today')).toHaveTextContent('1/3');
    expect(card(page, 'Warnings today')).toHaveTextContent('1');
    expect(card(page, 'Failed today')).toHaveTextContent('1');
    expect(card(page, 'Failed today')).toHaveTextContent('1 failed run to review');
    expect(page).not.toHaveTextContent(/QC Results — Today|MAINTENANCE ⚠️/);
  });

  it('counts instruments in maintenance from the equipment, not warning runs', () => {
    const page = renderQc({
      qcRuns: [labQcRun({ id: 'w', runAt: '2026-12-07T06:00:00.000Z', status: 'warning' })],
      equipment: [
        labEquipment({ id: 'm1', name: 'QA One', status: 'maintenance' }),
        labEquipment({ id: 'm2', name: 'QA Two', status: 'maintenance' }),
        labEquipment({ id: 'ok', name: 'QA Three', status: 'online' }),
      ],
    });

    expect(card(page, 'Warnings today')).toHaveTextContent('2 instruments in maintenance');
  });

  it('lists every run, 50 at a time', () => {
    const page = renderQc({
      qcRuns: Array.from({ length: 60 }, (_, index) => labQcRun({ id: `r-${index}`, lotNumber: `LOT-${index}` })),
    });

    expect(within(page).getByText('Showing 50 of 60')).toBeInTheDocument();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (10 left)' }));
    expect(within(page).getByText('LOT-59')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQc({ qcRuns: [labQcRun({ id: 'a', runAt: '2026-12-07T06:00:00.000Z' })] });

    expect(card(page, 'ناجحة اليوم')).toHaveTextContent('١/١');
  });
});
