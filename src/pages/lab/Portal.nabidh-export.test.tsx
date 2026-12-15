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
import { LabNabidhSync } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('NABIDH log export (QA-446)', () => {
  it('has no export that saves patient names to a file', () => {
    const createObjectURL = vi.fn(() => 'blob:test');
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    vi.mocked(useLabOpsPortal).mockReturnValue({
      data: labPortalData({
        nabidhEvents: [labNabidhEvent({ status: 'submitted', submittedAt: '2026-12-08T05:00:00.000Z', patientName: '=HYPERLINK("x")' })],
      }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <LabNabidhSync />
      </MemoryRouter>
    );
    const page = screen.getByRole('main');

    expect(within(page).queryByRole('button', { name: /Export/ })).not.toBeInTheDocument();
    expect(page.querySelector('a[download]')).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
