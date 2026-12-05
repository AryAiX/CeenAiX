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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabQueue } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

const refetch = vi.fn();

// "Glucose" so the old department filter (QA-398) shows the rows.
const glucose = (itemId: string, extra: Parameters<typeof labSampleTest>[0] = {}) =>
  [labSampleTest({ itemId, testName: 'Glucose', ...extra })];

const ready = labSample({ id: 'ready', orderCode: 'LAB-READY', patientName: 'Test Patient Ready', tests: glucose('item-ready') });
const critical = labSample({
  id: 'critical',
  orderCode: 'LAB-CRIT',
  patientName: 'Test Patient Critical',
  tests: glucose('item-crit', { flag: 'HH', statusCategory: 'critical', resultValue: '31.0' }),
});
const released = labSample({ id: 'released', orderCode: 'LAB-OUT', releasedAt: '2026-12-04T05:00:00.000Z', tests: glucose('item-out') });
const reviewed = labSample({ id: 'reviewed', orderCode: 'LAB-REV', status: 'reviewed', tests: glucose('item-rev') });
const processing = labSample({
  id: 'processing',
  orderCode: 'LAB-PROC',
  status: 'processing',
  tests: glucose('item-proc', { status: 'processing', resultValue: null }),
});

const renderQueue = () =>
  render(
    <MemoryRouter>
      <LabQueue />
    </MemoryRouter>
  );

const checkbox = (code: string) => screen.getByRole('checkbox', { name: `Select sample ${code}` });

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [ready, critical, released, reviewed, processing],
      criticalValues: [labCriticalValue({ labOrderItemId: 'item-crit', status: 'pending' })],
    }),
    loading: false,
    error: null,
    refetch,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const releaseReady = () => {
  fireEvent.click(checkbox('LAB-READY'));
  fireEvent.click(screen.getByRole('button', { name: 'Release selected (1)' }));
  return screen.getByRole('dialog');
};

describe('Lab queue bulk release (QA-396)', () => {
  it('only lets you tick samples the database will release, and says why the others are blocked', () => {
    renderQueue();

    expect(checkbox('LAB-READY')).toBeEnabled();
    expect(checkbox('LAB-CRIT')).toBeDisabled();
    expect(checkbox('LAB-CRIT')).toHaveAccessibleDescription('Tell the doctor about the critical value first');
    expect(checkbox('LAB-OUT')).toBeDisabled();
    expect(checkbox('LAB-REV')).toBeDisabled();
    expect(checkbox('LAB-PROC')).toBeDisabled();
  });

  it('asks for confirmation, listing the samples, before releasing anything', () => {
    renderQueue();
    const dialog = releaseReady();

    expect(within(dialog).getByText('Test Patient Ready')).toBeInTheDocument();
    expect(within(dialog).getByText(/each patient will be notified/)).toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('releases after confirmation and reports the result', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'ready', results_released_at: '2026-12-04T06:00:00.000Z' },
      error: null,
    } as never);
    renderQueue();
    const dialog = releaseReady();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));

    expect(await within(dialog).findByText('Released 1 of 1.')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('lab_release_order', { target_order_id: 'ready' });
    expect(refetch).toHaveBeenCalled();
  });

  it('does not count a release the database did not save', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    renderQueue();
    const dialog = releaseReady();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));

    expect(await within(dialog).findByText('Released 0 of 1.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Could not save the change\. Try again\./)).toBeInTheDocument();
  });

  it('shows a plain reason when the database refuses', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Tell the doctor about the critical value on this order before releasing it.' },
    } as never);
    renderQueue();
    const dialog = releaseReady();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));

    expect(await within(dialog).findByText(/Tell the doctor about the critical value on this order first\./)).toBeInTheDocument();
  });

  it('releases nothing on Cancel', () => {
    renderQueue();
    const dialog = releaseReady();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('shows the dialog in Arabic with logical classes only', async () => {
    await i18n.changeLanguage('ar');
    renderQueue();
    // QA-404: the checkbox name is translated too.
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد العينة LAB-READY' }));
    fireEvent.click(screen.getByRole('button', { name: 'إصدار المحدد (١)' }));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByRole('heading', { name: 'إصدار النتائج للمرضى' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'إصدار' })).toBeInTheDocument();
    const classes = Array.from(dialog.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)-/);
  });
});
