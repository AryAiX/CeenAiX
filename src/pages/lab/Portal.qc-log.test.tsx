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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabQualityControl } from './Portal';
import { labEquipment, labPortalData } from './test-fixtures';

const analyzer = labEquipment();

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab QC log (QA-424)', () => {
  it('shows a plain message when the database refuses, not the raw error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: "Choose one of your lab's instruments." } } as never);
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({ equipment: [analyzer] }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    await i18n.changeLanguage('ar');
    render(
      <MemoryRouter>
        <LabQualityControl />
      </MemoryRouter>
    );
    const page = screen.getByRole('main');

    // QA-428: the button and the dialog are in Arabic; the dialog sits outside main.
    fireEvent.click(within(page).getByRole('button', { name: 'تسجيل تشغيل ضبط جودة جديد' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('رقم الدفعة'), { target: { value: 'LOT-1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تسجيل التشغيل' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('اختر أحد أجهزة مختبرك.');
    expect(supabase.rpc).toHaveBeenCalledWith('lab_log_qc_run', expect.not.objectContaining({ p_run_at: expect.anything() }));
  });
});
