import { supabase } from './supabase';

/**
 * Cancels a patient's own visit with the reason they picked (QA-064), then tells the doctor's clinic staff.
 * Shared by the Appointments list and the visit page (QA-545), so both save the reason and send the same notice.
 * The notice is best effort: a failure there never undoes or blocks the cancellation.
 * (The notice is still written from the browser, in English; moving it to the database is backlog item A-006.)
 */
export async function cancelPatientAppointment(params: {
  appointmentId: string;
  doctorId: string;
  doctorName: string | null;
  scheduledAt: string;
  reason: string;
}): Promise<{ error: unknown | null }> {
  const { error } = await supabase.rpc('cancel_patient_appointment_with_reason', {
    p_appointment_id: params.appointmentId,
    p_reason: params.reason,
  });
  if (error) return { error };

  try {
    const { data: staffData } = await supabase
      .from('facility_staff')
      .select('facility_id')
      .eq('doctor_user_id', params.doctorId)
      .eq('is_active', true)
      .eq('invitation_status', 'accepted')
      .maybeSingle();

    if (staffData?.facility_id) {
      const when = new Date(params.scheduledAt);
      const apptDateStr = when.toLocaleDateString('en-AE', { weekday: 'short', month: 'short', day: 'numeric' });
      const apptTimeStr = when.toLocaleTimeString('en-AE', { hour: '2-digit', minute: '2-digit', hour12: false });
      const { data: members } = await supabase
        .from('clinic_portal_members')
        .select('user_id')
        .eq('facility_id', staffData.facility_id)
        .eq('is_active', true);

      if (members && members.length > 0) {
        await supabase.from('notifications').insert(
          members.map((member: { user_id: string }) => ({
            user_id: member.user_id,
            type: 'appointment' as const,
            title: 'Appointment Cancelled',
            body: `A patient cancelled their appointment with ${params.doctorName ?? 'a doctor'} on ${apptDateStr} at ${apptTimeStr}.${
              params.reason.trim() !== '' ? ` Reason: ${params.reason}` : ''
            }`,
            action_url: '/clinic/appointments',
          }))
        );
      }
    }
  } catch (noticeError) {
    console.error('[cancelPatientAppointment] clinic notice failed:', noticeError);
  }

  return { error: null };
}
