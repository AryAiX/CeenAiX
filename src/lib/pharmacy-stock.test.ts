import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from './supabase';
import {
  correctPharmacyStock,
  dispensePharmacyTask,
  pharmacyStockErrorKey,
  receivePharmacyStock,
  suggestStockItem,
} from './pharmacy-stock';

vi.mock('./supabase', () => ({ supabase: { rpc: vi.fn() } }));

afterEach(() => vi.mocked(supabase.rpc).mockReset());

const stockItem = (id: string, genericName: string, strength: string | null, stock: number) => ({ id, genericName, strength, stock });

describe('suggestStockItem (QA-624)', () => {
  const items = [
    stockItem('amox-250', 'Amoxicillin', '250 mg', 500),
    stockItem('amox-500', 'Amoxicillin', '500 mg', 10),
    stockItem('amox-500b', 'Amoxicillin', '500 mg', 40),
    stockItem('para', 'Paracetamol', null, 100),
  ];

  it('picks the same medicine and strength, with the most usable stock', () => {
    expect(suggestStockItem('Amoxicillin 500 mg', items)?.id).toBe('amox-500b');
    expect(suggestStockItem('amoxicillin 500MG capsules', items)?.id).toBe('amox-500b');
    expect(suggestStockItem('Paracetamol 1 g', items)?.id).toBe('para');
  });

  it('suggests nothing when no stock item fits', () => {
    expect(suggestStockItem('Amoxicillin 1 g', items)).toBeNull();
    expect(suggestStockItem('Warfarin 5 mg', items)).toBeNull();
    expect(suggestStockItem('', items)).toBeNull();
  });
});

describe('stock calls', () => {
  it('receives a batch of an existing item without sending medicine details', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 'b1', error: null } as never);
    await receivePharmacyStock({
      organizationId: 'org-1',
      inventoryItemId: 'item-1',
      genericName: 'ignored',
      batchNumber: ' B-1 ',
      quantity: 30,
      expiryDate: '2027-05-01',
      unitCostAed: 1.5,
      supplierName: ' Gulf Drug ',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('pharmacy_receive_stock', {
      p_organization_id: 'org-1',
      p_inventory_item_id: 'item-1',
      p_generic_name: null,
      p_brand_name: null,
      p_strength: null,
      p_dosage_form: null,
      p_unit: null,
      p_batch_number: 'B-1',
      p_quantity: 30,
      p_expiry_date: '2027-05-01',
      p_unit_cost_aed: 1.5,
      p_supplier_name: 'Gulf Drug',
    });
  });

  it('receives a new medicine with its details', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 'b1', error: null } as never);
    await receivePharmacyStock({
      organizationId: 'org-1',
      inventoryItemId: null,
      genericName: 'Paracetamol',
      brandName: 'Panadol',
      strength: '500 mg',
      dosageForm: 'Tablets',
      unit: 'tabs',
      batchNumber: 'P-1',
      quantity: 100,
      expiryDate: '2027-05-01',
      unitCostAed: null,
      supplierName: '',
    });
    expect(supabase.rpc).toHaveBeenCalledWith('pharmacy_receive_stock', expect.objectContaining({
      p_inventory_item_id: null,
      p_generic_name: 'Paracetamol',
      p_brand_name: 'Panadol',
      p_strength: '500 mg',
      p_unit_cost_aed: null,
      p_supplier_name: null,
    }));
  });

  it('corrects a batch with a reason and dispenses through the database', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    await correctPharmacyStock('b1', 0, ' Expired stock destroyed ');
    expect(supabase.rpc).toHaveBeenCalledWith('pharmacy_correct_stock', { p_batch_id: 'b1', p_new_quantity: 0, p_reason: 'Expired stock destroyed' });
    await dispensePharmacyTask('task-1', 'item-1');
    expect(supabase.rpc).toHaveBeenCalledWith('pharmacy_dispense_task', { p_task_id: 'task-1', p_inventory_item_id: 'item-1' });
  });

  it('passes database refusals on', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'Not enough usable stock: 8 available, 12 needed.' } } as never);
    await expect(dispensePharmacyTask('task-1', 'item-1')).rejects.toMatchObject({ message: expect.stringContaining('Not enough') });
  });
});

describe('pharmacyStockErrorKey', () => {
  it.each([
    ['Not enough usable stock: 8 available, 12 needed.', 'notEnoughStock'],
    ["Expired stock can't be received. Enter an expiry date that has not passed.", 'expired'],
    ['This batch number is already in stock with another expiry date.', 'batchExpiryMismatch'],
    ['Enter the reason for the correction (5 to 500 characters).', 'reason'],
    ['The quantity is already 4.', 'sameQuantity'],
    ['Only a medicine being prepared can be dispensed.', 'notPreparing'],
    ['Stock batch not found.', 'notFound'],
    ['boom', 'generic'],
  ])('%s -> %s', (message, key) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(pharmacyStockErrorKey({ message })).toBe(key);
  });
});
