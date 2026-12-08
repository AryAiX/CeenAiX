import type {
  LabOrder,
  LabOrderItem,
  LabProfile,
} from '../types';
import { labItemDisplayStatus, type LabDisplayStatus } from '../lib/lab-report-item';
import {
  hydrateLabOrderItemsWithCatalog,
  loadLabTestCatalogRowsForLabOrderItems,
  loadLabTestCatalogSuggestionRowsForLabOrderItems,
} from '../lib/lab-test-catalog';
import { queryCacheKey, useQuery } from './use-query';
import { supabase } from '../lib/supabase';

export type LabReviewStatus = 'pending' | 'reviewed';

export interface PatientLabTrendPoint {
  orderId: string;
  labName: string | null;
  visitDate: string;
  label: string;
  value: number;
  status: LabDisplayStatus;
}

export interface PatientLabTrendSeries {
  testCode: string;
  testName: string;
  loincCode: string | null;
  unit: string | null;
  points: PatientLabTrendPoint[];
  direction: 'improving' | 'worsening' | 'stable' | null;
  delta: number | null;
}

export interface PatientLabOrderRecord extends LabOrder {
  doctorName: string | null;
  doctorSpecialty: string | null;
  labName: string | null;
  labCity: string | null;
  labAddress: string | null;
  labShortCode: string | null;
  labDhaAccreditationCode: string | null;
  labGradientFrom: string | null;
  labGradientTo: string | null;
  items: LabOrderItem[];
  parentItems: LabOrderItem[];
  subItemsByParent: Record<string, LabOrderItem[]>;
  abnormalCount: number;
  resultedCount: number;
  pendingCount: number;
  normalCount: number;
  monitorCount: number;
  reviewStatus: LabReviewStatus;
  daysUntilDue: number | null;
  daysSinceOrdered: number | null;
  trends: Record<string, PatientLabTrendSeries>;
  isUpcoming: boolean;
}

function monthLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

function daysBetween(from: string | null | undefined, to: Date): number | null {
  if (!from) return null;
  const fromMs = new Date(from).getTime();
  if (Number.isNaN(fromMs)) return null;
  const diff = to.getTime() - fromMs;
  return Math.round(diff / (1000 * 60 * 60 * 24));
}

function daysUntilDate(dueDateIso: string | null | undefined, now: Date): number | null {
  if (!dueDateIso) return null;
  const [year, month, day] = dueDateIso.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  const dueUtcMs = Date.UTC(year, month - 1, day);
  const nowUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((dueUtcMs - nowUtcMs) / (1000 * 60 * 60 * 24));
}

function directionFromPoints(points: PatientLabTrendPoint[]): {
  direction: PatientLabTrendSeries['direction'];
  delta: number | null;
} {
  if (points.length < 2) return { direction: null, delta: null };
  const first = points[0]?.value ?? null;
  const last = points[points.length - 1]?.value ?? null;
  if (first == null || last == null) return { direction: null, delta: null };
  const delta = Number((last - first).toFixed(2));
  if (Math.abs(delta) < 0.05) return { direction: 'stable', delta };
  const improving = last < first; // lower is better for most metabolic markers in our seed
  return { direction: improving ? 'improving' : 'worsening', delta };
}

