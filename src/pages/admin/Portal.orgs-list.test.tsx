import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminMetrics: vi.fn(),
    useAdminUsers: vi.fn(),
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminAiAnalytics: vi.fn(),
    useAdminDiagnostics: vi.fn(),
    useAdminDashboard: vi.fn(),
    useAdminDoctorDirectory: vi.fn(),
    useAdminPatientDirectory: vi.fn(),
    useAdminInsurancePartners: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
    useAdminAiDashboard: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { Organization } from '../../types';
import { AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderOrgs = (orgs: Organization[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  const orgResult = queryResult(orgs);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(orgResult as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
  return orgResult;
};

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockImplementation((() => Promise.resolve({ data: [], error: null })) as never);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const manyOrgs = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    adminOrganization({
      id: `org-${index + 1}`,
      slug: `test-org-${index + 1}`,
      name: `Test Org ${index + 1}`,
      kind: index % 2 ? 'pharmacy' : 'insurance',
      status: 'active',
      city: null,
    })
  );

const main = () => screen.getByRole('main');

describe('Organizations list: 50 at a time, search, empty states (QA-491)', () => {
  it('shows 50 of 60 and loads the rest on Show more', () => {
    renderOrgs(manyOrgs(60));

    expect(within(main()).getByText('Showing 50 of 60 organizations')).toBeInTheDocument();
    expect(within(main()).getAllByRole('heading', { level: 3, name: /^Test Org/ })).toHaveLength(50);
    fireEvent.click(within(main()).getByRole('button', { name: 'Show more (10 left)' }));
    expect(within(main()).getByText('Showing 60 of 60 organizations')).toBeInTheDocument();
  });

  it('a filter starts again at 50', () => {
    renderOrgs(manyOrgs(130));
    fireEvent.click(within(main()).getByRole('button', { name: 'Show more (80 left)' }));
    expect(within(main()).getByText('Showing 100 of 130 organizations')).toBeInTheDocument();

    fireEvent.click(within(main()).getByRole('button', { name: 'Pharmacy' }));
    expect(within(main()).getByText('Showing 50 of 65 organizations')).toBeInTheDocument();
  });

  it('search ignores extra spaces', () => {
    renderOrgs(manyOrgs(60));

    fireEvent.change(within(main()).getByRole('searchbox', { name: 'Search organizations' }), {
      target: { value: '  test   org 57 ' },
    });
    expect(within(main()).getByText('Showing 1 of 1 organization')).toBeInTheDocument();
    expect(within(main()).getByRole('heading', { name: 'Test Org 57' })).toBeInTheDocument();
  });

  it('says when no organization matches, with Clear filters', () => {
    renderOrgs(manyOrgs(3));

    fireEvent.change(within(main()).getByRole('searchbox'), { target: { value: 'nothing-like-this' } });
    expect(within(main()).getByText('No organizations match these filters.')).toBeInTheDocument();
    fireEvent.click(within(main()).getAllByRole('button', { name: 'Clear filters' })[1]);
    expect(within(main()).getByText('Showing 3 of 3 organizations')).toBeInTheDocument();
  });

  it('says when there are no organizations at all', () => {
    renderOrgs([]);

    expect(within(main()).getByText('No organizations yet.')).toBeInTheDocument();
  });

  it('counts every type from the list, insurers included', () => {
    renderOrgs(manyOrgs(5));

    const counts = within(main()).getByText('Insurers:').closest('dl') as HTMLElement;
    expect(within(counts).getByText('Insurers:').nextSibling).toHaveTextContent('3');
    expect(within(counts).getByText('Pharmacies:').nextSibling).toHaveTextContent('2');
    expect(within(counts).getByText('Total:').nextSibling).toHaveTextContent('5');
  });
});

describe('Organizations page in Arabic (QA-491)', () => {
  it('has no English text and no left/right classes', async () => {
    await i18n.changeLanguage('ar');
    const orgs = [adminOrganization({ status: 'active', city: 'Dubai' })];
    renderOrgs(orgs);

    const text = ['Test Pharmacy', 'test-pharmacy', 'Dubai'].reduce(
      (rest, value) => rest.split(value).join(''),
      main().textContent ?? ''
    );
    expect(text.match(/[A-Za-z]{3,}/g)).toBeNull();
    const classes = Array.from(main().querySelectorAll('[class]'))
      .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
      .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));
    expect(classes).toEqual([]);
  });
});
