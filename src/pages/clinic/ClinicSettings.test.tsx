import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder, type MockSupabaseQueryBuilder } from '../../test/supabase-mock';
import ClinicSettings from './ClinicSettings';

vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), functions: { invoke: vi.fn() } } }));

const FACILITY = {
  name: 'QA Clinic',
  facility_type: 'clinic',
  license_number: 'DHA-12345',
  phone: '+971500000001',
  email: 'qa@clinic.test',
  address: 'Dubai',
  operating_hours: { mon: '08:00-20:00' },
  settings: { notifAppt: true, nabidh: true },
};

type NabidhOverviewFixture = Record<string, unknown>;

/** clinic_nabidh_overview for a clinic that never set NABIDH up. */
const nabidhOverview = (role = 'clinic_admin', patch: NabidhOverviewFixture = {}): NabidhOverviewFixture => ({
  facility_id: 'f1',
  is_admin: role === 'clinic_admin',
  can_manage: role === 'clinic_admin' || role === 'clinic_manager',
  settings: null,
  has_credentials: false,
  credentials_expiry: null,
  facility_license_number: 'DHA-12345',
  facility_license_expiry: '2027-03-31',
  counts: { queued: 0, blocked: 0, sent: 0, accepted: 0, failed: 0 },
  recent: [],
  ...patch,
});

const ENABLED_SETTINGS = {
  enabled: true,
  nabidh_facility_code: 'QA-CLINIC',
  alert_failed: true,
  alert_blocked: true,
  alert_unsent: true,
  unsent_after_hours: 48,
  alert_expiry: true,
};

const SUBMISSIONS = [
  {
    id: 's-blocked', appointment_id: 'a1', patient_name: 'Provisional Patient', status: 'blocked', blocked_reason: 'unverified_emirates_id',
    attempts: 0, max_attempts: 8, next_attempt_at: null, last_outcome: null, last_error: null, encounter_closed_at: '2026-11-30T08:00:00Z',
  },
  {
    id: 's-failed', appointment_id: 'a2', patient_name: 'Failed Patient', status: 'failed', blocked_reason: null,
    attempts: 8, max_attempts: 8, next_attempt_at: null, last_outcome: 'failed', last_error: 'NABIDH returned HTTP 503.', encounter_closed_at: '2026-11-29T08:00:00Z',
  },
  {
    id: 's-waiting', appointment_id: 'a3', patient_name: 'Waiting Patient', status: 'queued', blocked_reason: null,
    attempts: 0, max_attempts: 8, next_attempt_at: '2026-11-30T09:00:00Z', last_outcome: 'not_configured',
    last_error: 'NABIDH endpoint is not configured (NABIDH_BASE_URL is not set).', encounter_closed_at: '2026-11-28T08:00:00Z',
  },
  {
    id: 's-accepted', appointment_id: 'a4', patient_name: 'Accepted Patient', status: 'accepted', blocked_reason: null,
    attempts: 1, max_attempts: 8, next_attempt_at: null, last_outcome: 'accepted', last_error: null, encounter_closed_at: '2026-11-27T08:00:00Z',
  },
];

/** facilities: the first call loads the row; later calls (saves) are recorded. RPCs other than the overview succeed. */
const setup = (
  {
    role = 'clinic_admin',
    facility = FACILITY,
    saveResult = { data: [{ id: 'f1' }], error: null as unknown },
    nabidh = nabidhOverview(role),
  }: {
    role?: string;
    facility?: Record<string, unknown>;
    saveResult?: { data: unknown; error: unknown };
    nabidh?: NabidhOverviewFixture | null;
  } = {}
) => {
  const saves: MockSupabaseQueryBuilder<unknown>[] = [];
  let facilityCalls = 0;
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table === 'clinic_portal_members') return createSupabaseQueryBuilder({ data: { facility_id: 'f1', portal_role: role }, error: null });
    facilityCalls += 1;
    if (facilityCalls === 1) return createSupabaseQueryBuilder({ data: facility, error: null });
    const builder = createSupabaseQueryBuilder(saveResult);
    saves.push(builder);
    return builder;
  }) as never);
  vi.mocked(supabase.rpc).mockImplementation(((name: string) => {
    if (name !== 'clinic_nabidh_overview') return Promise.resolve({ data: null, error: null });
    return Promise.resolve(nabidh ? { data: nabidh, error: null } : { data: null, error: { message: 'boom' } });
  }) as never);
  vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { success: true }, error: null } as never);
  render(<ClinicSettings />);
  return saves;
};

