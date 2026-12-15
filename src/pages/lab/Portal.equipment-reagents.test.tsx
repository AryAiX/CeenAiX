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
        labEquipment({
          id: 'eq-1',
          name: 'QA Analyzer',
          reagents: [
            { name: 'Reagent A', percent: 20 },
            { name: 'Reagent B', percent: 80 },
            { name: 'Reagent C', percent: 45 },
          ],
        }),
      ],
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

describe('Low reagents (QA-442)', () => {
  it('warns about low reagents without a fake "purchase order" email', () => {
    const page = renderEquipment();

    expect(page.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(page).not.toHaveTextContent(/Purchase Order|order required/);
    expect(within(page).getByRole('heading', { name: '2 reagents below 50%' })).toBeInTheDocument();
    expect(page).toHaveTextContent('QA Analyzer: Reagent A 20%');
    expect(page).toHaveTextContent('QA Analyzer: Reagent C 45%');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderEquipment();

    expect(within(page).getByRole('heading', { name: 'كاشفان أقل من ٥٠٪' })).toBeInTheDocument();
  });
});
