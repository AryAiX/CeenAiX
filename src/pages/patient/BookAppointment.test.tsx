import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useBookableDoctors: vi.fn(),
    useSpecializations: vi.fn(),
    useDoctorBookingAvailability: vi.fn(),
    prefetchPatientAppointmentDetail: vi.fn(() => Promise.resolve()),
  };
});

import * as hooks from '../../hooks';
import { clearQueryCache } from '../../hooks/use-query';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { BOOKING_DRAFT_KEY } from '../../lib/booking-draft';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { BookAppointment } from './BookAppointment';

const Where = () => {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
};

/** What each table answers; every query is recorded so the test can check what was saved. */
type Answer = { data: unknown; error: unknown };
let answers: Record<string, Answer> = {};
let queries: { table: string; builder: ReturnType<typeof createSupabaseQueryBuilder> }[] = [];
let failNotices = false;
const insertsInto = (table: string) =>
  queries.filter((query) => query.table === table).flatMap((query) => query.builder.insert.mock.calls.map((call) => call[0]));

const renderBook = (path = '/patient/appointments/book') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/patient/appointments/book" element={<BookAppointment />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

const stamp = { created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' };
const specializations = [
  { id: 'spec-heart', slug: 'cardiology', name: 'Cardiology', category: 'medical', sort_order: 1, is_active: true, ...stamp },
  { id: 'spec-skin', slug: 'dermatology', name: 'Dermatology', category: 'medical', sort_order: 2, is_active: true, ...stamp },
];
const doctors = [
  {
    userId: 'doc-heart',
    fullName: 'Dr. Test Heart',
    specialty: 'Cardiology',
    specializationIds: ['spec-heart'],
    city: 'Dubai',
    address: 'Test Clinic JLT',
    bio: null,
    consultationFee: 300,
    activeAvailabilityCount: 7,
  },
  {
    userId: 'doc-skin',
    fullName: 'Dr. Test Skin',
    specialty: 'Dermatology',
    specializationIds: ['spec-skin'],
    city: 'Sharjah',
    address: null,
    bio: null,
    consultationFee: 250,
    activeAvailabilityCount: 7,
  },
];
// Open every day 09:00 to 17:00 in 30-minute visits, so there are free times whatever today is.
const availability = (doctorId: string | null) => ({
  doctorId,
  availabilities: doctorId
    ? Array.from({ length: 7 }, (_, day) => ({
        id: `av-${day}`,
        doctor_id: doctorId,
        facility_id: 'fac-1',
        day_of_week: day,
        start_time: '09:00:00',
        end_time: '17:00:00',
        slot_duration_minutes: 30,
        is_active: true,
        ...stamp,
      }))
    : [],
  blockedSlots: [],
  upcomingAppointments: [],
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 8, 0) });
  window.scrollTo = vi.fn() as never;
  await i18n.changeLanguage('en');
  clearQueryCache();
  window.sessionStorage.clear();
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' }, profile: { full_name: 'Test Patient' } } as never);
  vi.mocked(hooks.useBookableDoctors).mockReturnValue({ data: doctors, loading: false, error: null, refetch: vi.fn() } as never);
  vi.mocked(hooks.useSpecializations).mockReturnValue({ data: specializations, loading: false, error: null, refetch: vi.fn() } as never);
  vi.mocked(hooks.useDoctorBookingAvailability).mockImplementation(
    (doctorId) => ({ data: availability(doctorId ?? null), loading: false, error: null, refetch: vi.fn() }) as never
  );
  answers = {
    appointments: { data: { id: 'appt-new' }, error: null },
    appointment_pre_visit_assessments: { data: null, error: null },
    facility_staff: { data: null, error: null },
    notifications: { data: null, error: null },
  };
  queries = [];
  failNotices = false;
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table === 'notifications' && failNotices) throw new Error('notices are down');
    const builder = createSupabaseQueryBuilder((answers[table] ?? { data: [], error: null }) as never);
    queries.push({ table, builder });
    return builder;
  }) as never);
  vi.mocked(supabase.rpc).mockImplementation(((name: string) => {
    if (name === 'get_appointment_price_quote') {
      return Promise.resolve({ data: [{ facility_id: 'fac-1', amount: 300, currency: 'AED', source: 'clinic' }], error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(console.error).mockRestore();
  vi.clearAllMocks();
});


type User = ReturnType<typeof userEvent.setup>;
const heading = () => screen.getByRole('heading', { level: 1 });
const next = () => screen.getByRole('button', { name: 'Continue' });
// Thursday 24 December 2026, 09:00 on this computer's clock.
const SLOT_ISO = new Date(2026, 11, 24, 9, 0).toISOString();

const pickHeartDoctorAndTime = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /Heart/ }));
  await user.click(screen.getByRole('button', { name: 'See doctors' }));
  await user.click(screen.getByRole('button', { name: /Dr\. Test Heart/ }));
  await user.click(screen.getByRole('button', { name: 'Thursday, December 24' }));
  await user.click(screen.getByRole('button', { name: '9:00 AM' }));
  await user.click(next());
};

