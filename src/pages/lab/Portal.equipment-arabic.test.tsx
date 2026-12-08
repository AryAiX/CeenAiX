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
import { LabEquipment } from './Portal';
import { labEquipment, labPortalData } from './test-fixtures';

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

const renderEquipment = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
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

const analyzer = labEquipment({
  id: 'eq-1',
  name: 'QA Analyzer',
  status: 'maintenance',
  reagents: [{ name: 'Reagent A', percent: 40 }],
  // 22:00 UTC on 8 Dec = 9 Dec in Dubai (still 8 Dec in New York).
  maintenanceDueAt: '2026-12-08T22:00:00.000Z',
});

describe('Equipment page in Arabic, Dubai time and on a phone (QA-444)', () => {
  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment({ equipment: [analyzer] });

    expect(within(page).getByRole('button', { name: '⚙️ تسجيل صيانة' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: '✅ إعادة إلى الخدمة' })).toBeInTheDocument();
    expect(page).toHaveTextContent('٤٠٪');
    expect(page).toHaveTextContent('صيانة');
    expect(page).not.toHaveTextContent(/Log Maintenance|Mark Online|Reagent levels|Maintenance due|Last QC|40%/);
    expect(page.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"], .border-r, .border-l')).toBeNull();
  });

  it('shows the maintenance due date in Dubai time', () => {
    const page = renderEquipment({ equipment: [analyzer] });

    expect(page).toHaveTextContent('Maintenance due: Dec 9');
  });

  it('says so when there is no equipment', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment({ equipment: [] });

    expect(page).toHaveTextContent('لا توجد أجهزة مسجلة لهذا القسم بعد.');
  });

  it('works on a phone: one column, buttons reachable', () => {
    restoreScreen = mockScreen(true);
    const page = renderEquipment({ equipment: [analyzer] });

    expect(within(page).getByRole('button', { name: /Log Maintenance/ })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: /Mark Online/ })).toBeInTheDocument();
    const grid = within(page).getByRole('heading', { name: 'QA Analyzer' }).closest('.grid') as HTMLElement;
    expect(grid.className).not.toMatch(/(^| )grid-cols-[2-9]/);
  });
});
