import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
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

const renderDetail = () =>
  render(
    <MemoryRouter initialEntries={['/patient/appointments/appt-1']}>
      <Routes>
        <Route path="/patient/appointments/:appointmentId" element={<PatientAppointmentDetail />} />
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
});
