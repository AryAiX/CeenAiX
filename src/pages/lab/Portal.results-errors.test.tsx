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
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results errors (QA-420)', () => {
  it('shows a plain message and keeps the raw database error in the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'forbidden: lab 1234 cannot update item 5678' },
    } as never);
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        samples: [
          labSample({
            patientName: 'Test Patient Errors',
            status: 'processing',
            tests: [labSampleTest({ itemId: 'item-1', testName: 'Glucose', status: 'processing', resultValue: null })],
          }),
        ],
      }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <LabResults />
      </MemoryRouter>
    );
    const page = screen.getByRole('main');

    fireEvent.change(within(page).getByLabelText('Result for Glucose'), { target: { value: '5.1' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

    const alert = await within(page).findByRole('alert');
    expect(alert).toHaveTextContent('Could not save the change. Try again.');
    expect(alert).not.toHaveTextContent(/forbidden|5678/);
    expect(consoleError).toHaveBeenCalledWith('[lab] save failed:', 'forbidden: lab 1234 cannot update item 5678');
  });
});
