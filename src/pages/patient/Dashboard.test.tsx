import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { clearQueryCache } from '../../hooks/use-query';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientDashboard } from './Dashboard';

// The page talks to the (mocked) database through its real hooks, so every check waits for the data.

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

type Tables = Record<string, unknown[] | { data: unknown; error: unknown }>;

const NOW = new Date();
const inDays = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString();

const baseTables = (): Tables => ({
  appointments: [
    {
      id: 'appt-1',
      doctor_id: 'doctor-1',
      type: 'in_person',
      status: 'confirmed',
      scheduled_at: inDays(3),
    },
  ],
  user_profiles: [{ user_id: 'doctor-1', full_name: 'Dr Test Doctor', city: 'Dubai' }],
  doctor_profiles: [{ user_id: 'doctor-1', specialization: 'cardiology' }],
});

let tables: Tables = {};
let delayMs = 0;

const mockDatabase = () => {
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const entry = tables[table];
    const result = Array.isArray(entry) || entry === undefined ? { data: entry ?? [], error: null, count: 0 } : entry;
    if (!delayMs) return createSupabaseQueryBuilder(result as never);
    const delayed = new Promise((resolve) => setTimeout(() => resolve(result), delayMs));
    const builder = createSupabaseQueryBuilder(result as never);
    builder.then = delayed.then.bind(delayed) as never;
    builder.maybeSingle = vi.fn(() => delayed);
    builder.single = vi.fn(() => delayed);
    return builder;
  }) as never);
};

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <PatientDashboard />
    </MemoryRouter>
  );

