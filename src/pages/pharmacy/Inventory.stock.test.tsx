import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PharmacyInventoryDerivedItem } from '../../hooks';

vi.mock('../../components/OpsShell', () => ({ OpsShell: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('../../hooks', () => ({ usePharmacyPrescriptionQueue: vi.fn(), usePharmacyUnreadMessages: vi.fn() }));
vi.mock('../../lib/pharmacy-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pharmacy-stock')>()),
  receivePharmacyStock: vi.fn(),
  correctPharmacyStock: vi.fn(),
}));

import { usePharmacyPrescriptionQueue } from '../../hooks';
import { correctPharmacyStock, receivePharmacyStock } from '../../lib/pharmacy-stock';
import { PharmacyInventory } from './Inventory';

const amoxicillin = {
  id: 'amox',
  name: 'Amoxicillin 500 mg',
  sku: 'AMX',
  stock: 40,
  expiredStock: 0,
  nextExpiryDate: '2027-08-01',
  expiringSoon: false,
  batches: [{ id: 'b1', batchNumber: 'AMX-0827', quantity: 40, expiryDate: '2027-08-01', receivedAt: null, state: 'usable' }],
  reorderPoint: 20,
  expiryMonth: null,
  status: 'healthy',
  genericName: 'Amoxicillin',
  brandName: '',
  strength: '500 mg',
  dosageForm: 'Capsules',
  atcCode: null,
  category: null,
  unit: 'caps',
  isControlled: false,
  isDHAFormulary: false,
  batchCount: 1,
} as PharmacyInventoryDerivedItem;

const refetch = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(receivePharmacyStock).mockResolvedValue(undefined);
  vi.mocked(correctPharmacyStock).mockResolvedValue(undefined);
  vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
    data: {
      inventory: [amoxicillin],
      profile: null,
      organization: { id: 'org-1', name: 'QA Pharmacy', city: 'Dubai', notes: null },
      lowStockAlerts: 0,
      pendingPrescriptions: 0,
    },
    loading: false,
    error: null,
    refetch,
  } as never);
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/pharmacy/inventory']}>
      <PharmacyInventory />
    </MemoryRouter>
  );

describe('PharmacyInventory stock receiving and corrections (QA-624)', () => {
  it('lets staff receive stock for their pharmacy, then reloads the list', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Receive stock' }));
    const dialog = screen.getByRole('dialog', { name: 'Receive stock' });
    await userEvent.type(within(dialog).getByLabelText('Batch number *'), 'AMX-0928');
    await userEvent.type(within(dialog).getByLabelText('Quantity received *'), '30');
    await userEvent.type(within(dialog).getByLabelText('Expiry date *'), '2028-09-30');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to stock' }));

    expect(receivePharmacyStock).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1', inventoryItemId: 'amox', quantity: 30 }));
    expect(await screen.findByText('The stock was added.')).toBeInTheDocument();
    expect(refetch).toHaveBeenCalled();
  });

  it('corrects a batch from the batches panel, with a reason', async () => {
    renderPage();
    await userEvent.click(screen.getAllByRole('button', { name: /Batches/ })[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Correct the quantity of batch AMX-0827' }));

    const dialog = screen.getByRole('dialog', { name: 'Correct the stock' });
    await userEvent.clear(within(dialog).getByLabelText('Counted quantity *'));
    await userEvent.type(within(dialog).getByLabelText('Counted quantity *'), '38');
    await userEvent.type(within(dialog).getByLabelText('Reason *'), 'Shelf count, 2 caps damaged');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save correction' }));

    expect(correctPharmacyStock).toHaveBeenCalledWith('b1', 38, 'Shelf count, 2 caps damaged');
    expect(await screen.findByText('The correction was saved.')).toBeInTheDocument();
  });
});
