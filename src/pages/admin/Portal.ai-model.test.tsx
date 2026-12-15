import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { sessions_today: 1 }, error: null })), from: vi.fn() },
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
import { AdminAiAnalytics } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderAi = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/ai']}>
      <Routes>
        <Route path="/admin/ai" element={<AdminAiAnalytics />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText('Chats today');
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('No false claims about the AI model (QA-514)', () => {
  it('does not claim a model, vendor, version, region or standard', async () => {
    await renderAi();

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/Claude|Anthropic|Sonnet|Haiku|v2\.4\.1|UAE Region|FHIR R4|Production/i);
  });

  it('has no Model Management tab', async () => {
    await renderAi();

    expect(screen.queryByRole('button', { name: 'Model Management' })).not.toBeInTheDocument();
    for (const tab of screen.queryAllByRole('button', { name: 'Safety Monitor' })) fireEvent.click(tab);
    expect(screen.getByRole('main')).not.toHaveTextContent(/Primary model|Standby|Fallback/);
  });
});
