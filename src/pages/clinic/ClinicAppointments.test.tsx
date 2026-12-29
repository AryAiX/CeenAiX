import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { installClinicRpc, type PatientFixture } from '../../test/clinic-rpc-mock';
import { createSupabaseQueryBuilder, type MockSupabaseQueryBuilder } from '../../test/supabase-mock';
import { mockScreen } from '../../test/phone-screen';
import { installClinicAppointmentsRpc, type ClinicVisitFixture } from '../../test/clinic-appointments-rpc-mock';
import ClinicAppointments from './ClinicAppointments';

vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

// QA-208: patient functions answered from rpcPatients; other functions return rpcResult
let rpcPatients: PatientFixture[] = [];
let rpcResult: unknown = { data: null, error: null };
// QA-598: the visit list and the figures come from clinic_list_appointments_page / clinic_appointment_summary
let rpcVisits: ClinicVisitFixture[] = [];
const setRpcResult = (value: unknown) => {
  rpcResult = value;
};
beforeEach(() => {
  rpcPatients = [];
  rpcResult = { data: null, error: null };
  rpcVisits = [];
  installClinicRpc(vi.mocked(supabase.rpc), () => rpcPatients, () => rpcResult);
  installClinicAppointmentsRpc(vi.mocked(supabase.rpc), () => rpcVisits, () => rpcPatients, () => ({ 'doctor-1': 'Cardiology' }));
});

const DOCTOR = { user_id: 'doctor-1', full_name: 'Dr Test Doctor', phone: null };
const PATIENT = { user_id: 'patient-1', full_name: 'Test Patient', phone: '+971500000000', emirates_id: '784199012345671' };

type Builder = MockSupabaseQueryBuilder<unknown>;

/** One mock builder per supabase.from() call, so we can see every query the page made. */
const setupSupabase = ({
  listAppointments = [] as unknown[],
  bookedThatDay = [] as unknown[],
  availability = [{ start_time: '09:00:00', end_time: '10:00:00', slot_duration_minutes: 30 }],
  staff = [{ doctor_user_id: 'doctor-1', consultation_fee: 300, invitation_status: 'accepted', is_active: true }] as unknown[],
  profiles = [DOCTOR, PATIENT] as unknown[],
} = {}) => {
  const calls: Record<string, Builder[]> = {};
  rpcPatients = profiles as PatientFixture[];
  rpcVisits = listAppointments as ClinicVisitFixture[];
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    let builder: Builder;
    if (table === 'clinic_portal_members') {
      builder = createSupabaseQueryBuilder({ data: { facility_id: 'facility-1' }, error: null });
    } else if (table === 'appointments') {
      // QA-598: the page no longer reads appointments directly; only the booking popup does (booked slots)
      builder = createSupabaseQueryBuilder({ data: bookedThatDay, error: null });
      builder.single = vi.fn(() => Promise.resolve({ data: { id: 'new-appt' }, error: null }));
    } else if (table === 'user_profiles') {
      builder = createSupabaseQueryBuilder({ data: profiles, error: null });
    } else if (table === 'doctor_profiles') {
      builder = createSupabaseQueryBuilder({ data: [{ user_id: 'doctor-1', specialization: 'Cardiology' }], error: null });
    } else if (table === 'facility_staff') {
      builder = createSupabaseQueryBuilder({ data: staff, error: null });
    } else if (table === 'doctor_availability') {
      builder = createSupabaseQueryBuilder({ data: availability, error: null });
    } else {
      builder = createSupabaseQueryBuilder({ data: [], error: null });
    }
    (calls[table] ??= []).push(builder);
    return builder;
  }) as never);
  return calls;
};

const openBookingForDate = async (dateKey: string) => {
  render(<ClinicAppointments />);
  await screen.findByText('Appointments');
  fireEvent.click(screen.getByRole('button', { name: /Book Appointment/ }));
  fireEvent.change(screen.getByLabelText("Patient's Emirates ID"), { target: { value: '784199012345671' } });
  fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
  await screen.findByTestId('walk-in-match');
  const dateInput = document.body.querySelector('input[type="date"]') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: dateKey } });
  return dateInput;
};

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'clinic-user-1' } } as never);
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(supabase.from).mockReset();
  vi.mocked(supabase.rpc).mockReset();
});

