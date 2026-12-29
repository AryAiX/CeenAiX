import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import type { PharmacyInventoryDerivedItem, PharmacyQueuePrescriptionItem } from '../../hooks';
import { correctPharmacyStock, dispensePharmacyTask, receivePharmacyStock } from '../../lib/pharmacy-stock';
import { CorrectStockDialog, DispenseFromStockDialog, ReceiveStockDialog } from './StockDialogs';

vi.mock('../../lib/pharmacy-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pharmacy-stock')>()),
  receivePharmacyStock: vi.fn(),
  correctPharmacyStock: vi.fn(),
  dispensePharmacyTask: vi.fn(),
}));

const stockItem = (id: string, genericName: string, strength: string | null, stock: number): PharmacyInventoryDerivedItem =>
  ({
    id,
    name: [genericName, strength].filter(Boolean).join(' '),
    genericName,
    strength,
    stock,
    unit: 'tabs',
    batches: [],
  }) as unknown as PharmacyInventoryDerivedItem;

const task = (id: string, medication: string, quantity: number | null): PharmacyQueuePrescriptionItem =>
  ({ id, medication, quantity, workflowStatus: 'in_progress' }) as unknown as PharmacyQueuePrescriptionItem;

const items = [stockItem('amox', 'Amoxicillin', '500 mg', 16), stockItem('para', 'Paracetamol', '500 mg', 100)];

