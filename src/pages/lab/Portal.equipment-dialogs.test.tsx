import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
import { LabEquipment } from './Portal';
import { labEquipment, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const renderEquipment = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ equipment: [labEquipment({ id: 'eq-1', name: 'QA Analyzer', status: 'online', reagents: [] })] }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabEquipment />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const openMaintenance = (page: HTMLElement) => {
  const opener = within(page).getByRole('button', { name: /Log Maintenance/ });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole('dialog', { name: 'Log maintenance — QA Analyzer' }) };
};

describe('Equipment dialogs (QA-440)', () => {
  it('is a real dialog: focus goes in, Escape closes it and focus comes back', () => {
    const page = renderEquipment();
    const { opener, dialog } = openMaintenance(page);

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByLabelText('Reason')).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('saves the type, reason, who and the expected return in Dubai time', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'log-1' }, error: null } as never);
    const { dialog } = openMaintenance(renderEquipment());

    expect(within(dialog).getByLabelText('Reason')).toHaveAttribute('maxLength', '500');
    expect(within(dialog).getByLabelText('Done by (optional)')).toHaveAttribute('maxLength', '100');
    fireEvent.click(within(dialog).getByLabelText('Unscheduled (breakdown)'));
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: ' Pump failure ' } });
    fireEvent.change(within(dialog).getByLabelText('Done by (optional)'), { target: { value: 'Engineer A' } });
    fireEvent.change(within(dialog).getByLabelText('Expected back (optional)'), { target: { value: '2026-12-08' } });
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '14:00' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Log maintenance' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith('lab_log_maintenance', {
      p_equipment_id: 'eq-1',
      p_maintenance_type: 'unscheduled',
      p_reason: 'Pump failure',
      p_performed_by: 'Engineer A',
      // 14:00 in Dubai = 10:00 UTC.
      p_expected_return_at: '2026-12-08T10:00:00.000Z',
      p_notes: null,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('needs a reason and refuses an expected return in the past', () => {
    const { dialog } = openMaintenance(renderEquipment());

    expect(within(dialog).getByRole('button', { name: 'Log maintenance' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Service' } });
    fireEvent.change(within(dialog).getByLabelText('Expected back (optional)'), { target: { value: '2026-12-07' } });
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '08:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log maintenance' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('The expected return must be in the future.');
    // QA-627: the page loads uptime on open; nothing was saved.
    expect(supabase.rpc).not.toHaveBeenCalledWith('lab_log_maintenance', expect.anything());
  });

  it('shows a plain message when the database refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'Equipment not found or not assigned to your lab.' } } as never);
    const { dialog } = openMaintenance(renderEquipment());

    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Service' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Log maintenance' }));
    });

    expect(within(dialog).getByRole('alert')).toHaveTextContent('This item was not found. Refresh the page.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment();
    fireEvent.click(within(page).getByRole('button', { name: '⚙️ تسجيل صيانة' }));  // QA-444: the button is in Arabic too.
    const dialog = screen.getByRole('dialog', { name: 'تسجيل صيانة — QA Analyzer' });

    expect(within(dialog).getByLabelText('السبب')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'تسجيل الصيانة' })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/Reason|Cancel|Notes/);
  });
});
