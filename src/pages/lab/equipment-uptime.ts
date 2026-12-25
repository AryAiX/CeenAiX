import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { usesArabicEasternNumerals } from '../../lib/i18n-ui';

// QA-627 / B-L05: uptime from logged status changes (Parnia, 24 Dec). The database keeps a log of
// every status change; lab_equipment_uptime works out the share of time online (or online with a
// warning) over the last 30 days, or since logging started if that is shorter.

export const UPTIME_DAYS = 30;

export interface LabEquipmentUptime {
  equipmentId: string;
  uptimePercent: number | null;
  trackedSince: string;
  trackedHours: number;
}

interface UptimeRow {
  equipment_id: string;
  uptime_percent: number | string | null;
  tracked_since: string;
  tracked_hours: number | string | null;
}

export async function loadLabEquipmentUptime(labId: string, days = UPTIME_DAYS): Promise<Map<string, LabEquipmentUptime>> {
  const { data, error } = await supabase.rpc('lab_equipment_uptime', { p_lab_id: labId, p_days: days });
  if (error) throw error;
  const map = new Map<string, LabEquipmentUptime>();
  ((data ?? []) as UptimeRow[]).forEach((row) => {
    map.set(row.equipment_id, {
      equipmentId: row.equipment_id,
      uptimePercent: row.uptime_percent == null ? null : Number(row.uptime_percent),
      trackedSince: row.tracked_since,
      trackedHours: Number(row.tracked_hours ?? 0),
    });
  });
  return map;
}

/** True when the log covers less than the whole period (logging started recently). */
export const isPartialPeriod = (uptime: LabEquipmentUptime, days = UPTIME_DAYS): boolean => uptime.trackedHours < days * 24 - 1;

/**
 * Loads the uptime of the lab's instruments, again when `refreshKey` changes (for example after a
 * status change). `null` while loading or when it could not be loaded.
 */
export const useLabEquipmentUptime = (labId: string | null | undefined, refreshKey: string) => {
  const [uptime, setUptime] = useState<Map<string, LabEquipmentUptime> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!labId) return;
    let active = true;
    loadLabEquipmentUptime(labId)
      .then((next) => {
        if (!active) return;
        setUptime(next);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [labId, refreshKey]);

  return { uptime, failed };
};

/** "97.5" in English, "٩٧٫٥" in Arabic (one decimal, as the database rounds it). */
export const formatUptimePercent = (percent: number, language: string): string =>
  usesArabicEasternNumerals(language)
    ? new Intl.NumberFormat('ar-AE', { numberingSystem: 'arab', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(percent)
    : percent.toFixed(1);
