import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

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
let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
});

afterEach(async () => {
  process.env.TZ = previousTz;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

// 06:00 UTC = 10:00 in Dubai (01:00 in New York).
const runs = [
  labQcRun({ id: 'w', runAt: '2026-12-07T06:00:00.000Z', status: 'warning', resultLabel: 'Borderline — monitor closely' }),
];

const renderQc = (overrides: Partial<LabPortalData> = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ qcRuns: runs, ...overrides }),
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

describe('Lab QC page in Arabic, Dubai time and on a phone (QA-429)', () => {
  it('shows run times in Dubai time, not the browser time zone', () => {
    const page = renderQc();

    expect(page).toHaveTextContent('Last QC run: Dec 7 10:00 · Laboratory · Borderline — monitor closely');
    expect(within(page).getByRole('row', { name: /QA Analyzer/ })).toHaveTextContent('Dec 7 10:00');
    expect(page).not.toHaveTextContent(/\b0?1:00\b/);
  });

  it('is in Arabic, with columns that follow the reading direction', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQc({
      equipment: [labEquipment({ id: 'm', name: 'QA Coag', equipmentType: 'Coagulation', status: 'maintenance' })],
    });

    expect(page).toHaveTextContent('آخر تشغيل لضبط الجودة');
    expect(within(page).getByRole('columnheader', { name: 'الجهاز' })).toHaveClass('text-start');
    expect(within(page).getByRole('row', { name: /QA Analyzer/ })).toHaveTextContent('المستوى ١');
    expect(within(page).getByRole('row', { name: /QA Analyzer/ })).toHaveTextContent('على الحد — راقب عن كثب');
    expect(within(page).getByRole('link', { name: 'عرض السجل' })).toHaveAttribute('href', '/lab/equipment');
    expect(within(page).getByRole('link', { name: 'عرض سجل الصيانة' })).toBeInTheDocument();
    expect(page).toHaveTextContent('QA Coag (Coagulation) — قيد الصيانة');
    expect(page).not.toHaveTextContent(/Last QC|Instrument|View Log|Under Maintenance|Level 1/);
    expect(page.querySelector('.text-left, .text-right')).toBeNull();
  });

  it('lists runs as cards on a phone, not a wide table', () => {
    restoreScreen = mockScreen(true);
    const page = renderQc();

    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
    const item = within(page).getByRole('listitem');
    expect(item).toHaveTextContent('QA Analyzer');
    expect(item).toHaveTextContent('Lot LOT-1 · Level 1');
    expect(within(item).getByRole('link', { name: 'View log' })).toBeInTheDocument();
  });
});
