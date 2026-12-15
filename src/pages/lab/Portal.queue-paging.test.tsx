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
import { LabQueue } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const samples = Array.from({ length: 120 }, (_, index) =>
  labSample({
    id: `s-${index}`,
    orderCode: `LAB-${index}`,
    patientName: `Test Patient ${index}`,
    priority: index < 10 ? 'STAT' : 'Routine',
    tests: [labSampleTest({ itemId: `item-${index}`, testName: 'Glucose' })],
  })
);

const renderQueue = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabQueue />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const rowCount = (page: HTMLElement) => within(page).getAllByRole('checkbox', { name: /^Select sample/ }).length;

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue paging (QA-400)', () => {
  it('shows 50 at a time and lets you reach every sample', () => {
    const page = renderQueue();

    expect(rowCount(page)).toBe(50);
    expect(within(page).getByText('Showing 50 of 120')).toBeInTheDocument();

    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));
    expect(rowCount(page)).toBe(100);

    fireEvent.click(within(page).getByRole('button', { name: 'Show more (20 left)' }));
    expect(rowCount(page)).toBe(120);
    expect(within(page).getByText('Showing 120 of 120')).toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
    expect(within(page).getByText('Test Patient 119')).toBeInTheDocument();
  });

  it('counts the filtered list, and a new filter starts again at 50', () => {
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));

    fireEvent.click(within(page).getByRole('radio', { name: 'Routine' }));
    expect(within(page).getByText('Showing 50 of 110')).toBeInTheDocument();
    expect(rowCount(page)).toBe(50);
  });

  it('has no "per page" choice that stops at 50', () => {
    const page = renderQueue();

    expect(within(page).queryByRole('combobox')).not.toBeInTheDocument();
    expect(page).not.toHaveTextContent(/per page/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    expect(within(page).getByText('يُعرض ٥٠ من ١٢٠')).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'عرض المزيد (متبقٍ ٧٠)' })).toBeInTheDocument();
  });
});
