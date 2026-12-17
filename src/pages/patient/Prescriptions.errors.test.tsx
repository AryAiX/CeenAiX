import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assignPatientPrescriptionPharmacy,
  getPatientPrescriptionPharmacyContact,
  listActivePharmacies,
  usePatientPrescriptions,
} from '../../hooks/use-patient-prescriptions';
import { usePatientPrimaryInsurance } from '../../hooks/use-patient-primary-insurance';
import { usePatientDashboardAlert } from '../../hooks/use-patient-dashboard-alert';
import { usePatientMedicationChanges } from '../../hooks/use-medication-change-requests';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { mockPatientDatabase, type PatientTables } from '../../test/patient-db-mock';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import i18n from '../../i18n';
import { PatientPrescriptions } from './Prescriptions';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

vi.mock('../../hooks/use-patient-prescriptions', () => ({
  usePatientPrescriptions: vi.fn(),
  markPatientPrescriptionPickedUp: vi.fn(),
  listActivePharmacies: vi.fn(),
  assignPatientPrescriptionPharmacy: vi.fn(),
  getPatientPrescriptionPharmacyContact: vi.fn(),
}));

vi.mock('../../hooks/use-patient-primary-insurance', () => ({ usePatientPrimaryInsurance: vi.fn() }));
vi.mock('../../hooks/use-patient-dashboard-alert', () => ({ usePatientDashboardAlert: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../hooks/use-medication-change-requests', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-medication-change-requests')>();
  return { latestMedicationChangeBy: actual.latestMedicationChangeBy, usePatientMedicationChanges: vi.fn() };
});

const RAW = 'permission denied for table medication_dose_logs (42501)';

const prescription = (overrides: Record<string, unknown> = {}) => ({
  id: 'prescription-1',
  patient_id: 'patient-1',
  doctor_id: 'doctor-1',
  appointment_id: 'appointment-1',
  status: 'active',
  prescribed_at: '2026-12-01T05:15:00Z',
  is_deleted: false,
  deleted_at: null,
  created_at: '2026-12-01T05:15:00Z',
  updated_at: '2026-12-01T05:15:00Z',
  doctorName: 'Doctor 1',
  doctorSpecialty: 'General Surgery',
  pharmacyStatus: 'not_sent',
  pharmacyName: null,
  pharmacyOrganizationId: null,
  items: [
    {
      id: 'item-1',
      prescription_id: 'prescription-1',
      medication_name: 'Losartan',
      medication_name_ar: null,
      dosage: '50 mg',
      frequency: 'Once daily',
      duration: '30 days',
      quantity: 30,
      instructions: 'Take in the morning',
      is_dispensed: false,
      created_at: '2026-12-01T05:15:00Z',
      updated_at: '2026-12-01T05:15:00Z',
    },
  ],
  ...overrides,
});

function setPrescriptions(data: unknown[], error: string | null = null) {
  vi.mocked(usePatientPrescriptions).mockReturnValue({ data, loading: false, error, refetch: vi.fn() } as never);
}

type BuilderPatch = (table: string, builder: Record<string, unknown>) => void;

function renderPage(tables: PatientTables = {}, patch?: BuilderPatch) {
  mockPatientDatabase({ medication_dose_logs: [], patient_reported_medications: [], ...tables });
  if (patch) {
    const base = vi.mocked(supabase.from).getMockImplementation()!;
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      const builder = base(table) as unknown as Record<string, unknown>;
      patch(table, builder);
      return builder;
    }) as never);
  }
  return render(
    <MemoryRouter>
      <PatientPrescriptions />
    </MemoryRouter>
  );
}

