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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabEquipment } from './Portal';
import { labEquipment, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

// QA-440: the dialog is a real dialog, outside the page's main area.
const confirmMarkOnline = () =>
  within(screen.getByRole('dialog')).getByRole('button', { name: /Mark Online|إعادة إلى الخدمة/ });

const renderEquipment = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ equipment: [labEquipment({ id: 'eq-1', name: 'QA Analyzer', status: 'maintenance', reagents: [] })] }),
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

describe('Bringing an instrument back online (QA-439)', () => {
  it('shows the "passing QC first" refusal in the dialog as a plain message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Run a passing QC on this instrument before bringing it back online.' },
    } as never);
    const page = renderEquipment();

    fireEvent.click(within(page).getByRole('button', { name: /Mark Online/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('The instrument goes back online only after a QC run on it has passed since it went out of use.');
    await act(async () => {
      fireEvent.click(confirmMarkOnline());
    });

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Run a passing QC on this instrument before bringing it back online.');
    expect(screen.getByRole('dialog', { name: 'Mark Online — QA Analyzer' })).toBeInTheDocument();
  });

  it('treats an empty answer from the database as not saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    const page = renderEquipment();

    fireEvent.click(within(page).getByRole('button', { name: /Mark Online/ }));
    await act(async () => {
      fireEvent.click(confirmMarkOnline());
    });

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Mark Online — QA Analyzer' })).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'Run a passing QC on this instrument before bringing it back online.' },
    } as never);
    await i18n.changeLanguage('ar');
    const page = renderEquipment();

    fireEvent.click(within(page).getByRole('button', { name: '✅ إعادة إلى الخدمة' }));  // QA-444: the button is in Arabic too.
    await act(async () => {
      fireEvent.click(confirmMarkOnline());
    });

    expect(screen.getByRole('alert')).toHaveTextContent('أجرِ ضبط جودة ناجحًا على هذا الجهاز قبل إعادته إلى الخدمة.');
  });
});
