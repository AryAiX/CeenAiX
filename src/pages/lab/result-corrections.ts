import type { LabResultFlag } from '../../hooks';
import { supabase } from '../../lib/supabase';

/**
 * QA-619 (Q9, B-L03): correcting a released result (manager decision, 24 Dec 2026). A correction
 * is a new version marked "corrected" with when, who, the reason and their licence number; the
 * original stays and can be read. Only a lab supervisor may correct (the database checks it).
 */
export const LAB_SUPERVISOR_ROLES = [
  'supervisor',
  'lab_supervisor',
  'lab supervisor',
  'pathologist',
  'director',
  'lab_director',
  'lab director',
  'manager',
  'lab_manager',
  'lab manager',
] as const;

/** Same rule as lab_current_user_is_supervisor in the database. */
export const isLabSupervisorRole = (roleLabel: string | null | undefined): boolean =>
  (LAB_SUPERVISOR_ROLES as readonly string[]).includes((roleLabel ?? '').trim().toLowerCase());

export const CORRECTION_REASON_MAX = 500;
export const CORRECTION_LICENCE_MAX = 50;

export interface LabResultCorrectionInput {
  itemId: string;
  resultValue: string;
  resultUnit: string | null;
  flag: LabResultFlag | null;
  reason: string;
  licenceNumber: string;
}

export async function correctLabResult(input: LabResultCorrectionInput): Promise<void> {
  const { error } = await supabase.rpc('lab_correct_result', {
    p_item_id: input.itemId,
    p_result_value: input.resultValue.trim(),
    p_result_unit: input.resultUnit?.trim() || null,
    p_flag: input.flag,
    p_reason: input.reason.trim(),
    p_licence_number: input.licenceNumber.trim(),
  });
  if (error) throw error;
}

export interface LabResultVersion {
  versionNo: number;
  kind: 'original' | 'corrected';
  resultValue: string | null;
  resultUnit: string | null;
  flag: string | null;
  recordedAt: string;
  recordedByName: string | null;
  licenceNumber: string | null;
  reason: string | null;
}

interface VersionRow {
  version_no: number;
  kind: 'original' | 'corrected';
  result_value: string | null;
  result_unit: string | null;
  flag: string | null;
  recorded_at: string;
  recorded_by_name: string | null;
  licence_number: string | null;
  reason: string | null;
}

/** Every version of a result, oldest first (version 1 is the original). */
export async function loadLabResultVersions(itemId: string): Promise<LabResultVersion[]> {
  const { data, error } = await supabase
    .from('lab_result_versions')
    .select('version_no, kind, result_value, result_unit, flag, recorded_at, recorded_by_name, licence_number, reason')
    .eq('lab_order_item_id', itemId)
    .order('version_no', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as VersionRow[]).map((row) => ({
    versionNo: row.version_no,
    kind: row.kind,
    resultValue: row.result_value,
    resultUnit: row.result_unit,
    flag: row.flag,
    recordedAt: row.recorded_at,
    recordedByName: row.recorded_by_name,
    licenceNumber: row.licence_number,
    reason: row.reason,
  }));
}

export const resultCorrectionErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  if (raw?.code === '42501') return 'lab.resultCorrection.noPermission';
  if (raw?.code === '22023') return 'lab.resultCorrection.invalid';
  if (raw?.code === 'P0001' && (raw.message ?? '').includes('same as the current')) return 'lab.resultCorrection.same';
  if (raw?.code === 'P0001') return 'lab.resultCorrection.notReleased';
  return 'lab.resultCorrection.failed';
};
