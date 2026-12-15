import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreVisitAssessment } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientPreVisitAssessment } from './PreVisitAssessment';

vi.mock('../../hooks', () => ({ usePreVisitAssessment: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('../../lib/ai', () => ({ generatePreVisitSummary: vi.fn() }));
vi.mock('../../lib/canonical-record-updates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/canonical-record-updates')>()),
  stageCanonicalUpdateRequests: vi.fn(async () => []),
  applyCanonicalUpdateRequests: vi.fn(),
  dismissCanonicalUpdateRequests: vi.fn(),
}));

const RAW = 'new row violates row-level security policy for table "appointment_pre_visit_answers"';

const assessmentData = {
  assessment: {
    id: 'assessment-1',
    appointmentId: 'appointment-1',
    patientId: 'patient-1',
    doctorId: 'doctor-1',
    templateId: 'template-1',
    templateTitle: 'Before your visit',
    status: 'in_progress',
    dueAt: null,
    startedAt: '2026-12-14T08:00:00Z',
    completedAt: null,
    reviewedAt: null,
    lastAnsweredAt: null,
    appointment: { scheduledAt: '2026-12-20T09:00:00Z', chiefComplaint: null, doctorName: 'Dr. Test Doctor' },
    summary: null,
    snapshot: {
      templateId: 'template-1',
      title: 'Before your visit',
      description: null,
      specializationId: null,
      questions: [
        {
          key: 'symptoms',
          label: 'What brings you in?',
          helpText: null,
          type: 'short_text',
          required: false,
          options: [],
          displayOrder: 1,
          autofillSource: null,
          memoryKey: null,
          aiInstructions: null,
        },
      ],
    },
  },
  answers: [],
  autofillContext: {
    fullName: null,
    dateOfBirth: null,
    gender: null,
    address: null,
    phone: null,
    city: null,
    bloodType: null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    activeConditions: [],
    allergies: [],
    activeMedications: [],
    memoryFactsByKey: new Map(),
  },
  pendingCanonicalUpdates: [],
};

function setAssessment(error: string | null = null) {
  vi.mocked(usePreVisitAssessment).mockReturnValue({
    data: error ? null : assessmentData,
    loading: false,
    error,
    refetch: vi.fn(async () => undefined),
  } as never);
}

/** Every table answers OK except the answers table, whose save fails with a technical error. */
function failAnswerSave() {
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const builder = createSupabaseQueryBuilder({ data: null, error: null }) as ReturnType<typeof createSupabaseQueryBuilder> & {
      upsert: ReturnType<typeof vi.fn>;
    };
    builder.upsert = vi.fn(async () => ({
      data: null,
      error: table === 'appointment_pre_visit_answers' ? new Error(RAW) : null,
    }));
    return builder;
  }) as never);
}

function renderForm() {
  return render(
    <MemoryRouter initialEntries={['/patient/pre-visit/assessment-1']}>
      <Routes>
        <Route path="/patient/pre-visit/:assessmentId" element={<PatientPreVisitAssessment />} />
        <Route path="/patient/appointments" element={<p>Appointments page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Patient pre-visit form', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1', user_metadata: {} } } as never);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  describe('plain error messages (QA-569)', () => {
    it('shows a plain message when the form cannot load', () => {
      setAssessment('permission denied for table appointment_pre_visit_assessments');
      renderForm();

      expect(screen.getByText('This form could not be loaded.')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent('permission denied');
      expect(consoleError).toHaveBeenCalled();
    });

    it('shows a plain message when saving progress fails', async () => {
      setAssessment();
      failAnswerSave();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Save progress' }));

      expect(await screen.findByText('Unable to save your pre-visit answers.')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent('row-level security');
      expect(consoleError).toHaveBeenCalled();
    });

    it('shows a plain message when finishing fails', async () => {
      setAssessment();
      failAnswerSave();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Complete form' }));

      expect(await screen.findByText('Unable to complete your pre-visit assessment right now.')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent('row-level security');
    });
  });
});
