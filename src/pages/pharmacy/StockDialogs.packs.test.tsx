import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import type { PharmacyInventoryDerivedItem, PharmacyQueuePrescriptionItem } from '../../hooks';
import { TEST_PACK } from '../../lib/pack-codes';

const { rpc, lookup, eq } = vi.hoisted(() => ({ rpc: vi.fn(), lookup: vi.fn(), eq: vi.fn() }));
vi.mock('../../lib/supabase', () => {
  const query = { select: () => query, eq: (...args: unknown[]) => (eq(...args), query), maybeSingle: () => lookup() };
  return { supabase: { rpc, from: () => query } };
});

import { DispenseFromStockDialog, ReceiveStockDialog } from './StockDialogs';

const GS = String.fromCharCode(29);
// Made-up product numbers with valid check digits.
const GTIN = '09506000149370';
const code = (expiry: string, batch = 'AMX-9') => `01${GTIN}17${expiry}10${batch}${GS}21S1`;

const stockItem = (id: string, genericName: string, batches: string[] = []) =>
  ({
    id, name: `${genericName} 500 mg`, genericName, strength: '500 mg', stock: 100, unit: 'tabs',
    batches: batches.map((batchNumber) => ({ id: batchNumber, batchNumber, quantity: 50, expiryDate: '2030-01-01', receivedAt: null, state: 'usable' })),
  }) as unknown as PharmacyInventoryDerivedItem;
const items = [stockItem('amox', 'Amoxicillin', ['AMX-1', 'AMX-9']), stockItem('para', 'Paracetamol')];
const savedFor = (itemId: string | null) => lookup.mockResolvedValue({ data: itemId ? { inventory_item_id: itemId } : null, error: null });

/** What a scanner does: types everything, then Enter. */
const scan = (dialog: HTMLElement, text: string) => {
  const input = within(dialog).getByLabelText(/Scan the medicine pack|امسح علبة الدواء/);
  fireEvent.change(input, { target: { value: text } });
  // fireEvent returns false when the Enter was kept away from the form around the box.
  expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false);
};

