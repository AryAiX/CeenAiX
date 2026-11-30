import type { PharmacyInventoryDerivedItem } from '../../hooks';

export type InventoryStockStatus = 'in_stock' | 'low' | 'critical' | 'out_of_stock';

/**
 * The stock level of an inventory item (usable stock against its reorder level), as the Inventory
 * page shows it. QA-288: shared with Reports, so both pages count the same way.
 */
export const inventoryStockStatus = (
  item: Pick<PharmacyInventoryDerivedItem, 'stock' | 'reorderPoint'>
): InventoryStockStatus => {
  if (item.stock <= 0) return 'out_of_stock';
  if (item.stock < item.reorderPoint) {
    return item.stock <= Math.max(1, Math.floor(item.reorderPoint / 2)) ? 'critical' : 'low';
  }
  return 'in_stock';
};

export interface InventoryRiskCounts {
  inStock: number;
  lowOrCritical: number;
  outOfStock: number;
  expiringSoon: number;
  expired: number;
}

/**
 * QA-288: the same counts as the Inventory figures. An item can be in a stock group and also be
 * expiring soon or have expired units (the old Reports breakdown put each item in one group only,
 * so a low item that was expiring was not counted as expiring, and expired stock was not shown).
 */
export const summarizeInventoryRisk = (
  items: ReadonlyArray<Pick<PharmacyInventoryDerivedItem, 'stock' | 'reorderPoint' | 'expiringSoon' | 'expiredStock'>>
): InventoryRiskCounts => {
  const counts: InventoryRiskCounts = { inStock: 0, lowOrCritical: 0, outOfStock: 0, expiringSoon: 0, expired: 0 };
  for (const item of items) {
    const status = inventoryStockStatus(item);
    if (status === 'in_stock') counts.inStock += 1;
    else if (status === 'out_of_stock') counts.outOfStock += 1;
    else counts.lowOrCritical += 1;
    if (item.expiringSoon) counts.expiringSoon += 1;
    if (item.expiredStock > 0) counts.expired += 1;
  }
  return counts;
};

export type InventoryAlertReason = 'out_of_stock' | 'expired' | 'critical' | 'low' | 'expiring';

export interface InventoryAlert {
  id: string;
  name: string;
  sku: string;
  stock: number;
  reasons: InventoryAlertReason[];
}

const REASON_ORDER: InventoryAlertReason[] = ['out_of_stock', 'expired', 'critical', 'low', 'expiring'];

/**
 * QA-304: the items that need attention, with every reason (an item can be low and expiring, or have
 * expired units on the shelf). The same items the Inventory figures and the menu badge count; the
 * Dashboard used its own single status, so expired stock and low items that were also expiring
 * were missed. Most urgent first, then the smallest stock, then the name.
 */
export const inventoryAlerts = (
  items: ReadonlyArray<
    Pick<PharmacyInventoryDerivedItem, 'id' | 'name' | 'sku' | 'stock' | 'reorderPoint' | 'expiringSoon' | 'expiredStock'>
  >
): InventoryAlert[] =>
  items
    .map((item) => {
      const status = inventoryStockStatus(item);
      const reasons: InventoryAlertReason[] = [];
      if (status !== 'in_stock') reasons.push(status);
      if (item.expiredStock > 0) reasons.push('expired');
      if (item.expiringSoon) reasons.push('expiring');
      reasons.sort((a, b) => REASON_ORDER.indexOf(a) - REASON_ORDER.indexOf(b));
      return { id: item.id, name: item.name, sku: item.sku, stock: item.stock, reasons };
    })
    .filter((alert) => alert.reasons.length > 0)
    .sort(
      (a, b) =>
        REASON_ORDER.indexOf(a.reasons[0]) - REASON_ORDER.indexOf(b.reasons[0]) ||
        a.stock - b.stock ||
        a.name.localeCompare(b.name)
    );
