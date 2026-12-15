import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { LabProfile } from './Portal';
import { labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
});

afterEach(async () => {
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderStaff = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData(overrides),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabProfile />
    </MemoryRouter>
  );
  const page = screen.getByRole('main');
  fireEvent.click(within(page).getByRole('tab', { name: /Staff|الموظفون/ }));
  return within(page).getByRole('tabpanel');
};

const staff = [
  // 21:00 UTC on 1 Mar = 2 Mar in Dubai (still 1 Mar in New York).
  { fullName: 'Test Colleague', roleLabel: 'pathologist', isActive: true, memberSince: '2026-03-01T21:00:00.000Z', isMe: false },
  { fullName: 'Test Lab User', roleLabel: 'technician', isActive: true, memberSince: '2026-05-01T05:00:00.000Z', isMe: true },
  { fullName: 'Test Former', roleLabel: 'courier', isActive: false, memberSince: '2025-01-01T05:00:00.000Z', isMe: false },
];

describe('Lab profile staff tab (QA-457)', () => {
  it("lists the lab's staff with role, since when, and who is you", () => {
    const panel = renderStaff({ staff });

    const colleague = within(panel).getByText('Test Colleague').closest('li') as HTMLElement;
    expect(colleague).toHaveTextContent('Pathologist · since Mar 2');
    expect(within(panel).getByText('Test Lab User').closest('li')).toHaveTextContent('You');
    const former = within(panel).getByText('Test Former').closest('li') as HTMLElement;
    expect(former).toHaveTextContent('courier');
    expect(former).toHaveTextContent('No longer active');
  });

  it('says so when there is no staff', () => {
    expect(renderStaff({ staff: [] })).toHaveTextContent('No staff recorded for this lab.');
  });

  it('shows a notice when the list could not be loaded', () => {
    expect(renderStaff({ staff: [], staffLoaded: false })).toHaveTextContent('The staff list could not be loaded.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const panel = renderStaff({ staff });

    expect(within(panel).getByText('Test Colleague').closest('li')).toHaveTextContent('أخصائي علم الأمراض');
    expect(within(panel).getByText('Test Lab User').closest('li')).toHaveTextContent('أنت');
  });
});
