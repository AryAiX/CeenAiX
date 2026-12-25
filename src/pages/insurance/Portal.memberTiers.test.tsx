import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsurancePortalData } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsuranceMembers } from './Portal';

const rpcMock = vi.mocked(supabase.rpc);
let tiersAnswer: { data: unknown; error: unknown };

const member = (id: string, planName: string, isActive = true) => ({
  id,
  externalMemberId: `M-${id}`,
  patientName: `Demo Member ${id}`,
  planName,
  utilizationPercent: 10,
  claimCount: 1,
  riskLevel: 'low' as const,
  isActive,
});

const portalData: InsurancePortalData = {
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations: [],
  claims: [],
  members: [member('1', 'Care One'), member('2', 'Care One'), member('3', 'Care Two'), member('4', 'Gold Plan'), member('5', 'Care One', false)],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
};

const renderMembers = async () => {
  render(
    <MemoryRouter>
      <InsuranceMembers />
    </MemoryRouter>
  );
  await act(async () => undefined);
};

const tierGroup = (name = 'Plan tier') => screen.getByRole('group', { name });
const options = (name?: string) => within(tierGroup(name)).getAllByRole('button').map((button) => button.textContent);
const shownMembers = () => screen.queryAllByText(/^Demo Member/).map((node) => node.textContent);

beforeEach(() => {
  tiersAnswer = { data: { '1': 'gold', '2': 'gold', '3': 'platinum', '5': 'gold' }, error: null };
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(name === 'insurance_member_plan_tiers' ? tiersAnswer : { data: null, error: null })) as never);
  vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData, loading: false, error: null, refetch: vi.fn() });
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

describe('Members by plan tier (QA-639, B-I02)', () => {
  it('reads the tiers of the signed-in insurer and marks each member that has one', async () => {
    await renderMembers();
    expect(rpcMock).toHaveBeenCalledWith('insurance_member_plan_tiers', { p_organization_id: 'org-1' });
    expect(screen.getAllByTestId('member-tier').map((badge) => badge.textContent)).toEqual(['Gold', 'Gold', 'Platinum']);
  });

  it('counts the members of the chosen status tab; a plan called "Gold" has no tier until an admin sets it', async () => {
    await renderMembers();
    expect(options()).toEqual(['Any tier 4', 'Platinum 1', 'Gold 2', 'Not set 1']);
    fireEvent.click(screen.getByRole('button', { name: /^All 5/ }));
    expect(options()).toEqual(['Any tier 5', 'Platinum 1', 'Gold 3', 'Not set 1']);
  });

  it('a tier filters the list', async () => {
    await renderMembers();
    fireEvent.click(within(tierGroup()).getByRole('button', { name: /^Gold/ }));
    expect(shownMembers()).toEqual(['Demo Member 1', 'Demo Member 2']);
    fireEvent.click(within(tierGroup()).getByRole('button', { name: /^Not set/ }));
    expect(shownMembers()).toEqual(['Demo Member 4']);
    fireEvent.click(within(tierGroup()).getByRole('button', { name: /^Any tier/ }));
    expect(shownMembers()).toHaveLength(4);
  });

  it('says so when no plan has a tier yet', async () => {
    tiersAnswer = { data: {}, error: null };
    await renderMembers();
    expect(screen.getByText(/No member here has a plan tier yet/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Plan tier' })).not.toBeInTheDocument();
    expect(shownMembers()).toHaveLength(4);
  });

  it.each([
    ['an error', { data: null, error: { message: 'permission denied for function' } }],
    ['an empty answer', { data: null, error: null }],
  ])('%s is a plain message with a retry, and the list still works', async (_name, answer) => {
    tiersAnswer = answer;
    await renderMembers();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Plan tiers couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);
    expect(shownMembers()).toHaveLength(4);

    tiersAnswer = { data: { '1': 'basic' }, error: null };
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(options()).toEqual(['Any tier 4', 'Basic 1', 'Not set 3']);
  });

  it('is in Arabic, with Arabic numerals', async () => {
    await i18n.changeLanguage('ar');
    await renderMembers();
    expect(options('فئة الخطة')).toEqual(['كل الفئات ٤', 'بلاتينية ١', 'ذهبية ٢', 'غير محددة ١']);
  });
});