beforeEach(() => {
  rpc.mockResolvedValue({ data: 'batch-1', error: null });
  savedFor(null);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Receive stock by scanning the pack (QA-649)', () => {
  const open = () => {
    const onSaved = vi.fn();
    render(<ReceiveStockDialog organizationId="org-1" items={items} onClose={vi.fn()} onSaved={onSaved} />);
    return { onSaved, dialog: screen.getByRole('dialog') };
  };
  const quantity = (dialog: HTMLElement, value: string) =>
    fireEvent.change(within(dialog).getByLabelText('Quantity received *'), { target: { value } });
  const save = (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Add to stock' }));

  it('a known pack fills in the medicine, batch and expiry date', async () => {
    savedFor('para');
    const { dialog, onSaved } = open();
    expect(within(dialog).getByLabelText('Scan the medicine pack')).toHaveFocus();
    scan(dialog, code('300131'));

    expect(await within(dialog).findByRole('status')).toHaveTextContent(/Found: .*Paracetamol 500 mg.*Check them against the box/);
    expect(eq.mock.calls).toEqual([['organization_id', 'org-1'], ['gtin', GTIN]]);
    expect(within(dialog).getByLabelText('Medicine')).toHaveValue('para');
    expect(within(dialog).getByLabelText('Batch number *')).toHaveValue('AMX-9');
    expect(within(dialog).getByLabelText('Expiry date *')).toHaveValue('2030-01-31');
    expect(rpc).not.toHaveBeenCalled();

    quantity(dialog, '30');
    await save(dialog);
    expect(rpc).toHaveBeenCalledWith(
      'pharmacy_receive_scanned_stock',
      expect.objectContaining({ p_inventory_item_id: 'para', p_batch_number: 'AMX-9', p_quantity: 30, p_expiry_date: '2030-01-31', p_gtin: GTIN, p_move_barcode: false })
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('a new barcode never keeps the medicine that happened to be chosen', async () => {
    const { dialog } = open();
    expect(within(dialog).getByLabelText('Medicine')).toHaveValue('amox');
    scan(dialog, '9506000149370');

    expect(await within(dialog).findByRole('status')).toHaveTextContent(/This barcode is new.*Type what is missing/);
    expect(within(dialog).getByLabelText('Medicine')).toHaveValue('');
    fireEvent.change(within(dialog).getByLabelText('Batch number *'), { target: { value: 'B1' } });
    fireEvent.change(within(dialog).getByLabelText('Expiry date *'), { target: { value: '2030-01-31' } });
    quantity(dialog, '5');
    await save(dialog);
    expect(rpc).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the medicine');

    await userEvent.selectOptions(within(dialog).getByLabelText('Medicine'), 'para');
    await save(dialog);
    expect(rpc).toHaveBeenCalledWith('pharmacy_receive_scanned_stock', expect.objectContaining({ p_inventory_item_id: 'para', p_gtin: GTIN }));
  });

  it('moves a barcode to another medicine only when the person says so', async () => {
    savedFor('amox');
    const { dialog } = open();
    scan(dialog, code('300131'));
    await waitFor(() => expect(within(dialog).getByLabelText('Medicine')).toHaveValue('amox'));
    quantity(dialog, '5');
    await userEvent.selectOptions(within(dialog).getByLabelText('Medicine'), 'para');
    await save(dialog);
    expect(rpc).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('This barcode is saved for another medicine.');

    await userEvent.click(within(dialog).getByRole('checkbox', { name: /This barcode is saved for .*Amoxicillin 500 mg/ }));
    await save(dialog);
    expect(rpc).toHaveBeenCalledWith('pharmacy_receive_scanned_stock', expect.objectContaining({ p_inventory_item_id: 'para', p_move_barcode: true }));
  });

  it('the next pack clears the details of the last one, and a lost separator leaves the batch empty', async () => {
    savedFor('amox');
    const { dialog } = open();
    scan(dialog, code('300131'));
    await waitFor(() => expect(within(dialog).getByLabelText('Batch number *')).toHaveValue('AMX-9'));
    scan(dialog, `01${GTIN}17290228` + '10AMX-921S1');

    await waitFor(() => expect(within(dialog).getByRole('status')).toHaveTextContent("The batch couldn't be read safely"));
    expect(within(dialog).getByLabelText('Batch number *')).toHaveValue('');
    expect(within(dialog).getByLabelText('Expiry date *')).toHaveValue('2029-02-28');
  });

  it('says so for an expired pack, a misread code and a failed lookup', async () => {
    savedFor('amox');
    const { dialog } = open();
    scan(dialog, code('200131'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This pack expired on Jan 31, 2020');
    scan(dialog, '9506000149371');
    expect(within(dialog).getByRole('alert')).toHaveTextContent("The code didn't read correctly");
    lookup.mockResolvedValue({ data: null, error: { message: 'raw database text' } });
    scan(dialog, code('300131'));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent("The barcode couldn't be looked up"));
    expect(dialog).not.toHaveTextContent('raw database text');
  });

  it('without a scan, stock is received as before', async () => {
    const { dialog } = open();
    fireEvent.change(within(dialog).getByLabelText('Batch number *'), { target: { value: 'B1' } });
    fireEvent.change(within(dialog).getByLabelText('Expiry date *'), { target: { value: '2030-01-31' } });
    quantity(dialog, '5');
    await save(dialog);
    expect(rpc).toHaveBeenCalledWith('pharmacy_receive_stock', expect.not.objectContaining({ p_gtin: expect.anything() }));
  });

  it('has a test code that shows if the scanner keeps the separator', async () => {
    const { dialog } = open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Test the scanner with a pack code' }));
    expect(within(dialog).getByRole('img', { name: 'Test medicine pack code' })).toBeInTheDocument();
    const start = `01${TEST_PACK.gtin}17301231` + `10${TEST_PACK.batch}`;
    scan(dialog, `${start}${GS}21${TEST_PACK.serial}`);
    expect(within(dialog).getByRole('status')).toHaveTextContent('reads medicine packs correctly');
    scan(dialog, `${start}21${TEST_PACK.serial}`);
    expect(within(dialog).getByRole('status')).toHaveTextContent('loses the separator');
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('Check a pack when dispensing (QA-649)', () => {
  const task = (id: string, medication: string) =>
    ({ id, medication, quantity: 10, workflowStatus: 'in_progress' }) as unknown as PharmacyQueuePrescriptionItem;
  const open = () => {
    render(
      <DispenseFromStockDialog organizationId="org-1" reference="RX-1" tasks={[task('t1', 'Amoxicillin 500 mg')]} items={items} onClose={vi.fn()} onDone={vi.fn()} onHoldOutOfStock={vi.fn()} />
    );
    return screen.getByRole('dialog');
  };

  it('marks the medicine when the pack is the chosen stock item, and dispenses nothing by itself', async () => {
    savedFor('amox');
    const dialog = open();
    scan(dialog, code('300131', 'AMX-1'));
    expect(await within(dialog).findByText('Pack checked')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent(/Right pack: .*Amoxicillin/);
    expect(rpc).not.toHaveBeenCalled();

    // Another stock item was chosen: the check no longer counts.
    await userEvent.selectOptions(within(dialog).getByLabelText('Stock for Amoxicillin 500 mg'), 'para');
    expect(within(dialog).queryByText('Pack checked')).not.toBeInTheDocument();
  });

  it('warns about a wrong pack, an expired pack and an unknown barcode', async () => {
    savedFor('para');
    const dialog = open();
    scan(dialog, code('300131'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/Wrong pack\? This is .*Paracetamol 500 mg/);
    savedFor('amox');
    scan(dialog, code('200131'));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent("Don't hand it out"));
    savedFor(null);
    scan(dialog, code('300131'));
    expect(await within(dialog).findByRole('status')).toHaveTextContent("isn't saved for a stock item yet");
    expect(within(dialog).queryByText('Pack checked')).not.toBeInTheDocument();
  });

  it('says which batch to use when another one expires first', async () => {
    savedFor('amox');
    const dialog = open();
    scan(dialog, code('300131', 'AMX-9'));
    expect(await within(dialog).findByRole('status')).toHaveTextContent(/this pack is batch .*AMX-9.*Use batch .*AMX-1/);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    savedFor('para');
    const dialog = open();
    scan(dialog, code('300131'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/هل العلبة خاطئة؟/);
  });
});
