import { cleanup, render, screen, within } from '@testing-library/react';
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
});
