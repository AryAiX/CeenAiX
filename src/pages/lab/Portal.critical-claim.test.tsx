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
import { LabDashboard } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

const renderDashboard = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ criticalValues: [labCriticalValue()] }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  return render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab dashboard critical banner: no unbacked DHA claim (QA-385)', () => {
  it('makes no claim about a DHA time limit', () => {
    renderDashboard();
    const page = screen.getByRole('main');

    expect(page).not.toHaveTextContent(/DHA requires/i);
    expect(page).not.toHaveTextContent(/within 60 minutes/i);
    expect(within(page).getByText('Tell the ordering doctor, then record it here.')).toBeInTheDocument();
  });

  it('shows the hint in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderDashboard();
    const page = screen.getByRole('main');

    expect(within(page).getByText('أبلِغ الطبيب الذي طلب الفحص، ثم سجّل ذلك هنا.')).toBeInTheDocument();
    expect(page).not.toHaveTextContent(/DHA/);
  });
});