const reachReview = async (user: User) => {
  await pickHeartDoctorAndTime(user);
  await user.click(screen.getByRole('checkbox', { name: /Check-up/ }));
  await user.click(next());
  expect(heading()).toHaveTextContent('Check and confirm');
};

describe('Patient booking page (B-M11)', () => {
  it('books a visit in five steps, saves what the patient chose and opens the visit', async () => {
    const user = userEvent.setup();
    renderBook();

    expect(screen.getByText('Step 1 of 5')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('What kind of doctor?');
    await user.click(screen.getByRole('button', { name: /Heart/ }));
    await user.click(screen.getByRole('button', { name: 'See doctors' }));

    expect(heading()).toHaveTextContent('Choose a doctor');
    // Only doctors of the chosen specialty.
    expect(screen.getByRole('button', { name: /Dr\. Test Heart/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Dr\. Test Skin/ })).not.toBeInTheDocument();
    // Choosing a doctor goes straight on to the times.
    await user.click(screen.getByRole('button', { name: /Dr\. Test Heart/ }));

    expect(heading()).toHaveTextContent('Pick a day and time');
    await user.click(screen.getByRole('button', { name: 'Thursday, December 24' }));
    await user.click(screen.getByRole('button', { name: '9:00 AM' }));
    await user.click(screen.getByRole('button', { name: 'Video call' }));
    await user.click(next());

    expect(heading()).toHaveTextContent('Reason for your visit');
    await user.click(screen.getByRole('checkbox', { name: /New symptom/ }));
    await user.type(screen.getByRole('textbox'), 'Short of breath on stairs');
    await user.click(next());

    expect(heading()).toHaveTextContent('Check and confirm');
    expect(screen.getByText('Dr. Test Heart')).toBeInTheDocument();
    expect(screen.getByText(/Thursday, December 24/)).toBeInTheDocument();
    // The price is the one the database will save on the visit.
    expect(await within(screen.getByTestId('booking-price')).findByText(/300/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/appointments/appt-new?booked=1');
    expect(insertsInto('appointments')).toEqual([
      {
        patient_id: 'patient-1',
        doctor_id: 'doc-heart',
        facility_id: 'fac-1',
        type: 'virtual',
        status: 'scheduled',
        scheduled_at: SLOT_ISO,
        duration_minutes: 30,
        chief_complaint: 'New symptom',
        notes: 'Short of breath on stairs',
      },
    ]);
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith('get_appointment_price_quote', {
      p_doctor_id: 'doc-heart',
      p_type: 'virtual',
      p_reason: null,
      p_service_id: null,
    });
    // The patient gets a notice that opens the visit, and the booking in progress is cleared.
    expect(insertsInto('notifications')).toEqual([
      expect.objectContaining({ user_id: 'patient-1', type: 'appointment', action_url: '/patient/appointments/appt-new' }),
    ]);
    expect(window.sessionStorage.getItem(BOOKING_DRAFT_KEY)).toBeNull();
  });

  it('waits for each choice before Continue works', async () => {
    const user = userEvent.setup();
    renderBook();
    await user.click(screen.getByRole('button', { name: 'See all doctors' }));

    expect(next()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Dr\. Test Heart/ }));
    expect(heading()).toHaveTextContent('Pick a day and time');

    await user.click(screen.getByRole('button', { name: 'Thursday, December 24' }));
    expect(next()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '9:00 AM' }));
    await user.click(next());

    expect(next()).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Check-up/ }));
    expect(next()).toBeEnabled();
  });

  it('searches doctors by name, specialty or city', async () => {
    const user = userEvent.setup();
    renderBook();
    await user.click(screen.getByRole('button', { name: 'See all doctors' }));
    expect(screen.getByRole('button', { name: /Dr\. Test Heart/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dr\. Test Skin/ })).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'sharjah');
    expect(screen.queryByRole('button', { name: /Dr\. Test Heart/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Dr\. Test Skin/ })).toBeInTheDocument();
  });

  it('opens the pre-visit form first when the clinic has one', async () => {
    answers.appointment_pre_visit_assessments = { data: { id: 'pre-visit-1' }, error: null };
    const user = userEvent.setup();
    renderBook();
    await reachReview(user);
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/pre-visit/pre-visit-1');
  });

  it('shows a plain message when the visit could not be saved, and keeps the booking', async () => {
    answers.appointments = { data: null, error: { message: 'duplicate key value violates unique constraint "appointments_slot"' } };
    const user = userEvent.setup();
    renderBook();
    await reachReview(user);
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not book this appointment. Please try again.');
    expect(screen.queryByText(/duplicate key/)).not.toBeInTheDocument();
    expect(console.error).toHaveBeenCalled();
    expect(heading()).toHaveTextContent('Check and confirm');
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
    expect(JSON.parse(window.sessionStorage.getItem(BOOKING_DRAFT_KEY) ?? '{}')).toMatchObject({
      selectedDoctorId: 'doc-heart',
      selectedSlotIso: SLOT_ISO,
      chiefComplaint: 'Check-up',
    });
  });

  it('still opens the saved visit when the notices fail', async () => {
    failNotices = true;
    const user = userEvent.setup();
    renderBook();
    await reachReview(user);
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/appointments/appt-new?booked=1');
    expect(insertsInto('appointments')).toHaveLength(1);
  });

  it('comes back to the booking in progress after leaving the page', async () => {
    const user = userEvent.setup();
    const first = renderBook();
    await pickHeartDoctorAndTime(user);
    first.unmount();

    renderBook();
    expect(heading()).toHaveTextContent('Reason for your visit');
    await user.click(screen.getByRole('checkbox', { name: /Check-up/ }));
    await user.click(next());
    expect(screen.getByText('Dr. Test Heart')).toBeInTheDocument();
    expect(screen.getByText(/Thursday, December 24/)).toBeInTheDocument();
  });

  it('asks before throwing away a booking in progress', async () => {
    const user = userEvent.setup();
    renderBook();
    await pickHeartDoctorAndTime(user);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard booking?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByText('Discard booking?')).not.toBeInTheDocument();
    expect(heading()).toHaveTextContent('Reason for your visit');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/patient\/appointments$/);
    expect(window.sessionStorage.getItem(BOOKING_DRAFT_KEY)).toBeNull();
    expect(insertsInto('appointments')).toHaveLength(0);
  });

  it('starts at the time step with the doctor fixed when opened from a message', async () => {
    renderBook('/patient/appointments/book?doctor=doc-skin&source=message');

    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('Pick a day and time');
    expect(screen.getByText('Dr. Test Skin')).toBeInTheDocument();
    expect(screen.queryByText('Dr. Test Heart')).not.toBeInTheDocument();
  });

  it('moves a visit on one screen with the reschedule function', async () => {
    answers.appointments = {
      data: {
        id: 'appt-9',
        doctor_id: 'doc-heart',
        scheduled_at: new Date(2026, 11, 28, 10, 0).toISOString(),
        duration_minutes: 30,
        chief_complaint: 'Check-up',
        notes: null,
        status: 'scheduled',
      },
      error: null,
    };
    const user = userEvent.setup();
    renderBook('/patient/appointments/book?reschedule=appt-9');

    expect(await screen.findByText('Reschedule appointment')).toBeInTheDocument();
    expect(screen.queryByText(/Step \d of \d/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Thursday, December 24' }));
    await user.click(screen.getByRole('button', { name: '9:00 AM' }));
    await user.click(screen.getByRole('button', { name: 'Confirm reschedule' }));

    expect(await screen.findByTestId('where')).toHaveTextContent('/patient/appointments/appt-9?rescheduled=1');
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith('reschedule_patient_appointment', {
      p_appointment_id: 'appt-9',
      p_scheduled_at: SLOT_ISO,
      p_duration_minutes: 30,
      p_chief_complaint: 'Check-up',
      p_notes: '',
    });
    // A reschedule never makes a second visit.
    expect(insertsInto('appointments')).toHaveLength(0);
  });

  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderBook();

    expect(screen.getByText('الخطوة ١ من ٥')).toBeInTheDocument();
    expect(heading()).toHaveTextContent('ما نوع الطبيب؟');
    expect(screen.getByText('حجز موعد')).toBeInTheDocument();
  });
});