const nabidhRpcCalls = (name: string) => vi.mocked(supabase.rpc).mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'clinic-1' } } as never);
});

afterEach(() => {
  vi.mocked(supabase.from).mockReset();
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(supabase.functions.invoke).mockReset();
});

describe('ClinicSettings protected clinic details (QA-230)', () => {
  it('shows the clinic type and DHA licence, but not as boxes the clinic can edit', async () => {
    setup();
    expect(await screen.findByTestId('clinic-license-value')).toHaveTextContent('DHA-12345');
    expect(screen.getByTestId('clinic-type-value')).toHaveTextContent('Clinic');
    expect(screen.queryByDisplayValue('DHA-12345')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('clinic')).not.toBeInTheDocument();
    expect(screen.getAllByText('Managed by CeenAiX. Contact CeenAiX support to change it.')).toHaveLength(2);
  });

  it('does not send the licence or the clinic type when saving clinic details', async () => {
    const saves = setup();
    await screen.findByTestId('clinic-license-value');
    fireEvent.change(screen.getByDisplayValue('+971500000001'), { target: { value: '+971500000002' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(saves).toHaveLength(1));
    const payload = saves[0].update.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ name: 'QA Clinic', phone: '+971500000002', email: 'qa@clinic.test', address: 'Dubai' });
    expect(payload).not.toHaveProperty('license_number');
    expect(payload).not.toHaveProperty('facility_type');
  });
});

describe('ClinicSettings without false claims (QA-231)', () => {
  it('does not say NABIDH sync is active, and says nothing is sent while NABIDH is not set up', async () => {
    setup();
    expect(await screen.findByTestId('nabidh-status')).toHaveTextContent('Not set up. Nothing is sent to NABIDH.');
    expect(screen.queryByText(/NABIDH sync is active/)).not.toBeInTheDocument();
    expect(screen.queryByText(/records are being submitted/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/connected/i)).not.toBeInTheDocument();
    for (const label of ['Appointment reminders', 'Payment confirmations', 'License expiry alerts', 'Enable NABIDH data sync']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Save Notifications|Save NABIDH Settings/ })).not.toBeInTheDocument();
  });

  it('says credentials are missing, not enabled, when NABIDH is on without credentials', async () => {
    setup({ nabidh: nabidhOverview('clinic_admin', { settings: ENABLED_SETTINGS }) });
    const status = await screen.findByTestId('nabidh-status');
    expect(status).toHaveAttribute('data-state', 'credentials_missing');
    expect(status).toHaveTextContent('Credentials missing. Completed visits wait in the queue and are not sent until NABIDH credentials are saved.');
    expect(screen.getByTestId('nabidh-credentials-status')).toHaveTextContent('No NABIDH credentials on file.');
  });

  it('never writes the old notification and NABIDH settings to the clinic record', async () => {
    const saves = setup();
    await screen.findByTestId('nabidh-status');
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    fireEvent.click(screen.getByRole('button', { name: /Save Hours/ }));
    fireEvent.click(screen.getByRole('button', { name: /Save NABIDH setup/ }));
    fireEvent.click(screen.getByRole('button', { name: /Save alert settings/ }));
    await waitFor(() => expect(saves).toHaveLength(2));
    await waitFor(() => expect(nabidhRpcCalls('clinic_update_nabidh_settings')).toHaveLength(2));
    for (const save of saves) {
      expect(save.update.mock.calls[0][0]).not.toHaveProperty('settings');
    }
  });
});

