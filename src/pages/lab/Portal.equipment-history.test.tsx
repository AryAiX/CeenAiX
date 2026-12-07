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

import { useLabOpsPortal, type LabPortalData, type LabPortalMaintenanceLog } from '../../hooks';
import i18n from '../../i18n';
import { LabEquipment } from './Portal';
import { labEquipment, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
});

afterEach(async () => {
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const log = (overrides: Partial<LabPortalMaintenanceLog>): LabPortalMaintenanceLog => ({
  id: 'log-1',
  equipmentId: 'eq-1',
  maintenanceType: 'scheduled',
  reason: 'Service visit',
  performedBy: null,
  startedAt: '2026-12-05T06:00:00.000Z',
  expectedReturnAt: null,
  completedAt: null,
  notes: null,
  loggedByName: null,
  completedByName: null,
  ...overrides,
});

const renderEquipment = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      equipment: [
        labEquipment({ id: 'eq-1', name: 'QA Analyzer', reagents: [] }),
        labEquipment({ id: 'eq-2', name: 'QA Other', reagents: [] }),
      ],
      ...overrides,
    }),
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

describe('Maintenance history (QA-441)', () => {
  it("shows each instrument's records: type, reason, who and when, in Dubai time", () => {
    const page = renderEquipment({
      maintenanceLogs: [
        log({
          id: 'open',
          maintenanceType: 'unscheduled',
          reason: 'Pump failure',
          startedAt: '2026-12-07T06:00:00.000Z',
          expectedReturnAt: '2026-12-08T10:00:00.000Z',
          loggedByName: 'Test Colleague',
        }),
        log({ id: 'done', completedAt: '2026-12-05T10:00:00.000Z', completedByName: 'Test Lab User', performedBy: 'Engineer A' }),
        log({ id: 'other', equipmentId: 'eq-2', reason: 'Other instrument' }),
      ],
    });

    const history = within(page).getByText('Maintenance history (2)').closest('details') as HTMLElement;
    fireEvent.click(within(history).getByText('Maintenance history (2)'));
    expect(history).toHaveTextContent('Unscheduled (breakdown) · Pump failure');
    expect(history).toHaveTextContent('Started Dec 7 10:00 · logged by Test Colleague');
    expect(history).toHaveTextContent('Still in maintenance · expected back Dec 8 14:00');
    expect(history).toHaveTextContent('Done by Engineer A');
    expect(history).toHaveTextContent('Back online Dec 5 14:00 · by Test Lab User');
    expect(history).not.toHaveTextContent('Other instrument');
  });

  it('says when an instrument has no records', () => {
    const page = renderEquipment({ maintenanceLogs: [] });

    expect(within(page).getAllByText('Maintenance history (0)')).toHaveLength(2);
    expect(page).toHaveTextContent('No maintenance recorded.');
  });

  it('says so when the history could not be loaded', () => {
    const page = renderEquipment({ maintenanceLogs: [], maintenanceLogsLoaded: false });

    expect(within(page).getByRole('status')).toHaveTextContent('The maintenance history could not be loaded.');
    expect(within(page).queryByText(/Maintenance history \(/)).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment({ maintenanceLogs: [log({ loggedByName: 'Test Colleague' })] });

    expect(page).toHaveTextContent('سجل الصيانة (١)');
    expect(page).toHaveTextContent('سجّلها Test Colleague');
  });
});
