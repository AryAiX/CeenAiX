import { supabase } from './supabase';
import { phoneCanRing, sendRemindersToPhone } from './phone-reminders';

/** One reminder the patient turned on. A dose without one has no reminder. */
export interface MedicationReminder {
  itemId: string;
  /** 1-based, the same dose number as medication_dose_logs. */
  doseNumber: number;
  /** "HH:MM", 24-hour, the time on the patient's phone. */
  time: string;
  paused: boolean;
}

interface ReminderRow {
  prescription_item_id: string;
  dose_number: number;
  remind_at: string;
  is_paused: boolean;
}

export const reminderKey = (itemId: string, doseNumber: number): string => `${itemId}:${doseNumber}`;

/** "HH:MM" for a real time of day, or null (an empty time field, or "25:00"). */
export const validReminderTime = (value: string): string | null =>
  /^(?:[01]\d|2[0-3]):[0-5]\d/.exec(value.trim())?.[0] ?? null;

export async function loadMedicationReminders(patientId: string): Promise<MedicationReminder[]> {
  const { data, error } = await supabase
    .from('medication_reminders')
    .select('prescription_item_id, dose_number, remind_at, is_paused')
    .eq('patient_id', patientId);
  if (error) throw error;
  return ((data ?? []) as ReminderRow[]).map((row) => ({
    itemId: row.prescription_item_id,
    doseNumber: row.dose_number,
    time: row.remind_at.slice(0, 5),
    paused: row.is_paused,
  }));
}

export async function saveMedicationReminder(patientId: string, reminder: MedicationReminder): Promise<void> {
  const { data, error } = await supabase
    .from('medication_reminders')
    .upsert(
      {
        patient_id: patientId,
        prescription_item_id: reminder.itemId,
        dose_number: reminder.doseNumber,
        remind_at: reminder.time,
        is_paused: reminder.paused,
      },
      { onConflict: 'patient_id,prescription_item_id,dose_number' }
    )
    .select('prescription_item_id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('reminder not saved (0 rows)');
}

export async function deleteMedicationReminder(patientId: string, itemId: string, doseNumber: number): Promise<void> {
  const { data, error } = await supabase
    .from('medication_reminders')
    .delete()
    .eq('patient_id', patientId)
    .eq('prescription_item_id', itemId)
    .eq('dose_number', doseNumber)
    .select('prescription_item_id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('reminder not deleted (0 rows)');
}

interface ActiveReminderRow {
  remind_at: string;
}

let latestSync = 0;

/**
 * Makes this phone ring at the saved times: reminders that are on, of medicines whose prescription is
 * still active. Does nothing in a browser. If the times can't be loaded the phone keeps the ones it
 * has, so a bad connection never silences a reminder.
 */
export async function syncPhoneReminders(patientId: string, language: string): Promise<void> {
  if (!phoneCanRing()) return;
  latestSync += 1;
  const sync = latestSync;
  const { data, error } = await supabase
    .from('medication_reminders')
    .select('remind_at, prescription_items!inner(prescriptions!inner(status, is_deleted))')
    .eq('patient_id', patientId)
    .eq('is_paused', false)
    .eq('prescription_items.prescriptions.status', 'active')
    .eq('prescription_items.prescriptions.is_deleted', false);
  if (error) throw error;
  // A newer change (or a sign-out) has already spoken to the phone.
  if (sync !== latestSync) return;
  const times = ((data ?? []) as unknown as ActiveReminderRow[]).map((row) => row.remind_at.slice(0, 5));
  sendRemindersToPhone([...new Set(times)].sort(), language);
}

/** Signing out turns this phone's reminders off: the next person to use it must not get them. */
export function clearPhoneReminders(): void {
  latestSync += 1;
  sendRemindersToPhone([], 'en');
}
