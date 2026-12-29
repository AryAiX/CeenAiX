import { supabase } from './supabase';

// QA-624 / B-P07: stock that is received, dispensed and corrected for real (Parnia, Q8): stock goes
// down on dispensing, earliest expiry first; never below zero, never from an expired batch; manual
// corrections need a reason and are audited. The database does each step in one go.

export interface ReceiveStockInput {
  organizationId: string;
  /** An existing stock item, or null for a new medicine (then genericName is required). */
  inventoryItemId: string | null;
  genericName?: string;
  brandName?: string;
  strength?: string;
  dosageForm?: string;
  unit?: string;
  batchNumber: string;
  quantity: number;
  expiryDate: string;
  unitCostAed: number | null;
  supplierName: string;
  /** QA-649: the scanned pack's product number (14 digits); it is remembered for the stock item. */
  gtin?: string | null;
  /** The number was saved for another item, and the person said to move it to this one. */
  moveBarcode?: boolean;
}

export async function receivePharmacyStock(input: ReceiveStockInput): Promise<void> {
  const batch = {
    p_organization_id: input.organizationId,
    p_inventory_item_id: input.inventoryItemId,
    p_generic_name: input.inventoryItemId ? null : input.genericName?.trim() || null,
    p_brand_name: input.inventoryItemId ? null : input.brandName?.trim() || null,
    p_strength: input.inventoryItemId ? null : input.strength?.trim() || null,
    p_dosage_form: input.inventoryItemId ? null : input.dosageForm?.trim() || null,
    p_unit: input.inventoryItemId ? null : input.unit?.trim() || null,
    p_batch_number: input.batchNumber.trim(),
    p_quantity: input.quantity,
    p_expiry_date: input.expiryDate || null,
    p_unit_cost_aed: input.unitCostAed,
    p_supplier_name: input.supplierName.trim() || null,
  };
  const { error } = input.gtin
    ? await supabase.rpc('pharmacy_receive_scanned_stock', {
        ...batch,
        p_gtin: input.gtin,
        p_move_barcode: input.moveBarcode ?? false,
      })
    : await supabase.rpc('pharmacy_receive_stock', batch);
  if (error) throw error;
}

/** QA-649: the stock item this pharmacy saved a pack's product number for, or null. */
export async function findStockItemByGtin(organizationId: string, gtin: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('pharmacy_pack_barcodes')
    .select('inventory_item_id')
    .eq('organization_id', organizationId)
    .eq('gtin', gtin)
    .maybeSingle();
  if (error) throw error;
  return (data as { inventory_item_id: string } | null)?.inventory_item_id ?? null;
}

export async function correctPharmacyStock(batchId: string, newQuantity: number, reason: string): Promise<void> {
  const { error } = await supabase.rpc('pharmacy_correct_stock', {
    p_batch_id: batchId,
    p_new_quantity: newQuantity,
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

/** Dispenses one medicine from a stock item: earliest expiry first, never expired, never below zero. */
export async function dispensePharmacyTask(taskId: string, inventoryItemId: string): Promise<void> {
  const { error } = await supabase.rpc('pharmacy_dispense_task', {
    p_task_id: taskId,
    p_inventory_item_id: inventoryItemId,
  });
  if (error) throw error;
}

const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The stock item that most likely is the prescribed medicine: the same name and strength, or else
 * the generic name (and strength, when the item has one) inside the prescribed name. Of several,
 * the one with the most usable stock. Null when none fits; the pharmacist always confirms.
 */
export function suggestStockItem<T extends { id: string; genericName: string; strength: string | null; stock: number }>(
  medicationName: string,
  items: T[]
): T | null {
  const medication = squash(medicationName);
  if (!medication) return null;
  const exact = items.filter((item) => squash([item.genericName, item.strength].filter(Boolean).join(' ')) === medication);
  const close = items.filter(
    (item) =>
      squash(item.genericName).length > 0 &&
      medication.includes(squash(item.genericName)) &&
      (!item.strength || medication.includes(squash(item.strength)))
  );
  const pool = exact.length > 0 ? exact : close;
  return pool.reduce<T | null>((best, item) => (!best || item.stock > best.stock ? item : best), null);
}

const REASONS: Array<{ match: string; key: string }> = [
  { match: 'Not enough usable stock', key: 'notEnoughStock' },
  { match: 'Expired stock can', key: 'expired' },
  { match: 'batch number is already in stock', key: 'batchExpiryMismatch' },
  { match: 'batch number', key: 'batchNumber' },
  { match: 'quantity from 1', key: 'quantity' },
  { match: 'counted quantity', key: 'countedQuantity' },
  { match: 'reason for the correction', key: 'reason' },
  { match: 'The quantity is already', key: 'sameQuantity' },
  { match: 'unit cost', key: 'cost' },
  { match: 'supplier name', key: 'supplier' },
  { match: 'medicine name', key: 'medicineName' },
  { match: 'Only a medicine being prepared', key: 'notPreparing' },
  { match: 'no quantity to dispense', key: 'noQuantity' },
  { match: 'barcode belongs to another', key: 'barcodeOtherItem' },
  { match: 'pack barcode is not valid', key: 'barcodeInvalid' },
  { match: 'staff can receive', key: 'notAllowed' },
  { match: 'not found', key: 'notFound' },
];

/** Key under pharmacyStock.errors. The raw error goes to the console only. */
export function pharmacyStockErrorKey(error: unknown): string {
  const raw =
    error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message ?? '') : String(error ?? '');
  console.warn(`[pharmacy] stock change failed: ${raw}`);
  return REASONS.find((reason) => raw.includes(reason.match))?.key ?? 'generic';
}
