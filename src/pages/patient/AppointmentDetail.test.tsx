import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { clearQueryCache } from '../../hooks/use-query';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientAppointmentDetail } from './AppointmentDetail';

// The page reads the (mocked) database through its real hook, so every check waits for the data.

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

type Entry = unknown[] | { data: unknown; error: unknown };
type Tables = Record<string, Entry>;

const NOW = Date.now();
const iso = (offsetMinutes: number) => new Date(NOW + offsetMinutes * 60_000).toISOString();

const appointmentRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'appt-1',
  patient_id: 'patient-1',
  doctor_id: 'doctor-1',
  facility_id: null,
  type: 'in_person',
  status: 'in_progress',
  scheduled_at: iso(-10),
  duration_minutes: 30,
  chief_complaint: null,
  notes: null,
  is_deleted: false,
  ...overrides,
});

const noteRow = {
  id: 'note-1',
  appointment_id: 'appt-1',
  doctor_id: 'doctor-1',
  assessment: 'Draft assessment the doctor is still writing',
  plan: 'Draft plan',
  is_deleted: false,
  created_at: iso(-5),
};

let tables: Tables = {};
const requestedTables: string[] = [];

const mockDatabase = (delayMs = Number(process.env.PATIENT_TEST_DELAY_MS ?? 0)) => {
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    requestedTables.push(table);
    const entry = tables[table];
    const result = entry === undefined || Array.isArray(entry) ? { data: entry ?? [], error: null } : entry;
    const builder = createSupabaseQueryBuilder(result as never);
    if (delayMs) {
      const delayed = new Promise((resolve) => setTimeout(() => resolve(result), delayMs));
      builder.then = delayed.then.bind(delayed) as never;
      builder.maybeSingle = vi.fn(() => delayed);
      builder.single = vi.fn(() => delayed);
    }
    return builder;
  }) as never);
};

const MessagesPage = () => {
  const location = useLocation();
  return <p data-testid="messages-draft">{new URLSearchParams(location.search).get('draft')}</p>;
};

const renderDetail = () =>
  render(
    <MemoryRouter initialEntries={['/patient/appointments/appt-1']}>
      <Routes>
        <Route path="/patient/appointments/:appointmentId" element={<PatientAppointmentDetail />} />
        <Route path="/patient/messages" element={<MessagesPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('PatientAppointmentDetail', () => {
  beforeEach(async () => {
    clearQueryCache();
    requestedTables.length = 0;
    tables = {
      appointments: { data: appointmentRow(), error: null },
      user_profiles: { data: { user_id: 'doctor-1', full_name: 'Dr Test Doctor', city: 'Dubai', address: null }, error: null },
      doctor_profiles: { data: { user_id: 'doctor-1', specialization: 'cardiology' }, error: null },
      consultation_notes: [noteRow],
      appointment_pre_visit_assessments: { data: null, error: null },
    };
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    mockDatabase();
    await i18n.changeLanguage('en');
  });

  afterEach(async () => {
    cleanup();
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  describe('visit note (QA-542)', () => {
    it('does not show or fetch the note while the visit is still in progress', async () => {
      renderDetail();
      expect(await screen.findByText('Appears after your doctor completes the consultation.')).toBeInTheDocument();
      expect(screen.queryByText(noteRow.assessment)).not.toBeInTheDocument();
      expect(requestedTables).not.toContain('consultation_notes');
    });

    it('does not show the note for a cancelled visit', async () => {
      tables.appointments = { data: appointmentRow({ status: 'cancelled' }), error: null };
      renderDetail();
      expect(await screen.findByText('Appears after your doctor completes the consultation.')).toBeInTheDocument();
      expect(screen.queryByText(noteRow.assessment)).not.toBeInTheDocument();
    });

    it('shows the note once the visit is completed', async () => {
      tables.appointments = { data: appointmentRow({ status: 'completed', scheduled_at: iso(-120) }), error: null };
      renderDetail();
      expect(await screen.findByText(noteRow.assessment)).toBeInTheDocument();
      expect(screen.getByText(noteRow.plan)).toBeInTheDocument();
    });
  });
  describe('plain error messages (QA-544)', () => {
    const RAW = 'permission denied for table appointments';
    let consoleError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      consoleError.mockRestore();
    });

    it('shows a plain load error with Try again', async () => {
      tables.appointments = { data: null, error: new Error(RAW) };
      renderDetail();
      const alert = (await screen.findByText('This appointment could not be loaded. Please try again.')).closest('div') as HTMLElement;
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(screen.queryByText(RAW)).not.toBeInTheDocument();
    });

    it('shows a plain message when cancelling fails', async () => {
      tables.appointments = { data: appointmentRow({ status: 'confirmed', scheduled_at: iso(3 * 24 * 60) }), error: null };
      vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: new Error(RAW) } as never);
      renderDetail();
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }));
      const confirm = await screen.findByRole('button', { name: 'Confirm cancellation' });
      // Some cancel windows ask for a reason first (QA-545); pick one when it is there.
      const reason = screen.queryByRole('button', { name: 'Schedule conflict' });
      if (reason) await userEvent.click(reason);
      await userEvent.click(confirm);
      expect(await screen.findByText('We could not cancel this appointment. Please try again.')).toBeInTheDocument();
      expect(screen.queryByText(RAW)).not.toBeInTheDocument();
    });
  });
  describe('cancel from the visit page (QA-545)', () => {
    it('asks for a reason and saves it, like the Appointments list', async () => {
      tables.appointments = { data: appointmentRow({ status: 'confirmed', scheduled_at: iso(3 * 24 * 60) }), error: null };
      vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
      renderDetail();
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }));
      const confirm = await screen.findByRole('button', { name: 'Confirm cancellation' });
      expect(confirm).toBeDisabled();
      await userEvent.click(screen.getByRole('button', { name: 'Feeling better' }));
      await userEvent.click(confirm);
      expect(await screen.findByText('Appointment cancelled successfully.')).toBeInTheDocument();
      expect(supabase.rpc).toHaveBeenCalledWith('cancel_patient_appointment_with_reason', {
        p_appointment_id: 'appt-1',
        p_reason: 'Feeling better',
      });
      expect(supabase.rpc).not.toHaveBeenCalledWith('cancel_patient_appointment', expect.anything());
    });

    it("tells the doctor's clinic, like the Appointments list", async () => {
      tables.appointments = { data: appointmentRow({ status: 'confirmed', scheduled_at: iso(3 * 24 * 60) }), error: null };
      tables.facility_staff = { data: { facility_id: 'clinic-1' }, error: null };
      tables.clinic_portal_members = [{ user_id: 'staff-1' }];
      vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
      renderDetail();
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel appointment' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Schedule conflict' }));
      await userEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
      expect(await screen.findByText('Appointment cancelled successfully.')).toBeInTheDocument();
      expect(requestedTables).toContain('clinic_portal_members');
      expect(requestedTables).toContain('notifications');
    });
  });
  describe('Message doctor draft (QA-546)', () => {
    it('pre-fills a follow-up message in Arabic for a past visit', async () => {
      await i18n.changeLanguage('ar');
      tables.appointments = { data: appointmentRow({ status: 'completed', scheduled_at: iso(-3 * 24 * 60) }), error: null };
      renderDetail();
      await userEvent.click(await screen.findByRole('button', { name: /متابعة مع الطبيب|مراسلة الطبيب/ }));
      const draft = await screen.findByTestId('messages-draft');
      expect(draft.textContent).toMatch(/^متابعةً لموعدي يوم /);
      expect(draft.textContent).not.toMatch(/Following up|appointment/);
    });
  });
});