describe('ClinicAppointments clinic time (QA-189)', () => {
  it('lists a 09:00 Dubai visit as 09:00 under "Today", also just after midnight Dubai', async () => {
    vi.setSystemTime(new Date('2026-11-23T20:30:00Z')); // 00:30 Dubai, 24 Nov
    setupSupabase({
      listAppointments: [
        {
          id: 'appt-1',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          scheduled_at: '2026-11-24T05:00:00Z',
          status: 'scheduled',
          type: 'in_person',
          chief_complaint: 'Consultation',
          notes: null,
          duration_minutes: 30,
          created_at: '2026-11-23T10:00:00Z',
          updated_at: '2026-11-23T10:00:00Z',
        },
      ],
    });
    render(<ClinicAppointments />);
    const row = (await screen.findByText('Test Patient')).closest('tr') as HTMLElement;
    expect(within(row).getByText('09:00')).toBeInTheDocument();
    expect(within(row).getByText('Nov 24, 2026')).toBeInTheDocument();
  });

  it('saves a 09:00 booking as 05:00 UTC and checks booked visits in clinic time', async () => {
    vi.setSystemTime(new Date('2026-11-23T20:30:00Z')); // 00:30 Dubai, 24 Nov
    setRpcResult({ data: 'new-appt', error: null } as never);
    const calls = setupSupabase({
      // 09:30 Dubai is already booked
      bookedThatDay: [{ scheduled_at: '2026-11-24T05:30:00Z', duration_minutes: 30 }],
    });
    const dateInput = await openBookingForDate('2026-11-24');
    expect(dateInput.min).toBe('2026-11-24');

    const slot = await screen.findByRole('button', { name: '09:00' });
    expect(screen.queryByRole('button', { name: '09:30' })).not.toBeInTheDocument();

    // QA-598: the page itself no longer reads appointments, so the popup's slot check is the only query
    const slotQuery = calls.appointments[0];
    expect(slotQuery.gte).toHaveBeenCalledWith('scheduled_at', '2026-11-23T20:00:00.000Z');
    expect(slotQuery.lte).toHaveBeenCalledWith('scheduled_at', '2026-11-24T19:59:59.999Z');

    fireEvent.click(slot);
    const bookButtons = screen.getAllByRole('button', { name: /Book Appointment/ });
    fireEvent.click(bookButtons[bookButtons.length - 1]);

    // QA-191: booked through clinic_book_appointment (one transaction), not a direct insert
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith(
        'clinic_book_appointment',
        expect.objectContaining({ p_scheduled_at: '2026-11-24T05:00:00.000Z', p_doctor_id: 'doctor-1', p_patient_id: 'patient-1' })
      )
    );
  });

  it('does not offer slots that have already started today', async () => {
    vi.setSystemTime(new Date('2026-11-24T05:10:00Z')); // 09:10 Dubai
    setupSupabase();
    await openBookingForDate('2026-11-24');
    expect(await screen.findByRole('button', { name: '09:30' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '09:00' })).not.toBeInTheDocument();
  });
});