beforeEach(() => {
  vi.mocked(dispensePharmacyTask).mockResolvedValue(undefined);
  vi.mocked(receivePharmacyStock).mockResolvedValue(undefined);
  vi.mocked(correctPharmacyStock).mockResolvedValue(undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Dispense from stock (QA-624)', () => {
  const renderDispense = (tasks: PharmacyQueuePrescriptionItem[]) => {
    const props = { onClose: vi.fn(), onDone: vi.fn(), onHoldOutOfStock: vi.fn() };
    render(<DispenseFromStockDialog reference="RX-1 · Test Patient" tasks={tasks} items={items} {...props} />);
    return { ...props, dialog: screen.getByRole('dialog', { name: 'Dispense from stock' }) };
  };

  it('suggests the matching stock item and dispenses each medicine from it', async () => {
    const { dialog, onDone } = renderDispense([task('t1', 'Amoxicillin 500 mg', 12), task('t2', 'Paracetamol 500 mg', 20)]);
    expect(within(dialog).getByLabelText('Stock for Amoxicillin 500 mg')).toHaveValue('amox');
    expect(within(within(dialog).getByLabelText('Stock for Amoxicillin 500 mg')).getByRole('option', { name: 'Amoxicillin 500 mg · 16 tabs usable' })).toBeInTheDocument();
    expect(within(dialog).getByText('12 needed')).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense' }));

    expect(dispensePharmacyTask).toHaveBeenNthCalledWith(1, 't1', 'amox');
    expect(dispensePharmacyTask).toHaveBeenNthCalledWith(2, 't2', 'para');
    expect(onDone).toHaveBeenCalled();
  });

  it("can't dispense without enough usable stock, and offers the out-of-stock hold", async () => {
    const { dialog, onHoldOutOfStock } = renderDispense([task('t1', 'Amoxicillin 500 mg', 40)]);
    expect(within(dialog).getByText('Not enough usable stock: 16 available, 40 needed.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Dispense' })).toBeDisabled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Put on hold: out of stock' }));
    expect(onHoldOutOfStock).toHaveBeenCalled();
    expect(dispensePharmacyTask).not.toHaveBeenCalled();
  });

  it('needs a stock item and a quantity for every medicine', async () => {
    const { dialog } = renderDispense([task('t1', 'Warfarin 5 mg', 10), task('t2', 'Paracetamol 500 mg', null)]);
    expect(within(dialog).getByLabelText('Stock for Warfarin 5 mg')).toHaveValue('');
    expect(within(dialog).getByText('Choose the stock item this medicine comes from.')).toBeInTheDocument();
    expect(within(dialog).getByText('This medicine has no quantity to dispense.')).toBeInTheDocument();

    await userEvent.selectOptions(within(dialog).getByLabelText('Stock for Warfarin 5 mg'), 'para');
    expect(within(dialog).queryByText('Choose the stock item this medicine comes from.')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Dispense' })).toBeDisabled();
  });

  it('says plainly when the stock ran out meanwhile, keeping what was already dispensed', async () => {
    vi.mocked(dispensePharmacyTask)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce({ message: 'Not enough usable stock: 3 available, 20 needed.' });
    const { dialog, onDone } = renderDispense([task('t1', 'Amoxicillin 500 mg', 12), task('t2', 'Paracetamol 500 mg', 20)]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("There isn't enough usable stock for this medicine any more.");
    expect(within(dialog).getByText('Dispensed')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();

    vi.mocked(dispensePharmacyTask).mockResolvedValue(undefined);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense' }));
    // Only the medicine that was left.
    await waitFor(() => expect(dispensePharmacyTask).toHaveBeenLastCalledWith('t2', 'para'));
    expect(dispensePharmacyTask).toHaveBeenCalledTimes(3);
    expect(onDone).toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(
      <DispenseFromStockDialog reference="RX-1" tasks={[task('t1', 'Amoxicillin 500 mg', 40)]} items={items} onClose={vi.fn()} onDone={vi.fn()} onHoldOutOfStock={vi.fn()} />
    );
    const dialog = screen.getByRole('dialog', { name: 'الصرف من المخزون' });
    expect(within(dialog).getByRole('button', { name: 'تعليق: غير متوفر في المخزون' })).toBeInTheDocument();
    expect(within(dialog).getByText('المخزون الصالح غير كافٍ: المتوفر ١٦ والمطلوب ٤٠.')).toBeInTheDocument();
  });
});

describe('Receive stock (QA-624)', () => {
  it('adds a batch of a new medicine', async () => {
    const onSaved = vi.fn();
    render(<ReceiveStockDialog organizationId="org-1" items={items} onClose={vi.fn()} onSaved={onSaved} />);
    const dialog = screen.getByRole('dialog', { name: 'Receive stock' });

    await userEvent.selectOptions(within(dialog).getByLabelText('Medicine'), '__new__');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to stock' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the medicine, batch number, quantity and expiry date.');

    await userEvent.type(within(dialog).getByLabelText('Medicine name *'), 'Ibuprofen');
    await userEvent.type(within(dialog).getByLabelText('Strength'), '400 mg');
    await userEvent.type(within(dialog).getByLabelText('Batch number *'), 'IB-1');
    await userEvent.type(within(dialog).getByLabelText('Quantity received *'), '60');
    await userEvent.type(within(dialog).getByLabelText('Expiry date *'), '2027-09-30');
    await userEvent.type(within(dialog).getByLabelText('Supplier'), 'Gulf Drug');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to stock' }));

    expect(receivePharmacyStock).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        inventoryItemId: null,
        genericName: 'Ibuprofen',
        strength: '400 mg',
        batchNumber: 'IB-1',
        quantity: 60,
        expiryDate: '2027-09-30',
        unitCostAed: null,
        supplierName: 'Gulf Drug',
      })
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('adds to an existing item and shows the reason when refused', async () => {
    vi.mocked(receivePharmacyStock).mockRejectedValue({ message: "Expired stock can't be received. Enter an expiry date that has not passed." });
    render(<ReceiveStockDialog organizationId="org-1" items={items} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Receive stock' });
    expect(within(dialog).getByLabelText('Medicine')).toHaveValue('amox');
    expect(within(dialog).queryByLabelText('Medicine name *')).not.toBeInTheDocument();

    await userEvent.type(within(dialog).getByLabelText('Batch number *'), 'A-9');
    await userEvent.type(within(dialog).getByLabelText('Quantity received *'), '5');
    await userEvent.type(within(dialog).getByLabelText('Expiry date *'), '2026-01-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to stock' }));

    expect(receivePharmacyStock).toHaveBeenCalledWith(expect.objectContaining({ inventoryItemId: 'amox', quantity: 5 }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Expired stock can't be received.");
  });
});

describe('Correct a batch (QA-624)', () => {
  const batch = { id: 'b1', batchNumber: 'AMX-1', quantity: 16, expiryDate: '2027-01-31', receivedAt: null, state: 'usable' as const };

  it('needs a reason, then saves the counted quantity', async () => {
    const onSaved = vi.fn();
    render(<CorrectStockDialog item={items[0]} batch={batch} onClose={vi.fn()} onSaved={onSaved} />);
    const dialog = screen.getByRole('dialog', { name: 'Correct the stock' });
    expect(within(dialog).getByText('Amoxicillin 500 mg · batch AMX-1 · now 16 tabs · expires Jan 31, 2027')).toBeInTheDocument();
    expect(within(dialog).getByText('The change and its reason are saved in the audit log.')).toBeInTheDocument();

    await userEvent.clear(within(dialog).getByLabelText('Counted quantity *'));
    await userEvent.type(within(dialog).getByLabelText('Counted quantity *'), '14');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the counted quantity (0 or more) and a reason of at least 5 characters.');
    expect(correctPharmacyStock).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText('Reason *'), '2 boxes damaged');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));
    expect(correctPharmacyStock).toHaveBeenCalledWith('b1', 14, '2 boxes damaged');
    expect(onSaved).toHaveBeenCalled();
  });
});
