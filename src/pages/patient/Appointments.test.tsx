import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { clearQueryCache } from '../../hooks/use-query';
import { useAuth } from '../../lib/auth-context';
import { mockPatientDatabase, type PatientTables } from '../../test/patient-db-mock';
import { PatientAppointments } from './Appointments';

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

const RAW = 'permission denied for function cancel_patient_appointment_with_reason';
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

const appointmentRow = {
  id: 'appt-1',
  patient_id: 'patient-1',
  doctor_id: 'doctor-1',
  facility_id: null,
  type: 'in_person',
  status: 'confirmed',
  scheduled_at: inDays(3),
  duration_minutes: 30,
  chief_complaint: null,
  notes: null,
  is_deleted: false,
};

let tables: PatientTables;

const renderPage = () =>
  render(
    <MemoryRouter>
      <PatientAppointments />
    </MemoryRouter>
  );

describe('PatientAppointments', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    clearQueryCache();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    tables = {
      appointments: [appointmentRow],
      user_profiles: [{ user_id: 'doctor-1', full_name: 'Dr Test Doctor', city: 'Dubai', address: null }],
      doctor_profiles: [{ user_id: 'doctor-1', specialization: 'cardiology' }],
    };
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    await i18n.changeLanguage('en');
  });

  afterEach(async () => {
    cleanup();
    consoleError.mockRestore();
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  describe('plain error messages (QA-544)', () => {
    it('shows a plain load error with Try again, and the raw error only in the console', async () => {
      tables.appointments = { data: null, error: new Error(RAW) };
      mockPatientDatabase(tables);
      renderPage();
      const alert = (await screen.findByText('Patient appointments could not be loaded yet.')).closest('[role="alert"]') as HTMLElement;
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.queryByText(RAW)).not.toBeInTheDocument();
    });

    it('shows a plain translated message when cancelling fails', async () => {
      await i18n.changeLanguage('ar');
      mockPatientDatabase(tables, { cancel_patient_appointment_with_reason: { data: null, error: new Error(RAW) } });
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: /المزيد/ }));
      await userEvent.click(await screen.findByRole('button', { name: /إلغاء الموعد/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'تعارض في المواعيد' }));
      await userEvent.click(await screen.findByRole('button', { name: /تأكيد الإلغاء/ }));
      expect(await screen.findByText('تعذّر إلغاء الموعد. حاول مرة أخرى.')).toBeInTheDocument();
      expect(screen.queryByText(RAW)).not.toBeInTheDocument();
    });
  });
});