describe('ClinicSettings NABIDH section (QA-231)', () => {
  it('shows the real queue: counts, blocked patients, waiting and failed visits', async () => {
    setup({
      nabidh: nabidhOverview('clinic_admin', {
        settings: ENABLED_SETTINGS,
        has_credentials: true,
        credentials_expiry: '2027-06-30',
        counts: { queued: 1, blocked: 1, sent: 0, accepted: 1, failed: 1 },
        recent: SUBMISSIONS,
      }),
    });
    expect(await screen.findByTestId('nabidh-status')).toHaveAttribute('data-state', 'enabled');
    expect(screen.getByTestId('nabidh-credentials-status')).toHaveTextContent('Credentials on file. They expire on Jun 30, 2027.');
    expect(screen.getByTestId('nabidh-count-accepted')).toHaveTextContent('1');
    expect(screen.getByTestId('nabidh-count-sent')).toHaveTextContent('0');
    const rows = screen.getAllByTestId('nabidh-row');
    expect(rows[0]).toHaveTextContent('Provisional Patient');
    expect(rows[0]).toHaveTextContent('Blocked: Emirates ID not verified');
    expect(rows[1]).toHaveTextContent('Failed after 8 attempts');
    expect(rows[1]).toHaveTextContent('NABIDH returned HTTP 503.');
    expect(rows[2]).toHaveTextContent('Waiting: NABIDH connection not set up');
    expect(rows[3]).toHaveTextContent('Accepted by NABIDH');
    expect(screen.getAllByRole('button', { name: /^Retry/ })).toHaveLength(1);
  });

  it('retries a failed visit', async () => {
    setup({ nabidh: nabidhOverview('clinic_admin', { settings: ENABLED_SETTINGS, recent: SUBMISSIONS }) });
    fireEvent.click(await screen.findByRole('button', { name: "Retry sending Failed Patient's visit" }));
    expect(await screen.findByTestId('nabidh-queue-feedback')).toHaveTextContent('Queued to send again.');
    expect(nabidhRpcCalls('clinic_retry_nabidh_submission')).toEqual([['clinic_retry_nabidh_submission', { p_id: 's-failed' }]]);
  });

  it('needs a facility code before turning NABIDH on, then saves it', async () => {
    setup();
    await screen.findByTestId('nabidh-status');
    fireEvent.click(screen.getByLabelText('Queue completed visits for NABIDH'));
    fireEvent.click(screen.getByRole('button', { name: /Save NABIDH setup/ }));
    expect(await screen.findByText('Enter the NABIDH facility code before turning NABIDH on.')).toBeInTheDocument();
    expect(nabidhRpcCalls('clinic_update_nabidh_settings')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('NABIDH facility code'), { target: { value: ' QA-CLINIC ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save NABIDH setup/ }));
    expect(await screen.findByTestId('nabidh-setup-feedback')).toHaveTextContent('NABIDH setup saved.');
    expect(nabidhRpcCalls('clinic_update_nabidh_settings')[0][1]).toEqual({
      p_enabled: true,
      p_nabidh_facility_code: 'QA-CLINIC',
      p_alert_failed: true,
      p_alert_blocked: true,
      p_alert_unsent: true,
      p_alert_expiry: true,
      p_unsent_after_hours: 48,
    });
  });

  it('has the four alerts on and 48 hours by default, and checks the hours', async () => {
    setup();
    await screen.findByTestId('nabidh-status');
    for (const label of ['Failed submissions', 'Visits blocked by an unverified Emirates ID', 'Visits not sent in time', 'DHA licence or NABIDH credentials expiring']) {
      expect(screen.getByLabelText(label)).toBeChecked();
    }
    expect(screen.getByLabelText('Hours before a visit counts as not sent')).toHaveValue(48);

    fireEvent.change(screen.getByLabelText('Hours before a visit counts as not sent'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /Save alert settings/ }));
    expect(await screen.findByText('Enter a number of hours from 1 to 720.')).toBeInTheDocument();
    expect(nabidhRpcCalls('clinic_update_nabidh_settings')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('Hours before a visit counts as not sent'), { target: { value: '24' } });
    fireEvent.click(screen.getByLabelText('Failed submissions'));
    fireEvent.click(screen.getByRole('button', { name: /Save alert settings/ }));
    expect(await screen.findByTestId('nabidh-alerts-feedback')).toHaveTextContent('Alert settings saved.');
    expect(nabidhRpcCalls('clinic_update_nabidh_settings')[0][1]).toMatchObject({ p_alert_failed: false, p_unsent_after_hours: 24, p_enabled: false });
  });

  it('sends credentials to the edge function, then clears the secret', async () => {
    setup();
    await screen.findByTestId('nabidh-status');
    fireEvent.click(screen.getByRole('button', { name: /Save credentials/ }));
    expect(await screen.findByText('Enter the client ID.')).toBeInTheDocument();
    expect(screen.getByText('Enter the client secret.')).toBeInTheDocument();
    expect(supabase.functions.invoke).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'client-a' } });
    fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: 's3cret' } });
    fireEvent.change(screen.getByLabelText('Credentials expiry date'), { target: { value: '2099-12-31' } });
    expect(screen.getByLabelText('Client secret')).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /Save credentials/ }));

    expect(await screen.findByTestId('nabidh-credentials-feedback')).toHaveTextContent('NABIDH credentials saved.');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('nabidh-credentials', {
      body: { client_id: 'client-a', client_secret: 's3cret', expiry: '2099-12-31' },
    });
    expect(screen.getByLabelText('Client secret')).toHaveValue('');
  });

  it('does not say the credentials were saved when the edge function refuses them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    setup();
    await screen.findByTestId('nabidh-status');
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: null, error: new Error('403') } as never);
    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'client-a' } });
    fireEvent.change(screen.getByLabelText('Client secret'), { target: { value: 's3cret' } });
    fireEvent.change(screen.getByLabelText('Credentials expiry date'), { target: { value: '2099-12-31' } });
    fireEvent.click(screen.getByRole('button', { name: /Save credentials/ }));
    expect(await screen.findByTestId('nabidh-credentials-feedback')).toHaveTextContent('Could not save the credentials. Check them and try again.');
    expect(screen.getByTestId('nabidh-credentials-status')).toHaveTextContent('No NABIDH credentials on file.');
  });

  it('is read-only for a clinic manager, who can still retry a failed visit', async () => {
    setup({ role: 'clinic_manager', nabidh: nabidhOverview('clinic_manager', { settings: ENABLED_SETTINGS, recent: SUBMISSIONS }) });
    expect(await screen.findByTestId('nabidh-read-only')).toHaveTextContent('Only the clinic admin can change NABIDH settings.');
    expect(screen.getByLabelText('Queue completed visits for NABIDH')).toBeDisabled();
    expect(screen.getByLabelText('NABIDH facility code')).toBeDisabled();
    expect(screen.getByLabelText('Failed submissions')).toBeDisabled();
    expect(screen.queryByLabelText('Client secret')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Retry sending Failed Patient's visit" })).toBeInTheDocument();
  });

  it('does not offer retry to a receptionist', async () => {
    setup({ role: 'clinic_receptionist', nabidh: nabidhOverview('clinic_receptionist', { settings: ENABLED_SETTINGS, recent: SUBMISSIONS }) });
    await screen.findByTestId('nabidh-recent');
    expect(screen.queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument();
  });

  it('shows a plain error with a retry button when the status cannot load', async () => {
    setup({ nabidh: null });
    expect(await screen.findByTestId('nabidh-error')).toHaveTextContent('Could not load NABIDH status. Please try again.');
    expect(screen.queryByText('boom')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nabidh-status')).not.toBeInTheDocument();
  });

  it('shows the NABIDH section in Arabic', async () => {
    await i18n.changeLanguage('ar');
    try {
      setup({ nabidh: nabidhOverview('clinic_admin', { settings: ENABLED_SETTINGS, recent: SUBMISSIONS }) });
      expect(await screen.findByRole('heading', { name: 'الإرسال إلى نبض (NABIDH)' })).toBeInTheDocument();
      expect(screen.getByTestId('nabidh-status')).toHaveTextContent('بيانات الاعتماد غير موجودة');
      expect(screen.getAllByTestId('nabidh-row')[0]).toHaveTextContent('متوقفة: لم يتم التحقق من الهوية الإماراتية');
      expect(screen.getByLabelText('رمز المنشأة في نبض')).toHaveAttribute('dir', 'ltr');
      for (const english of ['NABIDH submissions', 'Blocked: Emirates ID not verified', 'Save NABIDH setup', 'Alerts']) {
        expect(screen.queryByText(english)).not.toBeInTheDocument();
      }
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});

describe('ClinicSettings saving (QA-232)', () => {
  it('refuses an empty name and a bad email, with a message under each field, and saves nothing', async () => {
    const saves = setup();
    await screen.findByTestId('clinic-license-value');
    fireEvent.change(screen.getByLabelText('Clinic Name'), { target: { value: ' ' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));

    expect(await screen.findByText('Enter the clinic name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address, such as info@clinic.ae.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(saves).toHaveLength(0);
  });

  it('refuses a closing time before the opening time', async () => {
    const saves = setup();
    await screen.findByTestId('clinic-license-value');
    fireEvent.change(screen.getByLabelText('Closing Time'), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Hours/ }));

    expect(await screen.findByText('The closing time must be after the opening time.')).toBeInTheDocument();
    expect(saves).toHaveLength(0);
  });

  it('refuses saving with no working day', async () => {
    const saves = setup({ facility: { ...FACILITY, operating_hours: { mon: '08:00-20:00' } } });
    await screen.findByTestId('clinic-license-value');
    fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
    fireEvent.click(screen.getByRole('button', { name: /Save Hours/ }));
    expect(await screen.findByText('Choose at least one working day.')).toBeInTheDocument();
    expect(saves).toHaveLength(0);
  });

  it('shows the saved message next to the button that was pressed', async () => {
    setup();
    await screen.findByTestId('clinic-license-value');
    fireEvent.click(screen.getByRole('button', { name: /Save Hours/ }));
    expect(await screen.findByTestId('settings-hours-feedback')).toHaveTextContent('Working hours saved.');
    expect(screen.queryByTestId('settings-info-feedback')).not.toBeInTheDocument();
  });

  it('does not say "saved" when the database changed nothing', async () => {
    setup({ saveResult: { data: [], error: null } });
    await screen.findByTestId('clinic-license-value');
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    expect(await screen.findByTestId('settings-info-feedback')).toHaveTextContent('Only the clinic admin can change these settings.');
    expect(screen.queryByText(/saved/i)).not.toBeInTheDocument();
  });

  it('shows a plain message, not the database text, when saving fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    setup({ saveResult: { data: null, error: { code: '23502', message: 'null value in column "address" violates not-null constraint' } } });
    await screen.findByTestId('clinic-license-value');
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save. Please try again.');
    expect(screen.queryByText(/not-null/)).not.toBeInTheDocument();
  });

  it('shows the page read-only to a clinic manager, who cannot save', async () => {
    setup({ role: 'clinic_manager' });
    expect(await screen.findByTestId('settings-read-only')).toHaveTextContent('Only the clinic admin can change these settings.');
    expect(screen.getByLabelText('Clinic Name')).toBeDisabled();
    expect(screen.getByLabelText('Opening Time')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
  });

  it('reads the most common saved hours, not just the first day\'s', async () => {
    setup({ facility: { ...FACILITY, operating_hours: { mon: '09:00-13:00', tue: '08:00-20:00', wed: '08:00-20:00' } } });
    await screen.findByTestId('clinic-license-value');
    expect(screen.getByLabelText('Opening Time')).toHaveValue('08:00');
    expect(screen.getByLabelText('Closing Time')).toHaveValue('20:00');
    expect(screen.getByTestId('settings-mixed-hours')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thu' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('ClinicSettings in Arabic and layout (QA-233)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the page in Arabic, right to left, with Arabic day names', async () => {
    await i18n.changeLanguage('ar');
    setup();
    expect(await screen.findByRole('heading', { name: 'الإعدادات' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'معلومات العيادة' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'ساعات العمل' })).toBeInTheDocument();
    expect(screen.getByLabelText('اسم العيادة')).toHaveValue('QA Clinic');
    expect(screen.getByLabelText('وقت الافتتاح')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('clinic-type-value')).toHaveTextContent('عيادة');
    const days = screen.getByRole('group', { name: 'أيام العمل' });
    expect(days).toHaveTextContent('إثنين');
    expect(screen.getByRole('button', { name: /حفظ التغييرات/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'الإعدادات' }).closest('[dir]')).toHaveAttribute('dir', 'rtl');
    for (const english of ['Settings', 'Clinic Information', 'Working Hours', 'Clinic Name', 'Save Changes', 'Save Hours', 'Mon']) {
      expect(screen.queryByText(english)).not.toBeInTheDocument();
    }
  });

  it('keeps email and phone left to right and stacks the fields on small screens', async () => {
    setup();
    await screen.findByTestId('clinic-license-value');
    expect(screen.getByLabelText('Email')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByLabelText('Phone')).toHaveAttribute('dir', 'ltr');
    const grid = screen.getByLabelText('Clinic Name').closest('div.grid') as HTMLElement;
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).toContain('sm:grid-cols-2');
  });
});

describe('ClinicSettings layout (QA-246)', () => {
  it('uses the full width on desktop, with the two cards side by side', async () => {
    setup();
    const page = await screen.findByTestId('settings-page');
    expect(page.className).not.toContain('max-w-3xl');
    expect(page).toHaveClass('grid', 'xl:grid-cols-2');
    expect(await screen.findByTestId('settings-nabidh')).toHaveClass('xl:col-span-2');
  });
});
