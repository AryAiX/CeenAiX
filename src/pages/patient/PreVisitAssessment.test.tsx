import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreVisitAssessment } from '../../hooks';
import { stageCanonicalUpdateRequests } from '../../lib/canonical-record-updates';
import { generatePreVisitSummary } from '../../lib/ai';
import { AI_DATA_CONSENT_VERSION } from '../../lib/ai-consent';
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

/** Every table answers OK; returns the status values sent to the assessment row. */
function saveEverything() {
  const statuses: string[] = [];
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const builder = createSupabaseQueryBuilder({ data: null, error: null }) as ReturnType<typeof createSupabaseQueryBuilder> & {
      upsert: ReturnType<typeof vi.fn>;
    };
    builder.upsert = vi.fn(async () => ({ data: null, error: null }));
    const update = builder.update;
    builder.update = vi.fn((values: { status?: string }) => {
      if (table === 'appointment_pre_visit_assessments' && values.status) statuses.push(values.status);
      return update(values);
    });
    return builder;
  }) as never);
  return statuses;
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

  describe('finishing when the AI summary fails (QA-570)', () => {
    beforeEach(() => {
      vi.mocked(useAuth).mockReturnValue({
        user: {
          id: 'patient-1',
          user_metadata: { ai_data_consent_version: AI_DATA_CONSENT_VERSION, ai_data_consent_at: '2026-12-01T00:00:00Z' },
        },
      } as never);
      vi.mocked(generatePreVisitSummary).mockRejectedValue(new Error('AI service unavailable'));
    });

    it('still completes the form and returns to appointments', async () => {
      setAssessment();
      const statuses = saveEverything();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Complete form' }));

      expect(await screen.findByText('Appointments page')).toBeInTheDocument();
      expect(generatePreVisitSummary).toHaveBeenCalled();
      expect(statuses[statuses.length - 1]).toBe('completed');
      expect(consoleError).toHaveBeenCalled();
    });

    it('still completes the form after the record update review', async () => {
      vi.mocked(usePreVisitAssessment).mockReturnValue({
        data: {
          ...assessmentData,
          pendingCanonicalUpdates: [
            {
              id: 'update-1',
              patientId: 'patient-1',
              sourceKind: 'pre_visit_assessment',
              sourceRecordId: 'assessment-1',
              targetField: 'patient_profiles.blood_type',
              displayLabel: 'Blood type',
              applyStrategy: 'patient_profile_scalar',
              currentValue: { value: null },
              proposedValue: { value: 'O+' },
              status: 'pending',
              requiresDoctorReview: false,
              metadata: {},
              confirmedAt: null,
              appliedAt: null,
              dismissedAt: null,
              createdAt: '2026-12-14T08:00:00Z',
              updatedAt: '2026-12-14T08:00:00Z',
            },
          ],
        },
        loading: false,
        error: null,
        refetch: vi.fn(async () => undefined),
      } as never);
      vi.mocked(stageCanonicalUpdateRequests).mockResolvedValueOnce([{ id: 'update-1' }] as never);
      const statuses = saveEverything();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Complete form' }));
      await user.click(await screen.findByRole('button', { name: 'Finish without record updates' }));

      expect(await screen.findByText('Appointments page')).toBeInTheDocument();
      expect(statuses[statuses.length - 1]).toBe('completed');
    });
  });

  describe('save and finish messages are brought into view (QA-571)', () => {
    let scrolledTo: Element[];
    const original = Element.prototype.scrollIntoView;

    beforeEach(() => {
      scrolledTo = [];
      Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
        scrolledTo.push(this);
      };
    });

    afterEach(() => {
      Element.prototype.scrollIntoView = original;
    });

    it('scrolls to the message after saving progress', async () => {
      setAssessment();
      saveEverything();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Save progress' }));

      const message = await screen.findByText(/Progress saved/);
      expect(scrolledTo).toContain(message.closest('[role="alert"]'));
    });

    it('scrolls to the message when finishing fails', async () => {
      setAssessment();
      failAnswerSave();
      renderForm();
      const user = userEvent.setup();

      await user.click(screen.getByRole('button', { name: 'Complete form' }));

      const message = await screen.findByText('Unable to complete your pre-visit assessment right now.');
      expect(scrolledTo).toContain(message.closest('[role="alert"]'));
    });
  });
});
