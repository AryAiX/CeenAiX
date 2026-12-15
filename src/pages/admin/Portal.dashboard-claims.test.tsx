import { render, screen } from '@testing-library/react';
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
import { supabase } from '../../lib/supabase';
import { AdminDashboard } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** The seeded claims the two cards used to show. */
const seededDashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: {
    dha_score: 97.4, dha_license: 'DHA-PLAT-2025-123456', dha_license_expires: 'Dec 2026', ai_sessions_today: 7777,
    ai_sessions_month: 99999, ai_sessions_alltime: 888888, ai_avg_response_sec: 1.7, ai_satisfaction: 4.8,
    ai_to_booking_pct: 23.5, ai_safety_flags_today: 5, ai_safety_escalated: 2,
  },
  issues: [], portals: [], liveActivity: [], revenueDaily: [],
  complianceChecklist: [{ id: 'c1', label: 'Seeded checklist item', detail: 'Seeded detail' }],
  licenseAlerts: [{ id: 'l1', doctor_name: 'Dr. Seeded Example', days_remaining: 12, severity: 'high' }],
  orgsSummary: { total: 0 },
};

const renderDashboard = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(seededDashboard) as never);
  rpcMock.mockImplementation((() => Promise.resolve({ data: null, error: null })) as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Dashboard compliance and AI claims (QA-529)', () => {
  it('no "NABIDH APPROVED", DHA score, licence number, checklist or seeded licence alerts', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: 'Platform Dashboard' });

    expect(screen.queryByRole('heading', { name: 'DHA Compliance' })).not.toBeInTheDocument();
    for (const text of [/NABIDH APPROVED/, /97\.4/, /DHA-PLAT-2025/, /Seeded checklist item/, /Dr\. Seeded Example/, /License Expiry Alerts/]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
  });

  it('no "Powered by Claude Sonnet", satisfaction, booking, escalation or "All reviewed"', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: 'Platform Dashboard' });

    expect(screen.queryByRole('heading', { name: 'AI Platform Analytics' })).not.toBeInTheDocument();
    for (const text of [/Claude Sonnet/, /Satisfaction/, /4\.8/, /Booking conv/, /23\.5/, /0\.03%/, /All reviewed/, /escalated to human/]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    for (const name of ['Today', 'Week', 'Month']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});
