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
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const samples = Array.from({ length: 120 }, (_, index) =>
  labSample({
    id: `s-${index}`,
    orderCode: `LAB-${String(index).padStart(3, '0')}`,
    patientName: `Test Patient ${index}`,
    status: 'processing',
    tests: [labSampleTest({ itemId: `i-${index}`, testName: index === 77 ? 'Ferritin' : 'Glucose', status: 'processing', resultValue: null })],
  })
);

const renderResults = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const listButtons = (page: HTMLElement) => within(page).getAllByRole('button', { name: /^LAB-\d{3}/ });

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results sample list (QA-421)', () => {
  it('shows 50 samples at a time and lets you reach every one', () => {
    const page = renderResults();

    expect(listButtons(page)).toHaveLength(50);
    expect(within(page).getByText('Showing 50 of 120')).toBeInTheDocument();

    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (20 left)' }));
    expect(listButtons(page)).toHaveLength(120);
  });

  it('finds a sample by test name, ignoring extra spaces, and starts again at 50', () => {
    const page = renderResults();
    fireEvent.click(within(page).getByRole('button', { name: 'Show more (70 left)' }));

    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), { target: { value: '  ferritin ' } });
    expect(listButtons(page).map((button) => button.textContent)).toEqual([expect.stringContaining('Test Patient 77')]);

    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), { target: { value: '' } });
    expect(listButtons(page)).toHaveLength(50);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();

    expect(within(page).getByRole('searchbox', { name: 'البحث في العينات' })).toBeInTheDocument();
    expect(within(page).getByText('يُعرض ٥٠ من ١٢٠')).toBeInTheDocument();
  });
});
