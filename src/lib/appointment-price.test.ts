import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAppointmentPriceQuote, priceReasonForPatientBooking } from './appointment-price';

const clientWith = (result: unknown) => {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as SupabaseClient, rpc };
};

describe('appointment price quote (CLN-05)', () => {
  it('asks the database for the booking price and reads the numeric amount', async () => {
    const { client, rpc } = clientWith({
      data: [{ facility_id: 'f1', amount: '300.00', currency: 'AED', source: 'clinic_fee' }],
      error: null,
    });
    await expect(fetchAppointmentPriceQuote(client, { doctorId: 'd1', type: 'virtual' })).resolves.toEqual({
      facilityId: 'f1',
      amount: 300,
      currency: 'AED',
      source: 'clinic_fee',
    });
    expect(rpc).toHaveBeenCalledWith('get_appointment_price_quote', {
      p_doctor_id: 'd1',
      p_type: 'virtual',
      p_reason: null,
      p_service_id: null,
    });
  });

  it('keeps "no fee set" as null', async () => {
    const { client } = clientWith({ data: [{ facility_id: null, amount: null, currency: null, source: 'doctor_fee' }], error: null });
    await expect(fetchAppointmentPriceQuote(client, { doctorId: 'd1', type: 'in_person' })).resolves.toMatchObject({
      amount: null,
      facilityId: null,
      source: 'doctor_fee',
    });
  });

  it('throws the database error', async () => {
    const { client } = clientWith({ data: null, error: { code: '42501', message: 'x' } });
    await expect(fetchAppointmentPriceQuote(client, { doctorId: 'd1', type: 'in_person' })).rejects.toMatchObject({ code: '42501' });
  });

  it('only passes the follow-up reason, which is the one that changes the price', () => {
    expect(priceReasonForPatientBooking(' Follow-up Visit ')).toBe('Follow-up Visit');
    expect(priceReasonForPatientBooking('Chest pain')).toBeNull();
  });
});