describe('ClinicAppointments status rules (QA-190)', () => {
  const visit = (id: string, scheduled_at: string, status: string) => ({
    id,
    patient_id: 'patient-1',
    doctor_id: 'doctor-1',
    scheduled_at,
    status,
    type: 'in_person',
    chief_complaint: `Visit ${id}`,
    notes: null,
    duration_minutes: 30,
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
  });

  // 08:00 Dubai on 24 Nov; all three visits are today (Dubai).
  const setupToday = () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    return setupSupabase({
      listAppointments: [
        visit('future', '2026-11-24T05:00:00Z', 'scheduled'), // 09:00, not started
        visit('started', '2026-11-24T03:00:00Z', 'confirmed'), // 07:00, start time passed
        visit('done', '2026-11-24T02:00:00Z', 'completed'), // 06:00, final
      ],
    });
  };
  const rowFor = async (id: string) => (await screen.findByText(`Visit ${id}`)).closest('tr') as HTMLElement;

  it('only offers the allowed actions and never Completed / In Progress', async () => {
    setupToday();
    render(<ClinicAppointments />);

    const future = await rowFor('future');
    expect(within(future).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(future).getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    expect(within(future).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(within(future).queryByRole('button', { name: 'No-show' })).not.toBeInTheDocument();

    const started = await rowFor('started');
    expect(within(started).getByRole('button', { name: 'No-show' })).toBeInTheDocument();
    expect(within(started).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(within(started).queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();

    const done = await rowFor('done');
    expect(within(done).queryByRole('button')).not.toBeInTheDocument();
    expect(within(done).queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('confirms through the database function, not a direct update', async () => {
    const calls = setupToday();
    setRpcResult({ data: 'confirmed', error: null } as never);
    render(<ClinicAppointments />);

    fireEvent.click(within(await rowFor('future')).getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('clinic_set_appointment_status', {
        p_appointment_id: 'future',
        p_status: 'confirmed',
        p_reason: null,
      })
    );
    expect((calls.appointments ?? []).some((builder) => builder.update.mock.calls.length > 0)).toBe(false);
    await waitFor(() => expect(within(screen.getByText('Visit future').closest('tr') as HTMLElement).getAllByText('Confirmed').length).toBeGreaterThan(0));
  });

  it('cancels with a reason and says the patient and doctor will be notified', async () => {
    setupToday();
    setRpcResult({ data: 'cancelled', error: null } as never);
    render(<ClinicAppointments />);

    fireEvent.click(within(await rowFor('future')).getByRole('button', { name: 'Cancel' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel appointment' });
    expect(within(dialog).getByText('The patient and the doctor will be notified.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Reason (optional)'), { target: { value: '  Doctor on leave  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel appointment' }));

    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('clinic_set_appointment_status', {
        p_appointment_id: 'future',
        p_status: 'cancelled',
        p_reason: 'Doctor on leave',
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows a plain message (not the database text) when the change is refused', async () => {
    setupToday();
    setRpcResult({
      data: null,
      error: { code: '22023', message: 'This status change is not allowed.' },
    } as never);
    render(<ClinicAppointments />);

    fireEvent.click(within(await rowFor('started')).getByRole('button', { name: 'No-show' }));

    expect(
      await screen.findByText('This change is no longer possible for this appointment. The list has been refreshed.')
    ).toBeInTheDocument();
    expect(screen.queryByText('This status change is not allowed.')).not.toBeInTheDocument();
  });
});

describe('ClinicAppointments doctor lists (QA-194)', () => {
  const visit = (id: string, doctorId: string) => ({
    id,
    patient_id: 'patient-1',
    doctor_id: doctorId,
    scheduled_at: '2026-11-24T05:00:00Z',
    status: 'scheduled',
    type: 'in_person',
    chief_complaint: `Visit ${id}`,
    notes: null,
    duration_minutes: 30,
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
  });
  const link = (doctorId: string, invitation_status: string) => ({
    doctor_user_id: doctorId,
    consultation_fee: 300,
    invitation_status,
    is_active: true,
  });

  it('only offers accepted / active doctors in the booking popup', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({
      staff: [link('doctor-1', 'accepted'), link('doctor-p', 'pending'), link('doctor-i', 'invited'), link('doctor-a', 'active')],
      profiles: [
        DOCTOR,
        PATIENT,
        { user_id: 'doctor-p', full_name: 'Dr Pending', phone: null },
        { user_id: 'doctor-i', full_name: 'Dr Invited', phone: null },
        { user_id: 'doctor-a', full_name: 'Dr Active', phone: null },
      ],
    });
    render(<ClinicAppointments />);
    await screen.findByText('Appointments');
    fireEvent.click(screen.getByRole('button', { name: /Book Appointment/ }));

    const doctorSelect = within(screen.getByRole('dialog')).getByLabelText('Doctor');
    const names = within(doctorSelect).getAllByRole('option').map((option) => option.textContent);
    expect(names).toEqual(['Dr Test Doctor', 'Dr Active']);
  });

  it('filters by doctor id, so two doctors with the same name are not mixed up', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({
      listAppointments: [visit('one', 'doctor-1'), visit('two', 'doctor-2')],
      staff: [link('doctor-1', 'accepted'), link('doctor-2', 'accepted')],
      profiles: [
        { user_id: 'doctor-1', full_name: 'Dr Same Name', phone: null },
        { user_id: 'doctor-2', full_name: 'Dr Same Name', phone: null },
        PATIENT,
      ],
    });
    render(<ClinicAppointments />);
    await screen.findByText('Visit one');
    expect(screen.getByText('Visit two')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('All doctors'), { target: { value: 'doctor-2' } });

    // QA-598: the database filters by the doctor's id
    await waitFor(() => expect(screen.queryByText('Visit one')).not.toBeInTheDocument());
    expect(screen.getByText('Visit two')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_list_appointments_page', expect.objectContaining({ p_doctor_id: 'doctor-2' }));
  });
});

describe('ClinicAppointments estimated prices (QA-195)', () => {
  const visit = (id: string, doctorId: string, extra: Record<string, unknown> = {}) => ({
    id,
    patient_id: 'patient-1',
    doctor_id: doctorId,
    scheduled_at: '2026-11-24T03:00:00Z', // 07:00 Dubai, today
    status: 'completed',
    type: 'in_person',
    chief_complaint: 'Consultation',
    notes: null,
    duration_minutes: 30,
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
    ...extra,
  });
  const plain = (value: string | null | undefined) => (value ?? '').replace(/\u00a0/g, ' ');
  const priceCell = async (id: string) => {
    const row = (await screen.findByText(`Patient ${id}`)).closest('tr') as HTMLElement;
    return plain(row.querySelectorAll('td')[4].textContent);
  };

  it('uses the fee for the kind of visit, keeps fees of doctors who left, and shows — when none is set', async () => {
    vi.setSystemTime(new Date('2026-11-24T08:00:00Z')); // 12:00 Dubai
    setupSupabase({
      listAppointments: [
        visit('consult', 'doctor-1', { patient_id: 'p-consult' }),
        visit('tele', 'doctor-1', { patient_id: 'p-tele', type: 'virtual', chief_complaint: 'Telemedicine' }),
        visit('follow', 'doctor-1', { patient_id: 'p-follow', chief_complaint: 'Follow-up Visit', status: 'scheduled' }),
        visit('left', 'doctor-left', { patient_id: 'p-left' }),
        visit('nofee', 'doctor-nofee', { patient_id: 'p-nofee' }),
      ],
      staff: [
        { doctor_user_id: 'doctor-1', consultation_fee: 300, telemedicine_fee: 250, follow_up_fee: 150, invitation_status: 'accepted', is_active: true },
        { doctor_user_id: 'doctor-left', consultation_fee: 400, invitation_status: 'removed', is_active: false },
        { doctor_user_id: 'doctor-nofee', consultation_fee: null, invitation_status: 'accepted', is_active: true },
      ],
      profiles: ['consult', 'tele', 'follow', 'left', 'nofee'].map((id) => ({ user_id: `p-${id}`, full_name: `Patient ${id}`, phone: null })),
    });
    render(<ClinicAppointments />);

    expect(await priceCell('consult')).toBe('AED 300');
    expect(await priceCell('tele')).toBe('AED 250');
    expect(await priceCell('follow')).toBe('AED 150');
    expect(await priceCell('left')).toBe('AED 400');
    expect(await priceCell('nofee')).toBe('—');
  });

  it('labels revenue as an estimate of completed visits today', async () => {
    vi.setSystemTime(new Date('2026-11-24T08:00:00Z'));
    setupSupabase({
      listAppointments: [
        visit('a', 'doctor-1', { patient_id: 'p-a' }),
        visit('b', 'doctor-1', { patient_id: 'p-b', type: 'virtual', chief_complaint: 'Telemedicine' }),
        visit('c', 'doctor-1', { patient_id: 'p-c', status: 'scheduled' }),
      ],
      staff: [{ doctor_user_id: 'doctor-1', consultation_fee: 300, telemedicine_fee: 250, invitation_status: 'accepted', is_active: true }],
      profiles: ['a', 'b', 'c'].map((id) => ({ user_id: `p-${id}`, full_name: `Patient ${id}`, phone: null })),
    });
    render(<ClinicAppointments />);

    const label = await screen.findByText('Est. revenue today (completed)');
    expect(plain(label.previousElementSibling?.textContent)).toBe('AED 550');
    expect(screen.getByText(/Prices and revenue are estimates from the clinic.s current fee list/)).toBeInTheDocument();
    expect(screen.getByText('Est. price')).toBeInTheDocument();
  });
});

describe('ClinicAppointments rescheduled badge (QA-196)', () => {
  it('does not call a visit "Rescheduled" just because it was changed later (e.g. confirmed)', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({
      listAppointments: [
        {
          id: 'confirmed-later',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          scheduled_at: '2026-11-24T05:00:00Z',
          status: 'confirmed',
          type: 'in_person',
          chief_complaint: 'Consultation',
          notes: null,
          duration_minutes: 30,
          created_at: '2026-11-20T10:00:00Z',
          updated_at: '2026-11-21T09:00:00Z', // confirmed a day after booking; time never changed
        },
      ],
    });
    render(<ClinicAppointments />);
    await screen.findByText('Test Patient');
    expect(screen.queryByText(/Rescheduled/)).not.toBeInTheDocument();
  });
});

describe('ClinicAppointments long lists (QA-197, QA-598)', () => {
  it('counts all 1,200 visits of today, shows real names, and loads them 50 at a time with Show more', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    const visits = Array.from({ length: 1200 }, (_, i) => ({
      id: `appt-${String(i).padStart(4, '0')}`,
      patient_id: `patient-${i % 300}`,
      doctor_id: 'doctor-1',
      scheduled_at: '2026-11-24T05:00:00Z',
      status: 'scheduled',
      type: 'in_person',
      chief_complaint: 'Consultation',
      notes: null,
      duration_minutes: 30,
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
    }));
    const people = [
      { user_id: 'doctor-1', full_name: 'Dr Test Doctor', phone: null },
      ...Array.from({ length: 300 }, (_, i) => ({ user_id: `patient-${i}`, full_name: `Patient Number ${i}`, phone: null })),
    ];
    setupSupabase({ listAppointments: visits, profiles: people });

    render(<ClinicAppointments />);

    expect(await screen.findByText('Showing 50 of 1200 visits')).toBeInTheDocument();
    expect(screen.getByText("Today's Total").previousElementSibling?.textContent).toBe('1200');
    expect(screen.getAllByRole('row')).toHaveLength(51); // header + 50
    expect(screen.queryByText('Unknown Patient')).not.toBeInTheDocument();
    expect(screen.getByText('Patient Number 0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show more (1150 left)' }));
    expect(await screen.findByText('Showing 100 of 1200 visits')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(101);
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_list_appointments_page', expect.objectContaining({ p_range: 'today', p_limit: 50, p_offset: 50 }));
    // the page never downloads the whole clinic history any more
    expect(vi.mocked(supabase.from).mock.calls.some(([table]) => table === 'appointments')).toBe(false);
  }, 20000);
});

describe('ClinicAppointments in Arabic (QA-198)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const followUp = {
    id: 'ar-visit',
    patient_id: 'patient-1',
    doctor_id: 'doctor-1',
    scheduled_at: '2026-11-24T05:00:00Z', // 09:00 Dubai
    status: 'confirmed',
    type: 'in_person',
    chief_complaint: 'Follow-up Visit',
    notes: null,
    duration_minutes: 30,
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
  };

  it('shows the page, table and actions in Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z')); // 08:00 Dubai
    setupSupabase({ listAppointments: [followUp] });
    render(<ClinicAppointments />);

    expect(await screen.findByRole('heading', { name: 'المواعيد' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حجز موعد' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'التاريخ والوقت' })).toBeInTheDocument();
    expect(screen.getByText('إجمالي اليوم').previousElementSibling?.textContent).toBe('١');

    const row = (await screen.findByText('Test Patient')).closest('tr') as HTMLElement;
    expect(within(row).getByText('٠٩:٠٠')).toBeInTheDocument();
    expect(within(row).getByText('زيارة متابعة')).toBeInTheDocument();
    expect(within(row).getByText('مؤكد')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
    expect(row.querySelectorAll('td')[4].textContent).toContain('٣٠٠');

    const english = ['Appointments', 'Book Appointment', 'Date & Time', "Today's Total", 'Confirmed', 'Follow-up Visit', 'Cancel', 'All'];
    for (const text of english) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
  });

  it('shows a plain Arabic message, not the database text, when loading fails', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(supabase.from).mockImplementation(((table: string) =>
      table === 'clinic_portal_members'
        ? createSupabaseQueryBuilder({ data: null, error: { code: '42P01', message: 'relation "x" does not exist' } })
        : createSupabaseQueryBuilder({ data: [], error: null })) as never);
    render(<ClinicAppointments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تحميل المواعيد. يُرجى المحاولة مرة أخرى.');
    expect(screen.queryByText(/relation/)).not.toBeInTheDocument();
  });

  it('books in Arabic: right-to-left popup, Arabic slot times, same saved time', async () => {
    await i18n.changeLanguage('ar');
    vi.setSystemTime(new Date('2026-11-23T08:00:00Z'));
    setRpcResult({ data: 'new-appt', error: null } as never);
    setupSupabase();
    render(<ClinicAppointments />);
    fireEvent.click(await screen.findByRole('button', { name: 'حجز موعد' }));

    const dialog = screen.getByRole('dialog', { name: 'حجز موعد' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
    fireEvent.change(within(dialog).getByLabelText('رقم الهوية الإماراتية للمريض'), { target: { value: '784199012345671' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'بحث' }));
    await within(dialog).findByTestId('walk-in-match');
    fireEvent.change(within(dialog).getByLabelText('التاريخ'), { target: { value: '2026-11-24' } });
    fireEvent.click(await within(dialog).findByRole('button', { name: '٠٩:٠٠' }));
    const bookButtons = within(dialog).getAllByRole('button', { name: 'حجز موعد' });
    fireEvent.click(bookButtons[bookButtons.length - 1]);

    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith(
        'clinic_book_appointment',
        expect.objectContaining({ p_scheduled_at: '2026-11-24T05:00:00.000Z', p_chief_complaint: 'Consultation' })
      )
    );
  });
});

describe('ClinicAppointments patient privacy (QA-208)', () => {
  it('reads patient names through clinic_patient_profiles, never from user_profiles directly', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    const calls = setupSupabase({
      listAppointments: [
        {
          id: 'p-visit', patient_id: 'patient-1', doctor_id: 'doctor-1', scheduled_at: '2026-11-24T05:00:00Z', status: 'scheduled',
          type: 'in_person', chief_complaint: 'Consultation', notes: null, duration_minutes: 30,
          created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z',
        },
      ],
    });
    render(<ClinicAppointments />);
    await screen.findByText('Test Patient');

    // QA-598: names come with each row from clinic_list_appointments_page (name and phone only, the
    // same fields as clinic_patient_profiles); patients are never looked up in user_profiles.
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_list_appointments_page', expect.objectContaining({ p_range: 'today' }));
    const askedProfileIds = (calls.user_profiles ?? []).flatMap((b) => b.in.mock.calls.flatMap(([, ids]) => ids as string[]));
    expect(askedProfileIds).not.toContain('patient-1');
  });
});

describe('ClinicAppointments on a phone (QA-249)', () => {
  let restore: () => void = () => undefined;
  afterEach(() => restore());

  it('shows a card per visit with its status, price and buttons, instead of a table cut off on the side', async () => {
    restore = mockScreen(true);
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({
      listAppointments: [
        { id: 'v1', patient_id: 'patient-1', doctor_id: 'doctor-1', scheduled_at: '2026-11-24T05:00:00Z', status: 'scheduled', type: 'in_person', chief_complaint: 'Consultation', notes: null, duration_minutes: 30, created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z' },
      ],
    });
    render(<ClinicAppointments />);
    const cards = await screen.findByTestId('clinic-appointment-cards');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const card = (await within(cards).findByText('Test Patient')).closest('li') as HTMLElement;
    expect(within(card).getByText('Scheduled')).toBeInTheDocument();
    expect(within(card).getByText('09:00')).toBeInTheDocument();
    expect(within(card).getByText(/300/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('keeps the table on wider screens', async () => {
    restore = mockScreen(false);
    setupSupabase();
    render(<ClinicAppointments />);
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByTestId('clinic-appointment-cards')).not.toBeInTheDocument();
  });
});

describe('ClinicAppointments rescheduled badge from the database (QA-596, B-C02)', () => {
  let restore: () => void = () => undefined;
  afterEach(async () => {
    restore();
    restore = () => undefined;
    await i18n.changeLanguage('en');
  });

  const moved = {
    id: 'moved-visit',
    patient_id: 'patient-1',
    doctor_id: 'doctor-1',
    scheduled_at: '2026-11-24T05:00:00Z', // 09:00 Dubai, 24 Nov
    status: 'scheduled',
    type: 'in_person',
    chief_complaint: 'Consultation',
    notes: null,
    duration_minutes: 30,
    created_at: '2026-11-20T10:00:00Z',
    updated_at: '2026-11-22T08:00:00Z',
    rescheduled_at: '2026-11-22T08:00:00Z',
    previous_scheduled_at: '2026-11-23T06:00:00Z', // was 10:00 Dubai, 23 Nov
  };
  const notMoved = { ...moved, id: 'kept-visit', patient_id: 'patient-2', rescheduled_at: null, previous_scheduled_at: null };
  const OTHER = { user_id: 'patient-2', full_name: 'Other Patient', phone: null, emirates_id: null };

  it('reads the reschedule record and shows "Rescheduled" with the old time only on the visit that moved', async () => {
    restore = mockScreen(false);
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    const calls = setupSupabase({ listAppointments: [moved, notMoved], profiles: [DOCTOR, PATIENT, OTHER] });
    render(<ClinicAppointments />);

    const row = (await screen.findByText('Test Patient')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Rescheduled')).toBeInTheDocument();
    expect(within(row).getByText('Moved from Nov 23, 2026 10:00')).toBeInTheDocument();

    const otherRow = screen.getByText('Other Patient').closest('tr') as HTMLElement;
    expect(within(otherRow).queryByText('Rescheduled')).not.toBeInTheDocument();
    expect(within(otherRow).queryByTestId('rescheduled-note')).not.toBeInTheDocument();

    expect(calls.appointments).toBeUndefined(); // QA-598: read through clinic_list_appointments_page
  });

  it('shows the badge on the phone card too', async () => {
    restore = mockScreen(true);
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({ listAppointments: [moved] });
    render(<ClinicAppointments />);

    const cards = await screen.findByTestId('clinic-appointment-cards');
    const card = (await within(cards).findByText('Test Patient')).closest('li') as HTMLElement;
    expect(within(card).getByText('Rescheduled')).toBeInTheDocument();
    expect(within(card).getByText('Moved from Nov 23, 2026 10:00')).toBeInTheDocument();
  });

  it('shows the badge and the old time in Arabic, with Arabic digits', async () => {
    restore = mockScreen(false);
    await i18n.changeLanguage('ar');
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({ listAppointments: [moved] });
    render(<ClinicAppointments />);

    const row = (await screen.findByText('Test Patient')).closest('tr') as HTMLElement;
    expect(within(row).getByText('أُعيدت جدولته')).toBeInTheDocument();
    const note = within(row).getByTestId('rescheduled-note');
    expect(note.textContent).toContain('نُقل من');
    expect(note.textContent).toContain('١٠:٠٠');
    expect(note.textContent).not.toMatch(/[0-9]/);
    expect(within(row).queryByText('Rescheduled')).not.toBeInTheDocument();
    expect(note.innerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-|text-(left|right)\b/);
  });
});

describe('ClinicAppointments filters run in the database (QA-598, B-C05)', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const visit = (id: string, scheduled_at: string, status: string, chief_complaint = 'Consultation') => ({
    id, patient_id: 'patient-1', doctor_id: 'doctor-1', scheduled_at, status, type: 'in_person', chief_complaint,
    notes: null, duration_minutes: 30, created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z',
  });
  const lastListCall = () =>
    [...vi.mocked(supabase.rpc).mock.calls].reverse().find(([name]) => name === 'clinic_list_appointments_page')?.[1] as Record<string, unknown>;

  it('sends the day, status and search (extra spaces removed) to the database and starts again at the first 50', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({
      listAppointments: [visit('today-1', '2026-11-24T05:00:00Z', 'scheduled'), visit('next-week', '2026-12-01T05:00:00Z', 'confirmed', 'Follow-up Visit')],
    });
    render(<ClinicAppointments />);
    await screen.findByText('Showing 1 of 1 visit');
    expect(lastListCall()).toMatchObject({ p_range: 'today', p_status: null, p_doctor_id: null, p_search: null, p_offset: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Upcoming' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ p_range: 'upcoming', p_offset: 0 }));
    expect(await screen.findByText('Follow-up Visit')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'confirmed' } });
    await waitFor(() => expect(lastListCall()).toMatchObject({ p_range: 'upcoming', p_status: 'confirmed' }));

    fireEvent.change(screen.getByLabelText('Search appointments'), { target: { value: '   test    patient  ' } });
    await waitFor(() => expect(lastListCall()).toMatchObject({ p_search: 'test patient', p_offset: 0 }));
  });

  it('finds visits by the reason shown in Arabic (the database gets the stored reasons that match)', async () => {
    await i18n.changeLanguage('ar');
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({ listAppointments: [visit('fu', '2026-11-24T05:00:00Z', 'scheduled', 'Follow-up Visit'), visit('c', '2026-11-24T06:00:00Z', 'scheduled')] });
    render(<ClinicAppointments />);
    await screen.findAllByText('زيارة متابعة');

    fireEvent.change(screen.getByLabelText(i18n.t('clinic.appointments.searchLabel')), { target: { value: 'زيارة متابعة' } });
    await waitFor(() => expect(lastListCall()).toMatchObject({ p_search: 'زيارة متابعة', p_reasons: ['Follow-up Visit'] }));
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(2));
    expect(screen.getByText('عرض ١ من زيارة واحدة')).toBeInTheDocument();
  });

  it('says when nothing matches and Reset brings the list back', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase({ listAppointments: [visit('today-1', '2026-11-24T05:00:00Z', 'scheduled')] });
    render(<ClinicAppointments />);
    await screen.findByText('Showing 1 of 1 visit');

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'no_show' } });
    expect(await screen.findByText('No visits match these filters.')).toBeInTheDocument();
    expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(await screen.findByText('Showing 1 of 1 visit')).toBeInTheDocument();
    expect(lastListCall()).toMatchObject({ p_status: null, p_search: null });
  });

  it('shows a plain message with Try again when the list cannot be read', async () => {
    vi.setSystemTime(new Date('2026-11-24T04:00:00Z'));
    setupSupabase();
    const fallback = vi.mocked(supabase.rpc).getMockImplementation()!;
    vi.mocked(supabase.rpc).mockImplementation(((name: string, args: Record<string, unknown>) =>
      name === 'clinic_list_appointments_page'
        ? Promise.resolve({ data: null, error: { code: '42501', message: 'Not authorized to read clinic appointments.' } })
        : fallback(name, args)) as never);
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<ClinicAppointments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load appointments');
    expect(screen.queryByText(/Not authorized/)).not.toBeInTheDocument();
    warn.mockRestore();
  });
});
