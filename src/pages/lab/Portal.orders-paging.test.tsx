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
import { LabOrders } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const newOrders = Array.from({ length: 120 }, (_, index) =>
  labSample({
    id: `o-${index}`,
    orderCode: `LAB-${index}`,
    patientName: `Test Patient ${index}`,
    status: 'ordered',
    tests: [labSampleTest({ itemId: `i-${index}`, status: 'ordered', resultValue: null })],
  })
);

const renderOrders = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: newOrders }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab orders paging (QA-412)', () => {
  it('draws 50 cards at a time and lets you reach every order', () => {
    const page = renderOrders();

    expect(within(page).getAllByRole('article')).toHaveLength(50);
    expect(within(page).getByText('Showing 50 of 120')).toBeInTheDocument();

    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (20 left)' }));

    expect(within(page).getAllByRole('article')).toHaveLength(120);
    expect(within(page).queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('starts again at 50 on a new tab', () => {
    const page = renderOrders();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));

    fireEvent.click(within(page).getByRole('button', { name: /^All \(/ }));

    expect(within(page).getAllByRole('article')).toHaveLength(50);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    expect(within(page).getByText('يُعرض ٥٠ من ١٢٠')).toBeInTheDocument();
  });
});
