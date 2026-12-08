import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import { LabQueue } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderQueue = () => {
  const criticalValues = [labCriticalValue({ id: 'a' }), labCriticalValue({ id: 'b' })];
  const base = labPortalData({ criticalValues });
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: { ...base, metrics: { ...base.metrics, criticalUnnotified: 2 } },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter initialEntries={['/lab/queue']}>
      <Routes>
        <Route path="/lab/queue" element={<LabQueue />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  return screen.getByRole('banner');
};

describe('Lab top bar (QA-463)', () => {
  it('has no "Scan Sample / Study" button (it opened the results page)', () => {
    const header = renderQueue();

    expect(within(header).queryByRole('button', { name: /Scan/ })).not.toBeInTheDocument();
  });

  it('the bell says how many critical values wait and opens the dashboard', () => {
    const header = renderQueue();

    fireEvent.click(within(header).getByRole('button', { name: '2 critical values waiting · open the dashboard' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/dashboard');
  });

  it('the area buttons say where they go and mark the current one', () => {
    const header = renderQueue();
    const areas = within(header).getByRole('navigation', { name: 'Portal areas' });

    expect(within(areas).getByRole('button', { name: 'Laboratory' })).toHaveAttribute('aria-current', 'page');
    expect(within(areas).queryByRole('button', { name: /Only|^All$/ })).not.toBeInTheDocument();
    fireEvent.click(within(areas).getByRole('button', { name: 'Radiology' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/lab/imaging/queue');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const header = renderQueue();

    expect(within(header).getByRole('button', { name: 'قيمتان حرجتان بانتظار الإبلاغ · فتح لوحة التحكم' })).toBeInTheDocument();
    expect(within(header).getByRole('navigation', { name: 'أقسام البوابة' })).toHaveTextContent('المختبر');
  });
});
