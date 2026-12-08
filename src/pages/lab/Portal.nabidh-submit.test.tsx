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
import { LabNabidhSync } from './Portal';
import { labNabidhEvent, labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderNabidh = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      nabidhEvents: [
        labNabidhEvent({ id: 'a', referenceCode: 'NAB-1', status: 'pending', reason: 'Critical value — notify the doctor first' }),
        labNabidhEvent({ id: 'b', referenceCode: 'NAB-2', status: 'failed', reason: 'Rejected by NABIDH' }),
      ],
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
  return screen.getByRole('main');
};

describe('NABIDH submissions (QA-445)', () => {
  it('has no button that marks events submitted without sending them', () => {
    const page = renderNabidh();

    expect(within(page).queryByRole('button', { name: /Submit All/ })).not.toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /Notify First/ })).not.toBeInTheDocument();
  });

  it('says that only the NABIDH service records a submission', () => {
    const page = renderNabidh();

    expect(page).toHaveTextContent('Events are sent to NABIDH by the NABIDH service. They show as submitted only after NABIDH accepts them.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderNabidh();

    expect(page).toHaveTextContent('ولا تظهر كمُرسلة إلا بعد قبول نابض لها');
  });
});
