import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [] }, error: null })), from: vi.fn() },
}));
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
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderFrame = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
};

const physicalClasses = (root: Element) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

/** The frame around the page: side menu, top bar and phone menu. */
const frameParts = () => {
  const side = screen.getByRole('complementary');
  const header = document.querySelector('header') as HTMLElement;
  const phoneNav = screen.getAllByRole('navigation').find((nav) => !side.contains(nav)) as HTMLElement;
  return [side, header, phoneNav];
};

describe('Admin frame in Arabic (QA-526)', () => {
  it('menu, section headings, breadcrumb, Sign Out: no English except the brand and the admin\'s name', async () => {
    await i18n.changeLanguage('ar');
    renderFrame();

    for (const part of frameParts()) {
      const text = ['CeenAiX', 'Test Admin'].reduce((all, value) => all.split(value).join(''), part.textContent ?? '');
      expect(text.match(/[A-Za-z]{3,}/g)).toBeNull();
    }
    const side = screen.getByRole('complementary');
    expect(within(side).getByRole('link', { name: 'المستخدمون' })).toHaveAttribute('href', '/admin/users');
    expect(side).toHaveTextContent('المستخدمون والمؤسسات');
    expect(within(side).getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'الإشعارات، لا يوجد غير مقروء' })).toBeInTheDocument();
  });

  it('the browser tab title is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderFrame();

    expect(document.title).toBe('المستخدمون · إدارة CeenAiX');
  });

  it('start/end classes only, and the breadcrumb arrow turns in Arabic', () => {
    renderFrame();

    for (const part of frameParts()) expect(physicalClasses(part)).toEqual([]);
    expect(document.querySelector('header svg')?.getAttribute('class')).toContain('rtl:rotate-180');
  });

  it('English stays the same', () => {
    renderFrame();

    const side = screen.getByRole('complementary');
    expect(within(side).getByRole('link', { name: 'Users' })).toBeInTheDocument();
    expect(document.title).toBe('Users · CeenAiX Admin');
  });
});
