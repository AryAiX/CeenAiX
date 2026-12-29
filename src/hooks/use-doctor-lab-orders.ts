import i18n from 'i18next';
import type { LabOrder, LabOrderItem } from '../types';
import {
  hydrateLabOrderItemsWithCatalog,
  loadLabTestCatalogRowsForLabOrderItems,
  loadLabTestCatalogSuggestionRowsForLabOrderItems,
} from '../lib/lab-test-catalog';
import { useQuery } from './use-query';
import { supabase } from '../lib/supabase';
import { isCriticalLabItem } from '../lib/lab-severity';

const patientFallback = () => i18n.t('shared.patient', { defaultValue: 'Patient' });

/**
 * QA-618 (Q5, B-D06): a critical result sent to the doctor. Acknowledging it is a separate, recorded
 * step (opening the result is not acknowledging it).
 */
export interface DoctorCriticalAlert {
  id: string;
  labOrderItemId: string;
  alertedAt: string | null;
  acknowledgedAt: string | null;
  escalatedAt: string | null;
}

interface CriticalAlertRow {
  id: string;
  lab_order_item_id: string | null;
  doctor_alerted_at: string | null;
  acknowledged_at: string | null;
  escalated_at: string | null;
}

export interface DoctorLabOrderRecord extends LabOrder {
  patientName: string;
  patientEmail: string | null;
  items: LabOrderItem[];
  /** QA-618: the critical results of this order sent to the doctor (newest first). */
  criticalAlerts?: DoctorCriticalAlert[];
}

/** QA-618: acknowledge a critical result (only the ordering doctor; the database records who and when). */
export async function acknowledgeCriticalResult(labOrderItemId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('doctor_acknowledge_critical_result', { p_lab_order_item_id: labOrderItemId });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

export function useDoctorLabOrders(userId: string | null | undefined) {
  return useQuery<DoctorLabOrderRecord[]>(async () => {
    if (!userId) {
      return [];
    }

    const { data: labOrders, error: labOrdersError } = await supabase
      .from('lab_orders')
      .select('*')
      .eq('doctor_id', userId)
      .eq('is_deleted', false)
      .order('ordered_at', { ascending: false })
      .limit(200);

    if (labOrdersError) {
      throw labOrdersError;
    }

    const safeLabOrders = (labOrders ?? []) as LabOrder[];

    if (safeLabOrders.length === 0) {
      return [];
    }

    const labOrderIds = safeLabOrders.map((labOrder) => labOrder.id);
    const patientIds = Array.from(new Set(safeLabOrders.map((labOrder) => labOrder.patient_id)));

    const [
      { data: labOrderItems, error: labOrderItemsError },
      { data: patientProfiles, error: patientProfilesError },
    ] = await Promise.all([
      supabase
        .from('lab_order_items')
        .select('*')
        .in('lab_order_id', labOrderIds)
        .order('created_at', { ascending: true }),
      supabase.from('user_profiles').select('user_id, full_name, email').in('user_id', patientIds),
    ]);

    if (labOrderItemsError) {
      throw labOrderItemsError;
    }

    if (patientProfilesError) {
      throw patientProfilesError;
    }

    const hydratedLabOrderItems = hydrateLabOrderItemsWithCatalog(
      (labOrderItems ?? []) as LabOrderItem[],
      await loadLabTestCatalogRowsForLabOrderItems((labOrderItems ?? []) as LabOrderItem[]),
      await loadLabTestCatalogSuggestionRowsForLabOrderItems((labOrderItems ?? []) as LabOrderItem[])
    );

    // QA-618: the alerts sent for this doctor's critical results (the ordering doctor may read them).
    // QA-652: a corrected result may no longer be critical while its alert is still open.
    const criticalItemIds = hydratedLabOrderItems
      .filter((item) => isCriticalLabItem(item) || item.corrected_at)
      .map((item) => item.id);
    const alertsByItemId = new Map<string, DoctorCriticalAlert[]>();
    if (criticalItemIds.length > 0) {
      const { data: alertRows, error: alertError } = await supabase
        .from('lab_portal_critical_values')
        .select('id, lab_order_item_id, doctor_alerted_at, acknowledged_at, escalated_at')
        .in('lab_order_item_id', criticalItemIds)
        .order('observed_at', { ascending: false });
      if (alertError) {
        throw alertError;
      }
      for (const row of (alertRows ?? []) as CriticalAlertRow[]) {
        if (!row.lab_order_item_id) continue;
        const list = alertsByItemId.get(row.lab_order_item_id) ?? [];
        list.push({
          id: row.id,
          labOrderItemId: row.lab_order_item_id,
          alertedAt: row.doctor_alerted_at,
          acknowledgedAt: row.acknowledged_at,
          escalatedAt: row.escalated_at,
        });
        alertsByItemId.set(row.lab_order_item_id, list);
      }
    }

    const patientProfileById = new Map(
      (patientProfiles ?? []).map((profile) => [
        profile.user_id,
        {
          name: profile.full_name ?? patientFallback(),
          email: profile.email ?? null,
        },
      ])
    );

    const itemsByLabOrderId = new Map<string, LabOrderItem[]>();
    for (const item of hydratedLabOrderItems) {
      const existingItems = itemsByLabOrderId.get(item.lab_order_id) ?? [];
      existingItems.push(item);
      itemsByLabOrderId.set(item.lab_order_id, existingItems);
    }

    return safeLabOrders.map((labOrder) => {
      const patientProfile = patientProfileById.get(labOrder.patient_id);

      return {
        ...labOrder,
        patientName: patientProfile?.name ?? patientFallback(),
        patientEmail: patientProfile?.email ?? null,
        items: itemsByLabOrderId.get(labOrder.id) ?? [],
        criticalAlerts: (itemsByLabOrderId.get(labOrder.id) ?? []).flatMap((item) => alertsByItemId.get(item.id) ?? []),
      };
    });
  }, [userId ?? '']);
}