export function usePatientLabResults(userId: string | null | undefined) {
  return useQuery<PatientLabOrderRecord[]>(async () => {
    if (!userId) {
      return [];
    }

    const { data: labOrders, error: labOrdersError } = await supabase
      .from('lab_orders')
      .select('*')
      .eq('patient_id', userId)
      .eq('is_deleted', false)
      .order('ordered_at', { ascending: false });

    if (labOrdersError) {
      throw labOrdersError;
    }

    const safeLabOrders = (labOrders ?? []) as LabOrder[];

    if (safeLabOrders.length === 0) {
      return [];
    }

    const labOrderIds = safeLabOrders.map((labOrder) => labOrder.id);
    const doctorIds = Array.from(new Set(safeLabOrders.map((labOrder) => labOrder.doctor_id)));
    const assignedLabIds = Array.from(
      new Set(
        safeLabOrders
          .map((labOrder) => labOrder.assigned_lab_id)
          .filter((value): value is string => Boolean(value))
      )
    );

    const [
      { data: labOrderItems, error: labOrderItemsError },
      { data: doctorProfiles, error: doctorProfilesError },
      { data: doctorSpecialties, error: doctorSpecialtiesError },
      { data: labProfiles, error: labProfilesError },
    ] = await Promise.all([
      supabase
        .from('lab_order_items')
        .select('*')
        .in('lab_order_id', labOrderIds)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase
        .from('user_profiles')
        .select('user_id, full_name')
        .in('user_id', doctorIds),
      supabase
        .from('doctor_profiles')
        .select('user_id, specialization')
        .in('user_id', doctorIds),
      assignedLabIds.length > 0
        ? supabase
            .from('lab_profiles')
            .select('*')
            .in('id', assignedLabIds)
        : Promise.resolve({ data: [] as LabProfile[], error: null }),
    ]);

    if (labOrderItemsError) {
      throw labOrderItemsError;
    }
    if (doctorProfilesError) {
      throw doctorProfilesError;
    }
    if (doctorSpecialtiesError) {
      throw doctorSpecialtiesError;
    }
    if (labProfilesError) {
      throw labProfilesError;
    }

    const rawItems = (labOrderItems ?? []) as LabOrderItem[];
    const hydratedLabOrderItems = hydrateLabOrderItemsWithCatalog(
      rawItems,
      await loadLabTestCatalogRowsForLabOrderItems(rawItems),
      await loadLabTestCatalogSuggestionRowsForLabOrderItems(rawItems)
    );

    const doctorNameById = new Map(
      (doctorProfiles ?? []).map((profile) => [profile.user_id, profile.full_name ?? null])
    );
    const doctorSpecByUserId = new Map(
      (doctorSpecialties ?? []).map((profile) => [profile.user_id, profile.specialization ?? null])
    );
    const labProfileById = new Map(
      ((labProfiles ?? []) as LabProfile[]).map((labProfile) => [labProfile.id, labProfile])
    );

    const itemsByLabOrderId = new Map<string, LabOrderItem[]>();
    for (const item of hydratedLabOrderItems) {
      const bucket = itemsByLabOrderId.get(item.lab_order_id) ?? [];
      bucket.push(item);
      itemsByLabOrderId.set(item.lab_order_id, bucket);
    }

    const trendsByOrderKey: Record<string, Record<string, PatientLabTrendSeries>> = {};
    const trendRollup: Record<string, PatientLabTrendPoint[]> = {};
    const testMetaByCode: Record<
      string,
      { testName: string; loinc: string | null; unit: string | null }
    > = {};

    for (const order of [...safeLabOrders].sort(
      (a, b) => new Date(a.ordered_at).getTime() - new Date(b.ordered_at).getTime()
    )) {
      const items = itemsByLabOrderId.get(order.id) ?? [];
      const lab = order.assigned_lab_id ? labProfileById.get(order.assigned_lab_id) ?? null : null;
      for (const item of items) {
        if (item.parent_item_id) continue;
        if (item.numeric_value == null || !item.test_code) continue;
        const key = item.test_code.toUpperCase();
        const point: PatientLabTrendPoint = {
          orderId: order.id,
          labName: lab?.name ?? null,
          visitDate: order.results_released_at ?? order.ordered_at,
          label: monthLabel(order.results_released_at ?? order.ordered_at),
          value: Number(item.numeric_value),
          status: labItemDisplayStatus(item),
        };
        const list = trendRollup[key] ?? [];
        list.push(point);
        trendRollup[key] = list;
        testMetaByCode[key] = {
          testName: item.test_name,
          loinc: item.loinc_code ?? null,
          unit: item.result_unit ?? null,
        };
      }
    }

    const globalTrends: Record<string, PatientLabTrendSeries> = {};
    for (const key of Object.keys(trendRollup)) {
      const points = [...trendRollup[key]].sort(
        (a, b) => new Date(a.visitDate).getTime() - new Date(b.visitDate).getTime()
      );
      const meta = testMetaByCode[key];
      if (!meta) continue;
      const { direction, delta } = directionFromPoints(points);
      globalTrends[key] = {
        testCode: key,
        testName: meta.testName,
        loincCode: meta.loinc,
        unit: meta.unit,
        points,
        direction,
        delta,
      };
    }

    const now = new Date();

    return safeLabOrders.map<PatientLabOrderRecord>((labOrder) => {
      const orderItems = itemsByLabOrderId.get(labOrder.id) ?? [];
      const parentItems = orderItems.filter((item) => !item.parent_item_id);
      const subItemsByParent: Record<string, LabOrderItem[]> = {};
      for (const item of orderItems) {
        if (!item.parent_item_id) continue;
        const bucket = subItemsByParent[item.parent_item_id] ?? [];
        bucket.push(item);
        subItemsByParent[item.parent_item_id] = bucket;
      }

      const abnormalCount = parentItems.filter((item) => item.is_abnormal === true).length;
      const resultedCount = parentItems.filter((item) => item.result_value != null).length;
      const pendingCount = parentItems.length - resultedCount;
      const normalCount = parentItems.filter((item) => labItemDisplayStatus(item) === 'normal').length;
      const monitorCount = parentItems.filter((item) => {
        const status = labItemDisplayStatus(item);
        return status !== 'normal' && status !== 'pending';
      }).length;

      trendsByOrderKey[labOrder.id] = globalTrends;

      const lab = labOrder.assigned_lab_id
        ? labProfileById.get(labOrder.assigned_lab_id) ?? null
        : null;

      const reviewStatus: LabReviewStatus = labOrder.reviewed_at ? 'reviewed' : 'pending';
      const isUpcoming =
        labOrder.status === 'ordered' ||
        labOrder.status === 'collected' ||
        labOrder.status === 'processing';

      return {
        ...labOrder,
        doctorName: doctorNameById.get(labOrder.doctor_id) ?? null,
        doctorSpecialty:
          labOrder.ordered_by_specialty ?? doctorSpecByUserId.get(labOrder.doctor_id) ?? null,
        labName: lab?.name ?? null,
        labCity: lab?.city ?? null,
        labAddress: lab?.address ?? null,
        labShortCode: lab?.short_code ?? null,
        labDhaAccreditationCode: lab?.dha_accreditation_code ?? null,
        labGradientFrom: lab?.gradient_from ?? null,
        labGradientTo: lab?.gradient_to ?? null,
        items: orderItems,
        parentItems,
        subItemsByParent,
        abnormalCount,
        resultedCount,
        pendingCount,
        normalCount,
        monitorCount,
        reviewStatus,
        daysUntilDue: daysUntilDate(labOrder.due_by, now),
        daysSinceOrdered: daysBetween(labOrder.ordered_at, now),
        trends: globalTrends,
        isUpcoming,
      };
    });
  }, [userId ?? ''], { cacheKey: queryCacheKey('patient-lab-results', userId) });
}
