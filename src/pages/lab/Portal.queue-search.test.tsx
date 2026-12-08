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

// Loaded newest first, as the hook does.
const samples = [
  labSample({ id: 'routine', orderCode: 'LAB-R', patientName: 'Test Patient Routine', priority: 'Routine', tests: [labSampleTest({ itemId: 'r', testName: 'Ferritin' })] }),
  labSample({ id: 'stat', orderCode: 'LAB-S', patientName: 'Test Patient Stat', priority: 'STAT', tests: [labSampleTest({ itemId: 's', testName: 'Troponin I' })] }),
  labSample({ id: 'urgent', orderCode: 'LAB-U', patientName: 'Test Patient Urgent', priority: 'Urgent', tests: [labSampleTest({ itemId: 'u', testName: 'Potassium' })] }),
  labSample({ id: 'stat2', orderCode: 'LAB-S2', patientName: 'Test Patient Stat Two', priority: 'STAT', tests: [labSampleTest({ itemId: 's2', testName: 'Glucose' })] }),
];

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

const patientsShown = (page: HTMLElement) =>
  within(page)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.querySelectorAll('td')[2]?.querySelector('div')?.textContent ?? '');

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue search and order (QA-403)', () => {
  it('puts STAT first, then Urgent, then Routine', () => {
    const page = renderQueue();

    expect(patientsShown(page)).toEqual([
      'Test Patient Stat',
      'Test Patient Stat Two',
      'Test Patient Urgent',
      'Test Patient Routine',
    ]);
  });

  it('has a labelled search that also finds test names', () => {
    const page = renderQueue();

    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), { target: { value: 'ferritin' } });

    expect(patientsShown(page)).toEqual(['Test Patient Routine']);
  });

  it('ignores extra spaces in the search', () => {
    const page = renderQueue();

    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), {
      target: { value: '  test   patient   stat   two ' },
    });

    expect(patientsShown(page)).toEqual(['Test Patient Stat Two']);
  });

  it('labels the search in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    const search = within(page).getByRole('searchbox', { name: 'البحث في العينات' });
    expect(search).toHaveAttribute('placeholder', 'رقم العينة أو المريض أو الطبيب أو الفحص');
  });
});
