import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientNotifications } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientNotifications } from './Notifications';

vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, usePatientNotifications: vi.fn() };
});
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

const notification = (id: string, title: string, actionUrl: string | null) => ({
  id,
  user_id: 'patient-1',
  type: 'system',
  title,
  body: 'Body text',
  action_url: actionUrl,
  is_read: false,
  created_at: '2026-12-15T08:00:00Z',
});

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
};

function renderPage(notifications: unknown[]) {
  vi.mocked(usePatientNotifications).mockReturnValue({
    data: { notifications, derivedNotifications: [] },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);
  return render(
    <MemoryRouter initialEntries={['/patient/notifications']}>
      <Routes>
        <Route path="/patient/notifications" element={<PatientNotifications />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('PatientNotifications stored links (QA-565, A-004)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(supabase.from).mockImplementation((() => createSupabaseQueryBuilder({ data: null, error: null })) as never);
  });

  it('opens a /patient/... link', async () => {
    renderPage([notification('n-1', 'Lab results ready', '/patient/lab-results')]);
    await screen.findAllByText('Lab results ready');
    await userEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]);
    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/lab-results');
  });

  it('gives no Open button for a link outside the patient portal', async () => {
    renderPage([
      notification('n-2', 'Admin page', '/admin/users'),
      notification('n-3', 'Other site', '//evil.example/phish'),
    ]);
    await screen.findAllByText('Admin page');
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
  });
});
