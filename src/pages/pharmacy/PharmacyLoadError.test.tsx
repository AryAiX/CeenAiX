import { render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';

vi.mock('../../components/OpsShell', () => ({
  OpsShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks')>()),
  usePharmacyPrescriptionQueue: vi.fn(),
  usePharmacyUnreadMessages: vi.fn(() => 0),
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn(() => ({ profile: null, user: null })) }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() }, rpc: vi.fn() } }));

import { usePharmacyPrescriptionQueue } from '../../hooks';
import { PharmacyDashboard } from './Dashboard';
import { PharmacyDispensing } from './Dispensing';
import { PharmacyInventory } from './Inventory';
import { PharmacyProfile } from './Profile';
import { PharmacyReports } from './Reports';
import { PharmacyRevenue } from './Revenue';
import { PharmacySettings } from './Settings';

const pages: Array<[string, ComponentType]> = [
  ['Dashboard', PharmacyDashboard],
  ['Dispensing', PharmacyDispensing],
  ['Inventory', PharmacyInventory],
  ['Revenue', PharmacyRevenue],
  ['Reports', PharmacyReports],
  ['Profile', PharmacyProfile],
  ['Settings', PharmacySettings],
];

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
    data: null,
    loading: false,
    error: 'permission denied for table pharmacy_claims',
    refetch: vi.fn(),
  } as never);
});

afterEach(async () => {
  warn.mockRestore();
  await i18n.changeLanguage('en');
});

describe('Pharmacy pages when the data cannot load (QA-312)', () => {
  it.each(pages)('%s shows a plain message and "Try again", not the raw error', (_name, Page) => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the pharmacy data. Please try again.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/permission denied/)).toBeNull();
  });

  it.each(pages)('%s says it in Arabic', async (_name, Page) => {
    await i18n.changeLanguage('ar');
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر تحميل بيانات الصيدلية');
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument();
  });
});
