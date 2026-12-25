import { render, screen, within } from '@testing-library/react';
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
  await i18n.changeLanguage('en');
});

const renderEquipment = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      equipment: [
        // The stored uptime_percent / today_count are old fixed numbers and must not be shown.
        labEquipment({ id: 'eq-1', name: 'QA Analyzer', status: 'online', reagents: [], uptimePercent: 99 } as never),
        labEquipment({ id: 'eq-2', name: 'QA Centrifuge', status: 'maintenance', reagents: [] }),
        labEquipment({ id: 'eq-3', name: 'QA New Unit', status: 'online', reagents: [] }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabEquipment />
    </MemoryRouter>,
  );
};

describe('Equipment uptime from logged status changes (QA-627, B-L05)', () => {
  it('shows each instrument uptime from the status log, with how long it covers', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: [
        { equipment_id: 'eq-1', uptime_percent: '97.5', tracked_since: '2026-11-25T08:00:00Z', tracked_hours: '720.0' },
        { equipment_id: 'eq-2', uptime_percent: '62.0', tracked_since: '2026-12-23T08:00:00Z', tracked_hours: '48.0' },
      ],
      error: null,
    } as never);
    renderEquipment();

    const lines = await screen.findAllByTestId('equipment-uptime');
    await within(lines[0]).findByText('97.5%');
    expect(supabase.rpc).toHaveBeenCalledWith('lab_equipment_uptime', { p_lab_id: 'lab-1', p_days: 30 });
    expect(lines[0]).toHaveTextContent('Last 30 days');
    expect(lines[1]).toHaveTextContent('62.0%');
    expect(lines[1]).toHaveTextContent('Since logging started on');
    expect(lines[2]).toHaveTextContent('—');
    expect(lines[2]).toHaveTextContent('No status changes logged yet');
    expect(screen.queryByText('99%')).not.toBeInTheDocument();
  });

  it('says so when uptime cannot be loaded, without making a number up', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'nope', code: '42501' } } as never);
    renderEquipment();
    const lines = await screen.findAllByTestId('equipment-uptime');
    await within(lines[0]).findByText("Couldn't load uptime");
    lines.forEach((line) => expect(line).toHaveTextContent('—'));
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: [{ equipment_id: 'eq-1', uptime_percent: 97.5, tracked_since: '2026-11-25T08:00:00Z', tracked_hours: 720 }],
      error: null,
    } as never);
    renderEquipment();
    const lines = await screen.findAllByTestId('equipment-uptime');
    await within(lines[0]).findByText('٩٧٫٥٪');
    expect(lines[0]).toHaveTextContent('وقت التشغيل');
    expect(lines[0]).toHaveTextContent('آخر ٣٠ يومًا');
  });
});
