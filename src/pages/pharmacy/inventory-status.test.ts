import { describe, expect, it } from 'vitest';
import { inventoryAlerts } from './inventory-status';

const item = (name: string, extra: Partial<{ stock: number; reorderPoint: number; expiringSoon: boolean; expiredStock: number }> = {}) => ({
  id: name,
  name,
  sku: `SKU-${name}`,
  stock: 100,
  reorderPoint: 20,
  expiringSoon: false,
  expiredStock: 0,
  ...extra,
});

describe('inventoryAlerts (QA-304)', () => {
  it('lists every reason and puts the most urgent first, then the smallest stock', () => {
    const alerts = inventoryAlerts([
      item('Healthy'),
      item('Expiring', { expiringSoon: true }),
      item('Low and expiring', { stock: 15, expiringSoon: true }),
      item('Critical with expired units', { stock: 5, expiredStock: 30 }),
      item('Out B', { stock: 0 }),
      item('Out A', { stock: 0, expiredStock: 4 }),
      item('Expired on the shelf', { expiredStock: 2 }),
    ]);
    expect(alerts.map((alert) => [alert.name, alert.reasons])).toEqual([
      ['Out A', ['out_of_stock', 'expired']],
      ['Out B', ['out_of_stock']],
      ['Critical with expired units', ['expired', 'critical']],
      ['Expired on the shelf', ['expired']],
      ['Low and expiring', ['low', 'expiring']],
      ['Expiring', ['expiring']],
    ]);
  });
});
