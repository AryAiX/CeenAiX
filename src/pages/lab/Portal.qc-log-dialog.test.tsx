import { act, fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabQualityControl } from './Portal';
import { labEquipment, labPortalData, labQcRun } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const renderQc = (overrides: Partial<LabPortalData> = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ equipment: [labEquipment()], ...overrides }),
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

const openDialog = (page: HTMLElement, name = 'Log New QC Run') => {
  const opener = within(page).getByRole('button', { name });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole('dialog', { name: /log new qc run|تسجيل تشغيل ضبط جودة جديد/i }) };
};

describe('Lab QC log dialog (QA-428)', () => {
  it('is a real dialog: focus goes in, Escape closes it and focus comes back', () => {
    const page = renderQc();
    const { opener, dialog } = openDialog(page);

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByLabelText('Instrument')).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('limits the lot and unit to what the database keeps', () => {
    const { dialog } = openDialog(renderQc());

    expect(within(dialog).getByLabelText('QC lot')).toHaveAttribute('maxLength', '60');
    expect(within(dialog).getByLabelText('Unit')).toHaveAttribute('maxLength', '20');
  });

  it('saves the measured value, target, SD and unit', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'qc-new' }, error: null } as never);
    const { dialog } = openDialog(renderQc());

    fireEvent.change(within(dialog).getByLabelText('QC lot'), { target: { value: ' LOT-9 ' } });
    fireEvent.change(within(dialog).getByLabelText('Measured value'), { target: { value: '4.2' } });
    fireEvent.change(within(dialog).getByLabelText('Target'), { target: { value: '4.0' } });
    fireEvent.change(within(dialog).getByLabelText('SD'), { target: { value: '0.2' } });
    fireEvent.change(within(dialog).getByLabelText('Unit'), { target: { value: 'mmol/L' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Log QC run' }));
    });

    expect(supabase.rpc).toHaveBeenCalledWith(
      'lab_log_qc_run',
      expect.objectContaining({
        p_lot_number: 'LOT-9',
        p_result_value: 4.2,
        p_target_value: 4,
        p_sd_value: 0.2,
        p_unit: 'mmol/L',
      }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('refuses words in the number fields and an SD of 0', () => {
    const { dialog } = openDialog(renderQc());
    fireEvent.change(within(dialog).getByLabelText('QC lot'), { target: { value: 'LOT-9' } });

    fireEvent.change(within(dialog).getByLabelText('Measured value'), { target: { value: 'high' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log QC run' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter numbers only for the value, target and SD.');

    fireEvent.change(within(dialog).getByLabelText('Measured value'), { target: { value: '4.2' } });
    fireEvent.change(within(dialog).getByLabelText('SD'), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log QC run' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('The SD must be more than 0.');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('is in Arabic and takes Arabic digits', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'qc-new' }, error: null } as never);
    await i18n.changeLanguage('ar');
    const { dialog } = openDialog(renderQc(), 'تسجيل تشغيل ضبط جودة جديد');

    expect(within(dialog).getByRole('option', { name: 'المستوى ١' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: 'فاشل' })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/Instrument|Level|Status|Cancel/);

    fireEvent.change(within(dialog).getByLabelText('دفعة ضبط الجودة'), { target: { value: 'LOT-9' } });
    fireEvent.change(within(dialog).getByLabelText('القيمة المقاسة'), { target: { value: '٤٫٢' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تسجيل التشغيل' }));
    await act(async () => undefined);

    expect(supabase.rpc).toHaveBeenCalledWith('lab_log_qc_run', expect.objectContaining({ p_result_value: 4.2 }));
  });

  it('shows the saved value, target and SD in the runs list', () => {
    const page = renderQc({
      qcRuns: [labQcRun({ resultValue: 4.2, targetValue: 4, sdValue: 0.2, unit: 'mmol/L' })],
    });

    expect(within(page).getByText('4.2 mmol/L · target 4 ± 0.2')).toBeInTheDocument();
  });
});
