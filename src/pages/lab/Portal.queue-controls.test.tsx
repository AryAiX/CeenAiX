import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import { LabQueue, LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

const notDone = (id: string) => [labSampleTest({ itemId: `${id}-item`, testName: 'Glucose', status: 'processing', resultValue: null })];

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({ id: 'first', orderCode: 'LAB-FIRST', patientName: 'Test Patient First', status: 'processing', tests: notDone('first') }),
        labSample({ id: 'second', orderCode: 'LAB-SECOND', patientName: 'Test Patient Second', status: 'processing', tests: notDone('second') }),
        labSample({ id: 'ordered', orderCode: 'LAB-ORDERED', patientName: 'Test Patient Ordered', status: 'ordered', tests: notDone('ordered') }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

const renderApp = () =>
  render(
    <MemoryRouter initialEntries={['/lab/queue']}>
      <Routes>
        <Route path="/lab/queue" element={<LabQueue />} />
        <Route path="/lab/results" element={<LabResults />} />
      </Routes>
    </MemoryRouter>
  );

describe('Lab queue controls (QA-402)', () => {
  it('has no buttons that do nothing or go somewhere else', () => {
    renderApp();
    const page = screen.getByRole('main');

    expect(within(page).queryByRole('button', { name: 'Scan Barcode' })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: 'Import Samples' })).not.toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Reset' })).toBeInTheDocument();
  });

  it('"View" opens that sample on the results page, not the first one', () => {
    renderApp();

    fireEvent.click(screen.getByRole('button', { name: 'View sample LAB-SECOND' }));

    const page = screen.getByRole('main');
    expect(within(page).getByRole('heading', { level: 2, name: 'Test Patient Second' })).toBeInTheDocument();
  });

  it('offers "View" only for samples the results page can open', () => {
    renderApp();

    expect(screen.queryByRole('button', { name: 'View sample LAB-ORDERED' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View sample LAB-FIRST' })).toBeInTheDocument();
  });
});
