import { useEffect, useState } from 'react';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone } from '../lib/i18n-ui';
import { supabase } from '../lib/supabase';

export interface UseMedicationLogsResult {
  /** QA-586: dose numbers (1, 2, ...) marked taken, by UAE date and medicine. */
  takenDosesByDate: Record<string, Record<string, Set<number>>>;
  /** Dose numbers marked taken for a medicine on a date (default: today, UAE day). */
  takenDoses: (prescriptionItemId: string, date?: string) => Set<number>;
  /** True when every dose of the day is marked (dosesPerDay from markableDosesPerDay). */
  isFullyTaken: (prescriptionItemId: string, dosesPerDay: number, date?: string) => boolean;
  loading: boolean;
  error: string | null;
  /** Marks one dose (1-based) of today as taken. */
  markTaken: (prescriptionItemId: string, doseNumber: number) => Promise<void>;
  clearError: () => void;
}

// QA-547: "today" is the UAE calendar day, not the UTC day, so a dose marked between midnight and 4 am counts for the right day.
const todayIsoDate = () => calendarDayKeyInTimeZone(new Date(), CLINIC_TIME_ZONE);

/** Last 7 dates, oldest first and ending today (UAE calendar day), as YYYY-MM-DD. */
export function lastSevenIsoDates(): string[] {
  const dates: string[] = [];
  const today = new Date(`${todayIsoDate()}T00:00:00Z`);
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setUTCDate(today.getUTCDate() - offset);
    dates.push(day.toISOString().split('T')[0]);
  }
  return dates;
}

/** QA-586: true when doses 1..dosesPerDay of a medicine are all marked on that date. */
export function allDosesMarked(
  takenDosesByDate: Record<string, Record<string, Set<number>>>,
  prescriptionItemId: string,
  dosesPerDay: number,
  date: string
): boolean {
  const marked = takenDosesByDate[date]?.[prescriptionItemId];
  if (!marked) return false;
  for (let dose = 1; dose <= Math.max(1, dosesPerDay); dose += 1) {
    if (!marked.has(dose)) return false;
  }
  return true;
}

/** Today's date key (UAE calendar day). */
export const todayMedicationDate = () => todayIsoDate();

export function useMedicationLogs(userId: string | null | undefined): UseMedicationLogsResult {
  const [takenDosesByDate, setTakenDosesByDate] = useState<Record<string, Record<string, Set<number>>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setTakenDosesByDate({});
      return;
    }

    let mounted = true;
    setLoading(true);
    setError(null);

    const loadLogs = async () => {
      // QA-586 (A-025): one row per dose, so a missed second dose of the day stays visible.
      const { data, error: fetchError } = await supabase
        .from('medication_dose_logs')
        .select('prescription_item_id, taken_date, dose_number')
        .eq('patient_id', userId)
        .gte('taken_date', lastSevenIsoDates()[0]);

      if (!mounted) return;
      if (fetchError) {
        setError(fetchError.message);
        setLoading(false);
        return;
      }

      const byDate: Record<string, Record<string, Set<number>>> = {};
      for (const row of (data ?? []) as Array<{ prescription_item_id: string; taken_date: string; dose_number: number }>) {
        const forDate = (byDate[row.taken_date] ??= {});
        (forDate[row.prescription_item_id] ??= new Set<number>()).add(row.dose_number);
      }
      setTakenDosesByDate(byDate);
      setLoading(false);
    };

    void loadLogs().catch((err: unknown) => {
      if (mounted) {
        setError(err instanceof Error ? err.message : 'Could not load medication logs.');
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
    };
  }, [userId]);

  const takenDoses = (prescriptionItemId: string, date: string = todayIsoDate()) =>
    takenDosesByDate[date]?.[prescriptionItemId] ?? new Set<number>();

  const isFullyTaken = (prescriptionItemId: string, dosesPerDay: number, date: string = todayIsoDate()) =>
    allDosesMarked(takenDosesByDate, prescriptionItemId, dosesPerDay, date);

  const markTaken = async (prescriptionItemId: string, doseNumber: number) => {
    if (!userId) return;
    setError(null);

    const today = todayIsoDate();
    const { error: upsertError } = await supabase.from('medication_dose_logs').upsert(
      {
        patient_id: userId,
        prescription_item_id: prescriptionItemId,
        taken_date: today,
        dose_number: doseNumber,
        taken_at: new Date().toISOString(),
      },
      { onConflict: 'patient_id,prescription_item_id,taken_date,dose_number' }
    );

    if (upsertError) {
      setError(upsertError.message);
      throw upsertError;
    }

    setTakenDosesByDate((prev) => {
      const forToday = { ...(prev[today] ?? {}) };
      forToday[prescriptionItemId] = new Set([...(forToday[prescriptionItemId] ?? []), doseNumber]);
      return { ...prev, [today]: forToday };
    });
  };

  return {
    takenDosesByDate,
    takenDoses,
    isFullyTaken,
    loading,
    error,
    markTaken,
    clearError: () => setError(null),
  };
}