describe('PatientDashboard', () => {
  beforeEach(async () => {
    clearQueryCache();
    tables = baseTables();
    delayMs = Number(process.env.DASHBOARD_TEST_DELAY_MS ?? 0);
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 'patient-1', email: 'patient@example.test' },
      profile: { full_name: 'Test Patient', first_name: 'Test', city: 'Sharjah' },
      patientProfile: null,
    } as never);
    mockDatabase();
    await i18n.changeLanguage('en');
  });

  afterEach(async () => {
    cleanup();
    vi.clearAllMocks();
    await i18n.changeLanguage('en');
  });

  describe('insurance line on the next appointment (QA-536)', () => {
    const nextAppointmentCard = async () => {
      renderDashboard();
      // The doctor is also in the care team below; the next-appointment card comes first.
      const [doctor] = await screen.findAllByText('Dr Test Doctor');
      return doctor.closest('div.xl\\:grid') as HTMLElement;
    };

    it('does not claim the visit is covered when a policy is active', async () => {
      tables.patient_insurance = [
        {
          insurance_plan_id: 'plan-1',
          policy_number: 'POL-1',
          member_id: 'MEM-1',
          valid_from: '2026-01-01',
          valid_until: '2099-12-31',
          is_primary: true,
          annual_limit_used: 0,
        },
      ];
      tables.insurance_plans = {
        data: { name: 'Gold', provider_company: 'Test Insurer', annual_limit: 10000, coverage_type: null, network_type: null },
        error: null,
      };
      const card = await nextAppointmentCard();
      expect(await within(card).findByText('Insurance on file: Test Insurer')).toBeInTheDocument();
      expect(screen.queryByText(/covered by insurance/i)).not.toBeInTheDocument();
    });

    it('says when no insurance is linked', async () => {
      const card = await nextAppointmentCard();
      expect(await within(card).findByText('No insurance linked')).toBeInTheDocument();
      expect(screen.queryByText(/coverage requires confirmation/i)).not.toBeInTheDocument();
    });

    it('says when the insurance has expired', async () => {
      tables.patient_insurance = [
        {
          insurance_plan_id: 'plan-1',
          policy_number: 'POL-1',
          member_id: 'MEM-1',
          valid_from: '2020-01-01',
          valid_until: '2021-12-31',
          is_primary: true,
          annual_limit_used: 0,
        },
      ];
      const card = await nextAppointmentCard();
      expect(await within(card).findByText('Insurance expired')).toBeInTheDocument();
    });

    it('uses translated text in Arabic', async () => {
      await i18n.changeLanguage('ar');
      const card = await nextAppointmentCard();
      expect(await within(card).findByText('لا يوجد تأمين مرتبط')).toBeInTheDocument();
      expect(screen.queryByText('يشمله التأمين')).not.toBeInTheDocument();
    });
  });
  describe('place and directions on the next appointment (QA-537)', () => {
    const nextAppointmentCard = async () => {
      renderDashboard();
      const [doctor] = await screen.findAllByText('Dr Test Doctor');
      return doctor.closest('div.xl\\:grid') as HTMLElement;
    };

    it("does not show the patient's own city as the visit place when the doctor's city is unknown", async () => {
      tables.user_profiles = [{ user_id: 'doctor-1', full_name: 'Dr Test Doctor', city: null }];
      const card = await nextAppointmentCard();
      expect(await within(card).findByText(/Clinic location to be confirmed/)).toBeInTheDocument();
      expect(within(card).queryByText(/Sharjah|Dubai, UAE/)).not.toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: 'Directions' })).not.toBeInTheDocument();
    });

    it("sends Directions to the doctor's city, not the patient's", async () => {
      const card = await nextAppointmentCard();
      expect(await within(card).findByText(/In-person · Dubai/)).toBeInTheDocument();
      await userEvent.click(await within(card).findByRole('button', { name: 'Directions' }));
      const sheet = await screen.findByRole('dialog');
      expect(within(sheet).getAllByText('Dubai').length).toBeGreaterThan(0);
      expect(within(sheet).queryByText(/Sharjah|Dubai, UAE/)).not.toBeInTheDocument();
    });

    it('shows no Directions for a video visit', async () => {
      tables.appointments = [
        { id: 'appt-1', doctor_id: 'doctor-1', type: 'virtual', status: 'confirmed', scheduled_at: inDays(3) },
      ];
      const card = await nextAppointmentCard();
      expect(await within(card).findByText(/Teleconsult|Video|Virtual/i)).toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: 'Directions' })).not.toBeInTheDocument();
    });
  });
  describe('plain error messages (QA-538)', () => {
    const RAW = 'permission denied for table appointments';
    let consoleError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      consoleError.mockRestore();
    });

    it('shows a plain load error with Try again, and the raw error only in the console', async () => {
      tables.appointments = { data: null, error: new Error(RAW) };
      renderDashboard();
      const alert = await screen.findByText('Your home page could not be loaded. Please try again.');
      expect(screen.queryByText(RAW)).not.toBeInTheDocument();
      expect(within(alert.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      await waitFor(() => expect(consoleError).toHaveBeenCalledWith(expect.anything(), RAW));
    });

    it('shows a plain translated error when Mark taken fails, without an unhandled error', async () => {
      await i18n.changeLanguage('ar');
      tables.prescriptions = [{ id: 'rx-1', status: 'active', prescribed_at: inDays(-10) }];
      tables.prescription_items = [
        {
          id: 'item-1',
          prescription_id: 'rx-1',
          medication_catalog_id: null,
          medication_name: 'Testmed',
          medication_name_ar: null,
          dosage: '5 mg',
          frequency: 'Once daily',
          duration: '30 days',
          frequency_code: null,
          duration_code: null,
          is_dispensed: false,
        },
      ];
      tables.medication_dose_logs = [];
      mockDatabase();
      const from = vi.mocked(supabase.from).getMockImplementation()!;
      vi.mocked(supabase.from).mockImplementation(((table: string) => {
        const builder = from(table) as unknown as Record<string, unknown>;
        if (table === 'medication_dose_logs') {
          builder.upsert = vi.fn(() =>
            Promise.resolve({ data: null, error: new Error(RAW) })
          );
        }
        return builder;
      }) as never);
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        renderDashboard();
        await userEvent.click(await screen.findByRole('button', { name: /سجّل التناول/ }));
        expect(await screen.findByText('تعذّر حفظ تناول الدواء. حاول مرة أخرى.')).toBeInTheDocument();
        expect(screen.queryByText(new RegExp(RAW))).not.toBeInTheDocument();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('keeps a twice-daily medicine open until the second dose is marked (QA-586)', async () => {
      await i18n.changeLanguage('en');
      tables.prescriptions = [{ id: 'rx-1', status: 'active', prescribed_at: inDays(-10) }];
      tables.prescription_items = [
        {
          id: 'item-2x',
          prescription_id: 'rx-1',
          medication_catalog_id: null,
          medication_name: 'Twicemed',
          medication_name_ar: null,
          dosage: '500 mg',
          frequency: 'Twice daily',
          duration: '30 days',
          frequency_code: null,
          duration_code: null,
          is_dispensed: false,
        },
      ];
      tables.medication_dose_logs = [];
      mockDatabase();
      const from = vi.mocked(supabase.from).getMockImplementation()!;
      const saved: Array<Record<string, unknown>> = [];
      vi.mocked(supabase.from).mockImplementation(((table: string) => {
        const builder = from(table) as unknown as Record<string, unknown>;
        if (table === 'medication_dose_logs') {
          builder.upsert = vi.fn((row: Record<string, unknown>) => {
            saved.push(row);
            return Promise.resolve({ data: null, error: null });
          });
        }
        return builder;
      }) as never);

      renderDashboard();
      await userEvent.click(await screen.findByRole('button', { name: /Mark dose 1 of 2/ }));
      // the first dose alone does not mark the day: the second dose is still open
      expect(await screen.findByRole('button', { name: /Mark dose 2 of 2/ })).toBeInTheDocument();
      expect(saved[0]).toMatchObject({ prescription_item_id: 'item-2x', dose_number: 1 });

      await userEvent.click(screen.getByRole('button', { name: /Mark dose 2 of 2/ }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /Mark dose/ })).not.toBeInTheDocument());
      expect(saved[1]).toMatchObject({ prescription_item_id: 'item-2x', dose_number: 2 });
    });
  });
  describe('HbA1c trend wording (QA-539)', () => {
    const hba1c = (id: string, value: string, daysAgo: number) => ({
      id,
      test_name: 'HbA1c',
      test_code: 'hba1c',
      result_value: value,
      result_unit: '%',
      is_abnormal: false,
      resulted_at: inDays(-daysAgo),
    });

    it('does not call an unchanged result "improving"', async () => {
      tables.lab_orders = [{ id: 'lab-1' }];
      tables.lab_order_items = [hba1c('h2', '6.2', 10), hba1c('h1', '6.2', 100)];
      renderDashboard();
      expect(await screen.findByText(/No change vs last/)).toBeInTheDocument();
      expect(screen.queryByText(/improving/i)).not.toBeInTheDocument();
    });

    it('still says improving when the result went down', async () => {
      tables.lab_orders = [{ id: 'lab-1' }];
      tables.lab_order_items = [hba1c('h2', '6.0', 10), hba1c('h1', '6.4', 100)];
      renderDashboard();
      expect(await screen.findByText(/improving versus the previous result/)).toBeInTheDocument();
      // A fall reads with a minus sign, not as a bare number.
      expect(screen.getByText(/−0\.4% vs last/)).toBeInTheDocument();
    });
  });
  describe('blood pressure pop-up (QA-540)', () => {
    const openPopup = async () => {
      renderDashboard();
      await userEvent.click(await screen.findByRole('button', { name: /Add reading/ }));
      return screen.findByRole('dialog', { name: 'Add blood pressure reading' });
    };

    it('is a named dialog with labelled fields and a labelled close button', async () => {
      const dialog = await openPopup();
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(within(dialog).getByLabelText('Systolic (mmHg)')).toHaveAttribute('type', 'number');
      expect(within(dialog).getByLabelText('Diastolic (mmHg)')).toHaveAttribute('type', 'number');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('closes with Escape', async () => {
      await openPopup();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });
  describe('Arabic layout (QA-541)', () => {
    const physicalClasses = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('[class]'))
        .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
        .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

    it('uses only logical (start / end) classes, so the page mirrors in Arabic', async () => {
      await i18n.changeLanguage('ar');
      tables.patient_insurance = [
        {
          insurance_plan_id: 'plan-1',
          policy_number: 'POL-1',
          member_id: 'MEM-1',
          valid_from: '2026-01-01',
          valid_until: '2099-12-31',
          is_primary: true,
          annual_limit_used: 0,
        },
      ];
      tables.insurance_plans = {
        data: { name: 'Gold', provider_company: 'Test Insurer', annual_limit: 10000, coverage_type: null, network_type: null },
        error: null,
      };
      const { container } = renderDashboard();
      expect(await screen.findByText('Gold')).toBeInTheDocument();
      expect(physicalClasses(container)).toEqual([]);
    });
  });
});
