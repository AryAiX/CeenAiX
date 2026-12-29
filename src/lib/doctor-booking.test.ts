import { describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { doctorBookingErrorKey, isDoctorSlotGone, patientSlotTakenKey } from './doctor-booking';

describe('booking refusals (QA-621, B-D03)', () => {
  it('tells a patient plainly that their time was just taken (the database refuses double booking)', () => {
    const key = patientSlotTakenKey({ code: '23P01', message: 'This time slot is already booked.' });
    expect(key).toBe('doctorBooking.errors.slotTakenPatient');
    expect(i18n.t(key as string)).toBe('This time was just booked by someone else. Please choose another time.');
    expect(patientSlotTakenKey({ code: '42501' })).toBeNull();
    expect(patientSlotTakenKey(null)).toBeNull();
  });

  it('reloads the doctor slots only when the time is gone', () => {
    expect(isDoctorSlotGone({ code: '23P01' })).toBe(true);
    expect(isDoctorSlotGone({ code: '22023' })).toBe(true);
    expect(isDoctorSlotGone({ code: '42501' })).toBe(false);
    expect(doctorBookingErrorKey({ code: 'P0002' })).toBe('doctorBooking.errors.patientMissing');
  });
});
