import { supabase } from '../../lib/supabase';

/** QA-606: sends one message to the order's own doctor; the database checks the lab and picks the doctor. */
export async function messageOrderDoctor(orderId: string, body: string): Promise<string> {
  const { data, error } = await supabase.rpc('lab_message_order_doctor', { p_lab_order_id: orderId, p_body: body });
  if (error) throw error;
  if (typeof data !== 'string' || !data) throw new Error('The message was not sent.');
  return data;
}

/** Plain messages for what the database refuses; the raw error goes to the console only. */
export const contactDoctorErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  const message = raw?.message ?? '';
  if (message.includes('no ordering doctor')) return 'lab.contactDoctor.noDoctor';
  if (message.includes('too long')) return 'lab.contactDoctor.tooLong';
  if (raw?.code === '42501' || message.includes('not a member of any lab')) return 'lab.contactDoctor.noPermission';
  return 'lab.contactDoctor.failed';
};
