import { fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

let restoreScreen: () => void = () => undefined;

const sample = (id: string, patient: string) =>
  labSample({
    id,
    orderCode: `LAB-${id}`,
    patientName: patient,
    status: 'processing',
    tests: [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', status: 'processing', resultValue: null })],
  });

const renderResults = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: [sample('one', 'Test Patient One'), sample('two', 'Test Patient Two')] }),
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

beforeEach(() => {
  restoreScreen = mockScreen(true);
});

afterEach(async () => {
  restoreScreen();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results on a phone (QA-423)', () => {
  it('folds the sample list away and shows the chosen sample on top', () => {
    const page = renderResults();

    expect(within(page).queryByRole('searchbox', { name: 'Search samples' })).not.toBeInTheDocument();
    const toggle = within(page).getByRole('button', { name: 'Change sample' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(page).getByRole('heading', { level: 2, name: 'Test Patient One' })).toBeInTheDocument();
    expect(page.querySelector('.w-64')).toBeNull();
  });

  it('lets you pick another sample, then folds the list again', () => {
    const page = renderResults();

    fireEvent.click(within(page).getByRole('button', { name: 'Change sample' }));
    fireEvent.click(within(page).getByRole('button', { name: /LAB-two/ }));

    expect(within(page).getByRole('heading', { level: 2, name: 'Test Patient Two' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Change sample' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the side list on a wide screen', () => {
    restoreScreen();
    restoreScreen = mockScreen(false);
    const page = renderResults();

    expect(within(page).getByRole('searchbox', { name: 'Search samples' })).toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Change sample' })).not.toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();

    expect(within(page).getByRole('button', { name: 'تغيير العينة' })).toBeInTheDocument();
  });
});
