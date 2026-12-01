import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../lib/supabase';
import { installClinicRpc, RECEPTION_CODE, type PatientFixture } from '../../test/clinic-rpc-mock';
import { createSupabaseQueryBuilder, type MockSupabaseQueryBuilder } from '../../test/supabase-mock';
import ClinicBookAppointmentModal from './ClinicBookAppointmentModal';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(() => Promise.resolve('data:image/png;base64,qr')) } }));

// QA-208: patient functions answered from rpcPatients; other functions return rpcResult
let rpcPatients: PatientFixture[] = [];
let rpcResult: unknown = { data: null, error: null };
const setRpcResult = (value: unknown) => {
  rpcResult = value;
};
beforeEach(() => {
  rpcPatients = [];
  rpcResult = { data: null, error: null };
  installClinicRpc(vi.mocked(supabase.rpc), () => rpcPatients, () => rpcResult);
});

const DOCTORS = [{ userId: 'doctor-1', name: 'Dr Test Doctor', specialty: 'Cardiology', consultationFee: 300 }];
const PATIENT = { userId: 'patient-1', fullName: 'Test Patient', phone: '+971500000000' };

const setupSupabase = () => {
  rpcPatients = [{ user_id: PATIENT.userId, full_name: PATIENT.fullName, phone: PATIENT.phone, emirates_id: '784199012345671' }];
  const calls: Record<string, MockSupabaseQueryBuilder<unknown>[]> = {};
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const data =
      table === 'doctor_availability'
        ? [{ start_time: '09:00:00', end_time: '10:00:00', slot_duration_minutes: 30 }]
        : table === 'user_profiles'
          ? [{ user_id: PATIENT.userId, full_name: PATIENT.fullName, phone: PATIENT.phone }]
          : [];
    const builder = createSupabaseQueryBuilder({ data, error: null });
    (calls[table] ??= []).push(builder);
    return builder;
  }) as never);
  return calls;
};

const pickSlot = async (time: string) => {
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-24' } });
  fireEvent.click(await screen.findByRole('button', { name: time }));
};
const lookUp = (emiratesId: string) => {
  fireEvent.change(screen.getByLabelText("Patient's Emirates ID"), { target: { value: emiratesId } });
  fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
};
const bookButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: /Book Appointment|Booking…/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-23T08:00:00Z')); // 12:00 Dubai, 23 Nov
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(supabase.from).mockReset();
  vi.mocked(supabase.rpc).mockReset();
});

describe('ClinicBookAppointmentModal (QA-191)', () => {
  it('books in one database call, stays open while saving, then reports the new appointment', async () => {
    const calls = setupSupabase();
    let finish: (value: unknown) => void = () => {};
    setRpcResult(new Promise((resolve) => { finish = resolve; }) as never);
    const onBooked = vi.fn();
    const onClose = vi.fn();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} fixedPatient={PATIENT} onClose={onClose} onBooked={onBooked} />);

    fireEvent.change(screen.getByLabelText('Appointment Type'), { target: { value: 'Telemedicine' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: '  bring reports  ' } });
    await pickSlot('09:30');
    fireEvent.click(bookButton());

    expect(await screen.findByRole('button', { name: /Booking…/ })).toBeDisabled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_book_appointment', {
      p_doctor_id: 'doctor-1',
      p_patient_id: 'patient-1',
      p_scheduled_at: '2026-11-24T05:30:00.000Z',
      p_type: 'virtual',
      p_chief_complaint: 'Telemedicine',
      p_notes: 'bring reports',
      p_service_id: null,
    });
    // no direct writes: no appointment insert, no separate notification insert
    expect(calls.notifications).toBeUndefined();
    expect((calls.appointments ?? []).every((b) => b.insert.mock.calls.length === 0)).toBe(true);

    finish({ data: 'appt-new', error: null });
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
    expect(onBooked.mock.calls[0][0]).toMatchObject({
      id: 'appt-new',
      scheduledAt: '2026-11-24T05:30:00.000Z',
      date: '2026-11-24',
      time: '09:30',
      patient: PATIENT,
      reason: 'Telemedicine',
      notes: 'bring reports',
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('when the slot was just taken: stays open, explains, and reloads the free slots', async () => {
    const calls = setupSupabase();
    setRpcResult({
      data: null,
      error: { code: '23P01', message: 'This time slot is already booked.' },
    } as never);
    const onBooked = vi.fn();
    const onClose = vi.fn();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} fixedPatient={PATIENT} onClose={onClose} onBooked={onBooked} />);

    await pickSlot('09:00');
    const slotQueriesBefore = calls.appointments.length;
    fireEvent.click(bookButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This time was just booked. The free slots have been refreshed; please choose another.'
    );
    expect(screen.queryByText('This time slot is already booked.')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onBooked).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(calls.appointments.length).toBe(slotQueriesBefore + 1));
    expect(screen.getByRole('button', { name: '09:00' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('lets staff find the patient by Emirates ID when none is fixed', async () => {
    setupSupabase();
    setRpcResult({ data: 'appt-new', error: null } as never);
    const onBooked = vi.fn();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} onClose={vi.fn()} onBooked={onBooked} />);

    fireEvent.click(bookButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Look up the patient by their Emirates ID first.');
    expect(supabase.rpc).not.toHaveBeenCalledWith('clinic_book_appointment', expect.anything());

    lookUp('784-1990-1234567-1');
    expect(await screen.findByTestId('walk-in-match')).toHaveTextContent('Test Patient');
    await pickSlot('09:00');
    fireEvent.click(bookButton());
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
    const booking = vi.mocked(supabase.rpc).mock.calls.find(([name]) => name === 'clinic_book_appointment')!;
    expect(booking[1]).toMatchObject({ p_patient_id: 'patient-1', p_scheduled_at: '2026-11-24T05:00:00.000Z' });
  });
});

describe('ClinicBookAppointmentModal Emirates ID lookup (QA-192)', () => {
  it('only accepts a full Emirates ID: names, mobiles and partial IDs are not searched', async () => {
    setupSupabase();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} onClose={vi.fn()} onBooked={vi.fn()} />);
    expect(screen.getByLabelText("Patient's Emirates ID")).toHaveAccessibleDescription(
      'Type the full Emirates ID from the card. Names, mobile numbers and partial IDs are not searched.'
    );

    for (const value of ['Test Patient', '+971500000000', '784-1990-12']) {
      lookUp(value);
      expect(await screen.findByText('Enter the full 15-digit Emirates ID (784-XXXX-XXXXXXX-X).')).toBeInTheDocument();
    }
    expect(supabase.rpc).not.toHaveBeenCalledWith('clinic_lookup_patient_by_emirates_id', expect.anything());
    expect(supabase.rpc).not.toHaveBeenCalledWith('clinic_search_patients', expect.anything());
  });

  it('shows only the birth year of the match and offers record access with a reception code', async () => {
    const calls = setupSupabase();
    rpcPatients = [{ ...rpcPatients[0], date_of_birth: '1990-04-12' }];
    render(<ClinicBookAppointmentModal doctors={DOCTORS} onClose={vi.fn()} onBooked={vi.fn()} />);

    lookUp('784199012345671');
    const match = await screen.findByTestId('walk-in-match');
    expect(match).toHaveTextContent('••/••/1990');
    expect(match).not.toHaveTextContent('04');
    expect(match).not.toHaveTextContent('+971500000000');
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_lookup_patient_by_emirates_id', { p_emirates_id: '784199012345671' });
    expect(calls.user_profiles).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Ask for record access' }));
    expect(await screen.findByTestId('reception-code')).toHaveTextContent(RECEPTION_CODE);
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_request_record_consent', { p_patient_id: 'patient-1' });
  });

  it('offers to register a provisional patient when nobody has the Emirates ID', async () => {
    setupSupabase();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} onClose={vi.fn()} onBooked={vi.fn()} />);
    lookUp('784-2000-7654321-9');
    expect(await screen.findByTestId('walk-in-register')).toHaveTextContent(
      'No patient has this Emirates ID. Register them as a provisional patient to book the visit.'
    );
  });

  it('does not show the lookup when booking from a patient card', () => {
    setupSupabase();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} fixedPatient={PATIENT} onClose={vi.fn()} onBooked={vi.fn()} />);
    expect(screen.queryByLabelText("Patient's Emirates ID")).not.toBeInTheDocument();
  });
});

