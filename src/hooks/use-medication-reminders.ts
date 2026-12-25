import { useEffect, useState } from 'react';
import {
  deleteMedicationReminder,
  loadMedicationReminders,
  reminderKey,
  saveMedicationReminder,
  syncPhoneReminders,
  type MedicationReminder,
} from '../lib/medication-reminders';

export interface MedicationRemindersState {
  reminders: Map<string, MedicationReminder>;
  loading: boolean;
  loadFailed: boolean;
  reload: () => void;
  /** Each change is saved first and shown only when the database accepted it. */
  save: (reminder: MedicationReminder) => Promise<void>;
  remove: (itemId: string, doseNumber: number) => Promise<void>;
}

/** QA-631: the patient's saved medicine reminders. After each change the phone app gets the new times. */
export function useMedicationReminders(patientId: string | undefined, language: string): MedicationRemindersState {
  const [reminders, setReminders] = useState<Map<string, MedicationReminder>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!patientId) return;
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    loadMedicationReminders(patientId)
      .then((rows) => {
        if (active) setReminders(new Map(rows.map((row) => [reminderKey(row.itemId, row.doseNumber), row])));
      })
      .catch((error: unknown) => {
        console.error('[PatientMedications] reminders failed to load:', error);
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [patientId, reloadKey]);

  const updatePhone = (id: string) =>
    syncPhoneReminders(id, language).catch((error: unknown) =>
      console.error('[PatientMedications] could not update this phone:', error)
    );

  return {
    reminders,
    loading,
    loadFailed,
    reload: () => setReloadKey((key) => key + 1),
    save: async (reminder) => {
      if (!patientId) return;
      await saveMedicationReminder(patientId, reminder);
      setReminders((current) => new Map(current).set(reminderKey(reminder.itemId, reminder.doseNumber), reminder));
      void updatePhone(patientId);
    },
    remove: async (itemId, doseNumber) => {
      if (!patientId) return;
      await deleteMedicationReminder(patientId, itemId, doseNumber);
      setReminders((current) => {
        const next = new Map(current);
        next.delete(reminderKey(itemId, doseNumber));
        return next;
      });
      void updatePhone(patientId);
    },
  };
}
