import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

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
import { LabDashboard } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

const refetch = vi.fn();

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );

const openDialog = (buttonName = 'Mark Doctor Notified') => {
  fireEvent.click(screen.getByRole('button', { name: buttonName }));
  return screen.getByRole('dialog');
};

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ criticalValues: [labCriticalValue()], metrics: { ...labPortalData().metrics, criticalUnnotified: 1 } }),
    loading: false,
    error: null,
    refetch,
  });
  // The old code wrote here directly; the table is read-only, so 0 rows changed.
  vi.mocked(supabase.from).mockReturnValue(createSupabaseQueryBuilder({ data: null, error: null }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab dashboard: Mark Doctor Notified (QA-383)', () => {
  it('asks who was told before saving anything', () => {
    renderDashboard();
    const dialog = openDialog();

    expect(within(dialog).getByText('Test Patient One')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Who was told?')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark as notified' })).toBeDisabled();
    expect(supabase.rpc).not.toHaveBeenCalled();
    // QA-466: the bell reads the unread notification count; nothing else is touched.
    expect(vi.mocked(supabase.from).mock.calls.filter(([table]) => table !== 'notifications')).toEqual([]);
  });

  it('saves through the database function with who was told, then reloads', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'critical-1', status: 'notified' }, error: null } as never);
    renderDashboard();
    const dialog = openDialog();

    fireEvent.change(within(dialog).getByLabelText('Who was told?'), { target: { value: 'Dr Test by phone' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as notified' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('lab_mark_critical_value_notified', {
      p_critical_value_id: 'critical-1',
      p_notified_to: 'Dr Test by phone',
    });
    expect(supabase.from).not.toHaveBeenCalledWith('lab_portal_critical_values');
    expect(refetch).toHaveBeenCalled();
  });

  it('says it was not saved when the database returns no row', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    renderDashboard();
    const dialog = openDialog();

    fireEvent.change(within(dialog).getByLabelText('Who was told?'), { target: { value: 'Dr Test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as notified' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not save the change. Try again.');
    expect(refetch).not.toHaveBeenCalled();
  });

  it('shows a plain message for a known database reason, not the raw error', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'This critical value has already been marked as notified.' },
    } as never);
    renderDashboard();
    const dialog = openDialog();

    fireEvent.change(within(dialog).getByLabelText('Who was told?'), { target: { value: 'Dr Test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as notified' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('already marked as notified. Refresh the page');
    expect(alert).not.toHaveTextContent('has already been marked');
  });

  it('closes without saving on Cancel', () => {
    renderDashboard();
    const dialog = openDialog();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('shows the dialog in Arabic, with logical classes only', async () => {
    await i18n.changeLanguage('ar');
    renderDashboard();
    // QA-384: the banner button is translated too.
    const dialog = openDialog('تسجيل إبلاغ الطبيب');

    expect(within(dialog).getByRole('heading', { name: 'تسجيل إبلاغ الطبيب' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('من الذي تم إبلاغه؟')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'تأكيد الإبلاغ' })).toBeInTheDocument();
    const classes = Array.from(dialog.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)-/);
  });
});

describe('Lab dashboard: the doctor is alerted in the app (QA-618)', () => {
  const show = (overrides: Parameters<typeof labCriticalValue>[0]) =>
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({ criticalValues: [labCriticalValue(overrides)], metrics: { ...labPortalData().metrics, criticalUnnotified: 1 } }),
      loading: false,
      error: null,
      refetch,
    });

  it('says when the doctor was alerted and that it is not acknowledged yet', () => {
    show({ doctorAlertedAt: '2026-12-04T05:46:00.000Z' });
    renderDashboard();
    expect(screen.getByTestId('lab-critical-doctor-alert')).toHaveTextContent('Sent to the doctor in the app at 09:46. Not acknowledged yet.');
  });

  it('says when it was escalated to the supervisor and the clinic', () => {
    show({ doctorAlertedAt: '2026-12-04T05:46:00.000Z', escalatedAt: '2026-12-04T06:46:00.000Z' });
    renderDashboard();
    expect(screen.getByTestId('lab-critical-doctor-alert')).toHaveTextContent(
      'Not acknowledged by the doctor: escalated to the supervisor and the clinic at 10:46.'
    );
  });

  it('says nothing for an older value that was never sent to the doctor', () => {
    show({});
    renderDashboard();
    expect(screen.queryByTestId('lab-critical-doctor-alert')).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    show({ doctorAlertedAt: '2026-12-04T05:46:00.000Z' });
    renderDashboard();
    const line = screen.getByTestId('lab-critical-doctor-alert').textContent ?? '';
    expect(line).toMatch(/^أُرسلت إلى الطبيب في التطبيق الساعة/);
    expect(line).not.toMatch(/[A-Za-z0-9]/);
  });
});