describe('ClinicBookAppointmentModal with no bookable doctors (QA-194)', () => {
  it('says why and does not let staff press Book', () => {
    setupSupabase();
    render(<ClinicBookAppointmentModal doctors={[]} fixedPatient={PATIENT} onClose={vi.fn()} onBooked={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'No doctors can be booked yet. Doctors appear here once they have joined the clinic.'
    );
    expect(bookButton()).toBeDisabled();
  });
});

describe('ClinicBookAppointmentModal price (CLN-05)', () => {
  it('shows the price before booking and books the chosen service', async () => {
    const calls = setupSupabase();
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      const data =
        table === 'facility_services'
          ? [{ id: 'service-1', name_en: 'ECG', name_ar: 'تخطيط القلب', default_price: 450 }]
          : table === 'doctor_availability'
            ? [{ start_time: '09:00:00', end_time: '10:00:00', slot_duration_minutes: 30 }]
            : [];
      const builder = createSupabaseQueryBuilder({ data, error: null });
      (calls[table] ??= []).push(builder);
      return builder;
    }) as never);
    setRpcResult({ data: 'appt-new', error: null } as never);
    const onBooked = vi.fn();
    render(<ClinicBookAppointmentModal doctors={DOCTORS} fixedPatient={PATIENT} onClose={vi.fn()} onBooked={onBooked} />);

    await waitFor(() => expect(screen.getByTestId('clinic-book-price')).toHaveTextContent(/AED\s*300/));
    fireEvent.change(await screen.findByLabelText('Service (optional)'), { target: { value: 'service-1' } });
    await waitFor(() => expect(screen.getByTestId('clinic-book-price')).toHaveTextContent(/AED\s*450/));
    expect(supabase.rpc).toHaveBeenLastCalledWith('get_appointment_price_quote', {
      p_doctor_id: 'doctor-1',
      p_type: 'in_person',
      p_reason: 'Consultation',
      p_service_id: 'service-1',
    });

    await pickSlot('09:00');
    fireEvent.click(bookButton());
    await waitFor(() => expect(onBooked).toHaveBeenCalled());
    const booking = vi.mocked(supabase.rpc).mock.calls.find(([name]) => name === 'clinic_book_appointment')!;
    expect(booking[1]).toMatchObject({ p_service_id: 'service-1' });
    expect(onBooked.mock.calls[0][0]).toMatchObject({
      serviceId: 'service-1',
      price: { amount: 450, source: 'facility_service' },
    });
  });

  it('says when no fee is set instead of showing AED 0', async () => {
    setupSupabase();
    vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'get_appointment_price_quote'
          ? { data: [{ facility_id: 'facility-1', amount: null, currency: null, source: 'clinic_fee' }], error: null }
          : { data: null, error: null }
      )) as never);
    render(<ClinicBookAppointmentModal doctors={DOCTORS} fixedPatient={PATIENT} onClose={vi.fn()} onBooked={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('clinic-book-price')).toHaveTextContent('No fee set for this doctor'));
    expect(screen.getByTestId('clinic-book-price')).not.toHaveTextContent(/AED\s*0/);
  });
});