describe('PatientPrescriptions plain error messages (QA-548, A-007)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientPrimaryInsurance).mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientDashboardAlert).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() });
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows a plain message when the prescriptions cannot load, and keeps the database error out of the page', async () => {
    setPrescriptions([], 'permission denied for table prescriptions');
    renderPage();

    const alert = (await screen.findAllByRole('alert'))[0];
    expect(alert).toHaveTextContent('We could not load your prescription history right now.');
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows a plain message when the pharmacy list cannot load', async () => {
    setPrescriptions([prescription()]);
    vi.mocked(listActivePharmacies).mockRejectedValue(new Error('relation "pharmacies" does not exist'));
    renderPage();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Show details and actions' }))[0]);
    await user.click(await screen.findByRole('button', { name: /Send to pharmacy/ }));

    expect(await screen.findByText('Could not load pharmacies. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('does not exist');
  });

  it('shows a plain message when sending to the pharmacy fails', async () => {
    setPrescriptions([prescription()]);
    vi.mocked(listActivePharmacies).mockResolvedValue([{ id: 'pharmacy-1', name: 'QA Pharmacy', city: 'Dubai' }] as never);
    vi.mocked(assignPatientPrescriptionPharmacy).mockRejectedValue(new Error('new row violates row-level security policy'));
    renderPage();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Show details and actions' }))[0]);
    await user.click(await screen.findByRole('button', { name: /Send to pharmacy/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Select' }));

    expect(await screen.findByText('Could not send to the pharmacy. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('row-level security');
  });

  it('shows a plain message when the pharmacy chat cannot open', async () => {
    setPrescriptions([prescription({ pharmacyStatus: 'new', pharmacyName: 'QA Pharmacy', pharmacyOrganizationId: 'org-1' })]);
    vi.mocked(getPatientPrescriptionPharmacyContact).mockRejectedValue(new Error('JWT expired'));
    renderPage();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Show details and actions' }))[0]);
    await user.click(await screen.findByRole('button', { name: /Message pharmacy/ }));

    await waitFor(() =>
      expect(screen.getByText('Could not open pharmacy messaging. Please try again.')).toBeInTheDocument()
    );
    expect(document.body).not.toHaveTextContent('JWT expired');
  });

  it('shows a plain message when marking a dose taken fails', async () => {
    setPrescriptions([prescription()]);
    renderPage();
    const base = vi.mocked(supabase.from).getMockImplementation()!;
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      const builder = base(table) as unknown as Record<string, unknown>;
      if (table === 'medication_dose_logs') {
        builder.upsert = vi.fn(() => Promise.resolve({ data: null, error: Object.assign(new Error(RAW), { code: '42501' }) }));
      }
      return builder;
    }) as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: /Today's Schedule/i }));
    await user.click((await screen.findAllByRole('button', { name: /^Mark taken$/ }))[0]);

    const alert = await screen.findByText('Could not save that medication update.');
    expect(alert).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
  });

  it('shows a plain message when the taken-dose marks cannot load', async () => {
    setPrescriptions([prescription()]);
    renderPage({ medication_dose_logs: { data: null, error: { message: RAW } } });

    expect(await screen.findByText('Your medicine marks could not be loaded. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
  });
});

describe("Today's schedule: one mark per dose (QA-586, A-025)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientPrimaryInsurance).mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientDashboardAlert).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() });
  });

  it('marks the morning dose of a twice-daily medicine and leaves the evening dose open', async () => {
    const twice = prescription({
      items: [{ ...prescription().items[0], id: 'item-2x', medication_name: 'Metformin', frequency: 'Twice daily', instructions: null }],
    });
    setPrescriptions([twice]);
    const saved: Array<Record<string, unknown>> = [];
    renderPage({}, (table, builder) => {
      if (table === 'medication_dose_logs') {
        builder.upsert = vi.fn((row: Record<string, unknown>) => {
          saved.push(row);
          return Promise.resolve({ data: null, error: null });
        });
      }
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: /Today's Schedule/i }));
    const buttons = await screen.findAllByRole('button', { name: /^Mark taken$/ });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0]);

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ prescription_item_id: 'item-2x', dose_number: 1 });
    // the evening dose is still open
    expect(screen.getAllByRole('button', { name: /^Mark taken$/ })).toHaveLength(1);
  });
});

const reportedMed = {
  id: 'med-1',
  medication_name: 'Vitamin D',
  dosage: '1000 IU',
  frequency: 'Once daily',
  duration: null,
  instructions: null,
  is_current: true,
  review_status: 'pending_review',
};

describe('PatientPrescriptions reported medications errors (QA-549)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientPrimaryInsurance).mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientDashboardAlert).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() });
    setPrescriptions([]);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('says the list could not load instead of "none", and Try again loads it', async () => {
    renderPage({ patient_reported_medications: { data: null, error: { message: RAW } } });

    expect(await screen.findByText('Your reported medications could not be loaded. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText('No medications reported yet')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');

    mockPatientDatabase({ medication_dose_logs: [], patient_reported_medications: [reportedMed] });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/Vitamin D/)).toBeInTheDocument();
    expect(screen.queryByText('Your reported medications could not be loaded. Please try again.')).not.toBeInTheDocument();
  });

  it('keeps the add form open with a plain message when saving fails', async () => {
    renderPage({}, (table, builder) => {
      if (table === 'patient_reported_medications') {
        builder.insert = vi.fn(() => createSupabaseQueryBuilder({ data: null, error: { message: RAW } }));
      }
    });
    const user = userEvent.setup();

    await screen.findByText('No medications reported yet');
    await user.click(screen.getByRole('button', { name: /Add medication/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('e.g. Paracetamol'), 'Vitamin D');
    await user.click(within(dialog).getByRole('button', { name: 'Add medication' }));

    expect(await within(dialog).findByText('Could not add this medication. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
  });

  it('keeps the medicine in the list with a plain message when deleting fails', async () => {
    renderPage({ patient_reported_medications: [reportedMed] }, (table, builder) => {
      if (table === 'patient_reported_medications') {
        builder.update = vi.fn(() => createSupabaseQueryBuilder({ data: null, error: { message: RAW } }));
      }
    });
    const user = userEvent.setup();

    expect(await screen.findByText(/Vitamin D/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete medication' }));

    expect(await screen.findByText('Could not delete this medication. Please try again.')).toBeInTheDocument();
    expect(screen.getByText(/Vitamin D/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
  });
});

describe('PatientPrescriptions pharmacy picker country (QA-550)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientPrimaryInsurance).mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientDashboardAlert).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() });
    setPrescriptions([prescription()]);
    vi.mocked(listActivePharmacies).mockResolvedValue([
      { id: 'pharmacy-1', name: 'QA Pharmacy', city: 'Dubai' },
      { id: 'pharmacy-2', name: 'Second Pharmacy', city: null },
    ] as never);
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the country in English on the English page', async () => {
    await i18n.changeLanguage('en');
    renderPage();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Show details and actions' }))[0]);
    await user.click(await screen.findByRole('button', { name: /Send to pharmacy/ }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText('Dubai, UAE')).toBeInTheDocument();
    expect(within(dialog).getByText('UAE')).toBeInTheDocument();
  });

  it('shows the country in Arabic on the Arabic page', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'عرض التفاصيل والإجراءات' }))[0]);
    await user.click(await screen.findByRole('button', { name: /إرسال إلى الصيدلية/ }));
    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText('Dubai، الإمارات')).toBeInTheDocument();
    expect(within(dialog).getByText('الإمارات')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('UAE');
  });
});
