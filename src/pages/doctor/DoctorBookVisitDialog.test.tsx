import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { doctorBookingErrorKey } from '../../lib/doctor-booking';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import DoctorBookVisitDialog from './DoctorBookVisitDialog';

/**
 * QA-621 (B-D03): a doctor books a visit for one of their patients straight away, in one of their
 * own free times. The database refuses double booking and records who booked.
 */
const NOW = new Date('2026-12-24T05:00:00.000Z'); // 09:00 in Dubai, a Thursday

type RpcResult = { data: unknown; error: unknown };
let rpcResults: Record<string, RpcResult>;
let booked: { scheduled_at: string; duration_minutes: number }[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  booked = [{ scheduled_at: '2026-12-24T06:00:00.000Z', duration_minutes: 30 }]; // 10:00 Dubai
  rpcResults = {
    get_appointment_price_quote: { data: [{ facility_id: null, amount: 350, currency: 'AED', source: 'doctor_fee' }], error: null },
    doctor_book_appointment: { data: 'appt-new', error: null },
  };
  vi.mocked(supabase.rpc).mockImplementation(((name: string) => Promise.resolve(rpcResults[name])) as never);
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table === 'doctor_availability') {
      return createSupabaseQueryBuilder({ data: [{ start_time: '09:00', end_time: '12:00', slot_duration_minutes: 30 }], error: null });
    }
    if (table === 'blocked_slots') return createSupabaseQueryBuilder({ data: [{ start_time: '11:00', end_time: '11:30' }], error: null });
    return createSupabaseQueryBuilder({ data: booked, error: null });
  }) as never);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderDialog = (onBooked = vi.fn(), onClose = vi.fn()) => {
  render(<DoctorBookVisitDialog doctorId="doc-1" patientId="pat-1" patientName="Test Patient" onClose={onClose} onBooked={onBooked} />);
  return { onBooked, onClose, dialog: screen.getByRole('dialog', { name: 'Book a visit for Test Patient' }) };
};

const times = async (dialog: HTMLElement) =>
  within(await within(dialog).findByRole('radiogroup', { name: 'Time (Dubai)' })).getAllByRole('radio').map((radio) => radio.textContent);

describe('Doctor books a visit (QA-621, B-D03)', () => {
  it("offers only the doctor's free times (not started, booked or blocked) and the fee", async () => {
    const { dialog } = renderDialog();
    expect(await times(dialog)).toEqual(['09:30', '10:30', '11:30']);
    expect(supabase.from).toHaveBeenCalledWith('doctor_availability');
    expect(within(dialog).getByTestId('doctor-book-price')).toHaveTextContent(/350/);
    expect(within(dialog).getByRole('button', { name: 'Book visit' })).toBeDisabled();
  });

  it('books straight away and says the patient was notified', async () => {
    const { dialog, onBooked } = renderDialog();
    await times(dialog);
    fireEvent.click(within(dialog).getByRole('radio', { name: '10:30' }));
    fireEvent.change(within(dialog).getByLabelText('Visit type'), { target: { value: 'virtual' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Lab Results Review' } });
    fireEvent.change(within(dialog).getByLabelText('Note for the patient (optional)'), { target: { value: 'Bring your reports' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book visit' }));

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('doctor_book_appointment', {
        p_patient_id: 'pat-1',
        p_scheduled_at: '2026-12-24T06:30:00.000Z',
        p_type: 'virtual',
        p_chief_complaint: 'Lab Results Review',
        p_notes: 'Bring your reports',
      })
    );
    await vi.waitFor(() => expect(onBooked).toHaveBeenCalledWith(expect.stringMatching(/^Booked .*10:30.* for Test Patient\. They have been notified\.$/)));
  });

  it('reloads the times when the slot was just taken', async () => {
    rpcResults.doctor_book_appointment = { data: null, error: { code: '23P01', message: 'This time slot is already booked.' } };
    const { dialog, onBooked } = renderDialog();
    await times(dialog);
    fireEvent.click(within(dialog).getByRole('radio', { name: '09:30' }));
    booked = [...booked, { scheduled_at: '2026-12-24T05:30:00.000Z', duration_minutes: 30 }];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book visit' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This time was just booked. Choose another time.');
    await vi.waitFor(async () => expect(await times(dialog)).toEqual(['10:30', '11:30']));
    expect(onBooked).not.toHaveBeenCalled();
  });

  it('explains when the patient is not theirs', async () => {
    rpcResults.doctor_book_appointment = { data: null, error: { code: '42501', message: 'You can book only patients you already have a visit with.' } };
    const { dialog } = renderDialog();
    await times(dialog);
    fireEvent.click(within(dialog).getByRole('radio', { name: '09:30' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Book visit' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('You can book only patients you already have a visit with.');
  });

  it('says when there is no free time that day', async () => {
    booked = [];
    vi.mocked(supabase.from).mockImplementation((() => createSupabaseQueryBuilder({ data: [], error: null })) as never);
    const { dialog } = renderDialog();
    expect(await within(dialog).findByText(/No free times on this day/)).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<DoctorBookVisitDialog doctorId="doc-1" patientId="pat-1" patientName="مريض" onClose={vi.fn()} onBooked={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'حجز زيارة لـ مريض' });
    expect(within(dialog).getByRole('button', { name: 'حجز الزيارة' })).toBeDisabled();
    expect(dialog).toHaveAttribute('dir', 'rtl');
  });

  it('maps database refusals to plain messages', () => {
    expect(doctorBookingErrorKey({ code: '23P01' })).toBe('doctorBooking.errors.slotTaken');
    expect(doctorBookingErrorKey({ code: '22023' })).toBe('doctorBooking.errors.slotUnavailable');
    expect(doctorBookingErrorKey({ code: '42501' })).toBe('doctorBooking.errors.notYourPatient');
    expect(doctorBookingErrorKey(new Error('x'))).toBe('doctorBooking.errors.failed');
  });
});
