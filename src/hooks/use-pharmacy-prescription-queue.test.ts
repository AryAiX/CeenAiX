import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    // QA-313: the loader starts from the signed-in person's memberships.
    auth: { getUser: vi.fn(() => Promise.resolve({ data: { user: { id: 'pharmacist-1' } }, error: null })) },
  },
}));

import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import {
  fetchPharmacyPrescriptionDetails,
  PharmacyTaskChangeNotAllowedError,
  describeInventoryBatches,
  sendPharmacyHoldNotificationAndMessage,
  summarizeInventoryBatches,
  activePharmacyMemberships,
  pickMemberPharmacy,
  updatePharmacyDispensingTaskStatus,
  usePharmacyPrescriptionQueue,
} from './use-pharmacy-prescription-queue';

describe('sendPharmacyHoldNotificationAndMessage (QA-263)', () => {
  const rpcMock = vi.mocked(supabase.rpc);
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
    rpcMock.mockResolvedValue({ data: null, error: null } as never);
  });

  it('asks the database to notify the patient for the tasks on hold, never writing into their inbox', async () => {
    await sendPharmacyHoldNotificationAndMessage({
      taskIds: ['task-1', 'task-2'],
      patientUserId: 'patient-1',
      medications: ['Amoxicillin', 'Paracetamol'],
      holdReasonLabel: 'Out of Stock',
      holdNote: '',
      pharmacyUserId: null,
    });

    expect(rpcMock).toHaveBeenCalledWith('notify_patient_prescription_on_hold', {
      p_task_ids: ['task-1', 'task-2'],
    });
    expect(fromMock).not.toHaveBeenCalledWith('notifications');
  });

  it('reports a refused notification instead of throwing, and logs the database error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'Prescription not found.' } } as never);

    await expect(
      sendPharmacyHoldNotificationAndMessage({
        taskIds: ['task-1'],
        patientUserId: 'patient-1',
        medications: ['Amoxicillin'],
        holdReasonLabel: 'Out of Stock',
        holdNote: '',
        pharmacyUserId: null,
      })
    ).resolves.toEqual({ notified: false, messaged: false });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Prescription not found.'));
    warn.mockRestore();
  });
});

describe('sendPharmacyHoldNotificationAndMessage message to the patient (QA-254)', () => {
  const rpcMock = vi.mocked(supabase.rpc);
  const fromMock = vi.mocked(supabase.from);
  const hold = {
    taskIds: ['task-1', 'task-2'],
    patientUserId: 'patient-1',
    medications: ['Amoxicillin', 'Paracetamol'],
    holdReasonLabel: 'Out of Stock',
    holdNote: 'Back on Monday',
    pharmacyUserId: 'pharmacist-1',
  };
  let messages: ReturnType<typeof createSupabaseQueryBuilder>;
  let conversations: ReturnType<typeof createSupabaseQueryBuilder>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    messages = createSupabaseQueryBuilder({ data: null, error: null });
    conversations = createSupabaseQueryBuilder({ data: null, error: null });
    fromMock.mockImplementation(((table: string) => (table === 'messages' ? messages : conversations)) as never);
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'get_or_create_direct_conversation'
          ? { data: 'conversation-1', error: null }
          : { data: null, error: null }
      )) as never);
  });

  it('opens the conversation with the real function and sends the message in it', async () => {
    await expect(sendPharmacyHoldNotificationAndMessage(hold)).resolves.toEqual({ notified: true, messaged: true });

    expect(rpcMock).toHaveBeenCalledWith('get_or_create_direct_conversation', {
      p_other_user_id: 'patient-1',
      p_subject: 'Prescription Update - Amoxicillin, Paracetamol',
    });
    expect(rpcMock).not.toHaveBeenCalledWith('ensure_direct_conversation', expect.anything());
    expect(messages.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        conversation_id: 'conversation-1',
        sender_id: 'pharmacist-1',
        body: expect.stringContaining('Reason: Out of Stock'),
      })
    );
    expect(messages.insert).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining('Note: Back on Monday') })
    );
    // The conversation moves to the top of both inboxes.
    expect(conversations.update).toHaveBeenCalledWith({ last_message_at: expect.any(String) });
    expect(conversations.eq).toHaveBeenCalledWith('id', 'conversation-1');
  });

  it('reports a refused conversation as "not messaged" instead of throwing', async () => {
    rpcMock.mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'get_or_create_direct_conversation'
          ? { data: null, error: { message: 'You can only start a conversation with your care team.' } }
          : { data: null, error: null }
      )) as never);

    await expect(sendPharmacyHoldNotificationAndMessage(hold)).resolves.toEqual({ notified: true, messaged: false });
    expect(messages.insert).not.toHaveBeenCalled();
  });

  it('reports a refused message as "not messaged"', async () => {
    messages = createSupabaseQueryBuilder({ data: null, error: { message: 'new row violates row-level security policy' } });
    fromMock.mockImplementation(((table: string) => (table === 'messages' ? messages : conversations)) as never);

    await expect(sendPharmacyHoldNotificationAndMessage(hold)).resolves.toEqual({ notified: true, messaged: false });
    expect(conversations.update).not.toHaveBeenCalled();
  });

  it('still counts the message as sent when only the conversation time could not be updated', async () => {
    conversations = createSupabaseQueryBuilder({ data: null, error: { message: 'update failed' } });
    fromMock.mockImplementation(((table: string) => (table === 'messages' ? messages : conversations)) as never);

    await expect(sendPharmacyHoldNotificationAndMessage(hold)).resolves.toEqual({ notified: true, messaged: true });
  });
});

describe('usePharmacyPrescriptionQueue grouping key (QA-251)', () => {
  const fromMock = vi.mocked(supabase.from);
  const PRESCRIPTION = '1a2b3c4d-1111-2222-3333-444455556666';
  const taskRow = (id: string, medication: string, prescriptionId: string | null, externalRef: string) => ({
    id,
    prescription_id: prescriptionId,
    prescription_item_id: prescriptionId ? `item-${id}` : null,
    external_ref: externalRef,
    patient_name: 'Test Patient',
    prescriber_name: 'Dr Test',
    medication_name: medication,
    quantity: 10,
    priority: 'routine',
    workflow_status: 'new',
    received_at: '2026-11-25T08:00:00.000Z',
    insurance_provider: 'Cash',
    copay_aed: 0,
    allergy_flag: false,
    assigned_to: null,
    patient_user_id: 'patient-1',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    const tables: Record<string, ReturnType<typeof createSupabaseQueryBuilder>> = {
      organization_members: createSupabaseQueryBuilder({
        data: [{ organization_id: 'org-1', is_primary: true, starts_at: null, ends_at: null }],
        error: null,
      }),
      organizations: createSupabaseQueryBuilder({
        data: [{ id: 'org-1', name: 'QA Pharmacy', slug: 'qa', city: null, notes: null }],
        error: null,
      }),
      pharmacy_facility_profiles: createSupabaseQueryBuilder({ data: null, error: null }),
      organization_staff_members: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_dispensing_tasks: createSupabaseQueryBuilder({
        data: [
          taskRow('task-1', 'Amoxicillin', PRESCRIPTION, `rx-${PRESCRIPTION}-item-aaaa`),
          taskRow('task-2', 'Paracetamol', PRESCRIPTION, `rx-${PRESCRIPTION}-item-bbbb`),
          taskRow('task-3', 'Demo medicine', null, 'RX-ATO-20'),
        ],
        error: null,
      }),
      pharmacy_inventory_items: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_claims: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_messages: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_settings: createSupabaseQueryBuilder({ data: [], error: null }),
    };
    fromMock.mockImplementation(((table: string) => {
      const builder = tables[table];
      if (!builder) throw new Error(`Unexpected table ${table}`);
      return builder;
    }) as never);
  });

  it('groups the medicines of one prescription by the prescription, not by each medicine reference', async () => {
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.queue).toHaveLength(3));

    const queue = result.current.data?.queue ?? [];
    expect(queue.map((item) => item.prescriptionId)).toEqual([PRESCRIPTION, PRESCRIPTION, 'RX-ATO-20']);
    expect(queue.map((item) => item.prescriptionItemId)).toEqual(['item-task-1', 'item-task-2', null]);
    expect(queue.map((item) => item.externalRef)).toEqual([
      `rx-${PRESCRIPTION}-item-aaaa`,
      `rx-${PRESCRIPTION}-item-bbbb`,
      'RX-ATO-20',
    ]);
  });
});

describe('usePharmacyPrescriptionQueue claims (QA-281)', () => {
  const fromMock = vi.mocked(supabase.from);
  const PRESCRIPTION = '1a2b3c4d-1111-2222-3333-444455556666';

  beforeEach(() => {
    vi.clearAllMocks();
    const tables: Record<string, ReturnType<typeof createSupabaseQueryBuilder>> = {
      organization_members: createSupabaseQueryBuilder({
        data: [{ organization_id: 'org-1', is_primary: true, starts_at: null, ends_at: null }],
        error: null,
      }),
      organizations: createSupabaseQueryBuilder({
        data: [{ id: 'org-1', name: 'QA Pharmacy', slug: 'qa', city: null, notes: null }],
        error: null,
      }),
      pharmacy_facility_profiles: createSupabaseQueryBuilder({ data: null, error: null }),
      organization_staff_members: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_dispensing_tasks: createSupabaseQueryBuilder({
        data: [
          {
            id: 'task-1',
            prescription_id: PRESCRIPTION,
            prescription_item_id: 'item-1',
            external_ref: `rx-${PRESCRIPTION}-item-aaaa`,
            patient_name: 'Test Patient',
            prescriber_name: 'Dr Test',
            medication_name: 'Amoxicillin',
            quantity: 10,
            priority: 'routine',
            workflow_status: 'dispensed',
            received_at: '2026-11-25T08:00:00.000Z',
            insurance_provider: 'Daman',
            copay_aed: 0,
            allergy_flag: false,
            assigned_to: null,
            patient_user_id: 'patient-1',
          },
        ],
        error: null,
      }),
      pharmacy_inventory_items: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_claims: createSupabaseQueryBuilder({
        data: [
          {
            id: 'claim-1',
            dispensing_task_id: 'task-1',
            external_ref: 'CLM-1',
            payer_name: 'Daman',
            amount_aed: '45.50',
            status: 'paid',
            submitted_at: '2026-11-25T09:00:00.000Z',
            paid_at: '2026-11-26T09:00:00.000Z',
          },
          {
            id: 'claim-2',
            dispensing_task_id: null,
            external_ref: 'CLM-2',
            payer_name: 'AXA',
            amount_aed: '20.00',
            status: 'pending',
            submitted_at: '2026-11-25T10:00:00.000Z',
            paid_at: null,
          },
        ],
        error: null,
      }),
      pharmacy_messages: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_settings: createSupabaseQueryBuilder({ data: [], error: null }),
    };
    fromMock.mockImplementation(((table: string) => {
      const builder = tables[table];
      if (!builder) throw new Error(`Unexpected table ${table}`);
      return builder;
    }) as never);
  });

  it('links a claim to its prescription, and leaves an unlinked claim without a made-up patient or medicine', async () => {
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.claims).toHaveLength(2));
    // QA-302: the old demo messages table is no longer read (Messages and the Dashboard use real conversations).
    expect(fromMock.mock.calls.map(([table]) => table)).not.toContain('pharmacy_messages');
    const [linked, unlinked] = result.current.data?.claims ?? [];
    expect(linked).toMatchObject({
      id: 'claim-1',
      externalRef: 'CLM-1',
      patientName: 'Test Patient',
      medication: 'Amoxicillin',
      prescriptionId: PRESCRIPTION,
      amountAed: 45.5,
      submittedAt: '2026-11-25T09:00:00.000Z',
      paidAt: '2026-11-26T09:00:00.000Z',
    });
    expect(unlinked).toMatchObject({ id: 'claim-2', patientName: null, medication: null, prescriptionId: null });
  });
});

describe('fetchPharmacyPrescriptionDetails (QA-253)', () => {
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads the doctor lines for the given medicines and the frequency / duration labels', async () => {
    const items = createSupabaseQueryBuilder({
      data: [
        {
          id: 'item-1',
          medication_name: 'Amoxicillin',
          medication_name_ar: '  ',
          dosage: ' 1 capsule ',
          frequency: 'Three times a day',
          frequency_code: 'tid',
          duration: '',
          duration_code: null,
          quantity: 21,
          instructions: null,
        },
      ],
      error: null,
    });
    const vocab = createSupabaseQueryBuilder({
      data: [{ category: 'frequency', code: 'tid', label_en: 'Three times a day', label_ar: 'ثلاث مرات', legacy_match: null }],
      error: null,
    });
    fromMock.mockImplementation(((table: string) => (table === 'prescription_items' ? items : vocab)) as never);

    const result = await fetchPharmacyPrescriptionDetails(['item-1', 'item-1', '']);

    expect(items.in).toHaveBeenCalledWith('id', ['item-1']);
    expect(result.items).toEqual([
      expect.objectContaining({ id: 'item-1', medicationNameAr: null, dosage: '1 capsule', duration: null, quantity: 21 }),
    ]);
    expect(result.vocab).toHaveLength(1);
  });

  it('asks nothing when no medicine is linked to a doctor line', async () => {
    await expect(fetchPharmacyPrescriptionDetails([])).resolves.toEqual({ items: [], vocab: [] });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('still shows the doctor text when the labels cannot be loaded, but reports a refused read', async () => {
    const items = createSupabaseQueryBuilder({ data: [], error: null });
    const vocab = createSupabaseQueryBuilder({ data: null, error: { message: 'vocab down' } });
    fromMock.mockImplementation(((table: string) => (table === 'prescription_items' ? items : vocab)) as never);
    await expect(fetchPharmacyPrescriptionDetails(['item-1'])).resolves.toEqual({ items: [], vocab: [] });

    const refused = createSupabaseQueryBuilder({ data: null, error: { message: 'permission denied' } });
    fromMock.mockImplementation(((table: string) => (table === 'prescription_items' ? refused : vocab)) as never);
    await expect(fetchPharmacyPrescriptionDetails(['item-1'])).rejects.toMatchObject({ message: 'permission denied' });
  });
});

describe('updatePharmacyDispensingTaskStatus (QA-255)', () => {
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const useTasks = (result: { data: unknown; error: unknown }) => {
    const builder = createSupabaseQueryBuilder(result);
    fromMock.mockReturnValue(builder as never);
    return builder;
  };

  it('saves the status and checks that the row was really changed', async () => {
    const builder = useTasks({ data: [{ id: 'task-1' }], error: null });

    await expect(
      updatePharmacyDispensingTaskStatus('task-1', 'on_hold', { holdReasonCode: 'out_of_stock', holdNote: '  Monday ' })
    ).resolves.toBeUndefined();

    expect(builder.update).toHaveBeenCalledWith({
      workflow_status: 'on_hold',
      hold_reason_code: 'out_of_stock',
      hold_note: 'Monday',
    });
    expect(builder.eq).toHaveBeenCalledWith('id', 'task-1');
    expect(builder.select).toHaveBeenCalledWith('id');
  });

  it('treats 0 changed rows (refused by the access rules) as not allowed, not as success', async () => {
    useTasks({ data: [], error: null });

    await expect(updatePharmacyDispensingTaskStatus('task-1', 'in_progress')).rejects.toBeInstanceOf(
      PharmacyTaskChangeNotAllowedError
    );
  });

  it('treats a step the database guard refuses as not allowed', async () => {
    useTasks({ data: null, error: { code: '42501', message: 'A prescription cannot go from dispensed to new.' } });

    await expect(updatePharmacyDispensingTaskStatus('task-1', 'new')).rejects.toBeInstanceOf(
      PharmacyTaskChangeNotAllowedError
    );
  });

  it('passes other database errors on as they are', async () => {
    useTasks({ data: null, error: { code: '08006', message: 'connection lost' } });

    await expect(updatePharmacyDispensingTaskStatus('task-1', 'in_progress')).rejects.toMatchObject({
      message: 'connection lost',
    });
  });
});

describe('usePharmacyPrescriptionQueue reads long lists completely (QA-259)', () => {
  const fromMock = vi.mocked(supabase.from);

  /** A table whose answer depends on the requested range, like the real API (at most 1,000 rows). */
  const pagedTable = <T,>(rowAt: (index: number) => T, total: number) => {
    const builder = createSupabaseQueryBuilder({ data: [] as T[], error: null });
    let range: [number, number] = [0, 999];
    let inFilter: string[] | null = null;
    builder.range = vi.fn((from: number, to: number) => {
      range = [from, to];
      return builder;
    });
    builder.in = vi.fn((_column: string, values: string[]) => {
      inFilter = values;
      return builder;
    });
    const answer = () => {
      const [from, to] = range;
      const end = Math.min(to + 1, from + 1000, total);
      const rows: T[] = [];
      for (let index = from; index < end; index += 1) rows.push(rowAt(index));
      return { data: inFilter ? rows.filter((row) => inFilter?.includes((row as { inventory_item_id: string }).inventory_item_id)) : rows, error: null };
    };
    builder.then = ((resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(answer()).then(resolve, reject)) as never;
    return builder;
  };

  const taskRow = (index: number) => ({
    id: `task-${index}`,
    prescription_id: `rx-${index}`,
    prescription_item_id: null,
    external_ref: `ref-${index}`,
    patient_name: 'Test Patient',
    prescriber_name: 'Dr Test',
    medication_name: 'Medicine',
    quantity: 1,
    priority: 'routine',
    workflow_status: 'new',
    received_at: '2026-11-25T08:00:00.000Z',
    insurance_provider: 'Cash',
    copay_aed: 0,
    allergy_flag: false,
    assigned_to: null,
    patient_user_id: null,
  });

  const setTables = (tasks: ReturnType<typeof pagedTable>, items = 0) => {
    const empty = () => createSupabaseQueryBuilder({ data: [], error: null });
    const itemTable = pagedTable(
      (index) => ({
        id: `item-${index}`,
        sku: `SKU-${index}`,
        generic_name: `Medicine ${index}`,
        brand_name: null,
        strength: null,
        dosage_form: null,
        atc_code: null,
        category: null,
        unit: null,
        reorder_level: 0,
        is_controlled: false,
        is_dha_formulary: false,
      }),
      items
    );
    const batchTable = pagedTable(
      (index) => ({ id: `batch-${index}`, inventory_item_id: `item-${index}`, quantity_on_hand: 5, expiry_date: null }),
      items
    );
    const tables: Record<string, unknown> = {
      organization_members: createSupabaseQueryBuilder({
        data: [{ organization_id: 'org-1', is_primary: true, starts_at: null, ends_at: null }],
        error: null,
      }),
      organizations: createSupabaseQueryBuilder({
        data: [{ id: 'org-1', name: 'QA Pharmacy', slug: 'qa', city: null, notes: null }],
        error: null,
      }),
      pharmacy_facility_profiles: createSupabaseQueryBuilder({ data: null, error: null }),
      organization_staff_members: empty(),
      pharmacy_dispensing_tasks: tasks,
      pharmacy_inventory_items: itemTable,
      pharmacy_inventory_batches: batchTable,
      pharmacy_claims: empty(),
      pharmacy_messages: empty(),
      pharmacy_settings: empty(),
    };
    fromMock.mockImplementation(((table: string) => tables[table]) as never);
    return { batchTable };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('loads every dispensing task, not only the first 1,000', async () => {
    const tasks = pagedTable(taskRow, 1003);
    setTables(tasks);

    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.queue).toHaveLength(1003));

    expect(tasks.range).toHaveBeenCalledWith(0, 999);
    expect(tasks.range).toHaveBeenCalledWith(1000, 1999);
    // A unique last order keeps the pages from overlapping.
    expect(tasks.order).toHaveBeenCalledWith('id', { ascending: true });
    expect(result.current.data?.tasksTruncated).toBe(false);
  });

  it('says when the list is longer than the safety limit', async () => {
    setTables(pagedTable(taskRow, 25000));

    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.queue.length).toBeGreaterThan(0));

    expect(result.current.data?.queue).toHaveLength(20000);
    expect(result.current.data?.tasksTruncated).toBe(true);
  });

  it('looks up the stock of many items in small batches of ids', async () => {
    const { batchTable } = setTables(pagedTable(taskRow, 1), 160);

    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.inventory).toHaveLength(160));

    const idBatches = batchTable.in.mock.calls.map((call) => (call[1] as string[]).length);
    expect(idBatches).toEqual([150, 10]);
    expect(result.current.data?.inventory.every((item) => item.stock === 5)).toBe(true);
  });
});

describe('summarizeInventoryBatches (QA-265)', () => {
  const TODAY = '2026-11-26';

  it('does not count expired batches as stock, but reports them', () => {
    expect(
      summarizeInventoryBatches(
        [
          { quantity_on_hand: 40, expiry_date: '2027-06-30' },
          { quantity_on_hand: 25, expiry_date: '2026-11-25' },
        ],
        TODAY
      )
    ).toEqual({ stock: 40, expiredStock: 25, nextExpiryDate: '2027-06-30', expiringSoon: false });
  });

  it('treats a batch as usable on its expiry date and expired the day after', () => {
    expect(summarizeInventoryBatches([{ quantity_on_hand: 10, expiry_date: TODAY }], TODAY)).toMatchObject({
      stock: 10,
      expiredStock: 0,
      expiringSoon: true,
    });
    expect(summarizeInventoryBatches([{ quantity_on_hand: 10, expiry_date: TODAY }], '2026-11-27')).toMatchObject({
      stock: 0,
      expiredStock: 10,
      nextExpiryDate: null,
      expiringSoon: false,
    });
  });

  it('marks expiring soon within 45 days, from usable batches that still have units', () => {
    expect(summarizeInventoryBatches([{ quantity_on_hand: 5, expiry_date: '2027-01-10' }], TODAY).expiringSoon).toBe(true);
    expect(summarizeInventoryBatches([{ quantity_on_hand: 5, expiry_date: '2027-01-11' }], TODAY).expiringSoon).toBe(false);
    // An empty batch that expires soon does not count.
    expect(
      summarizeInventoryBatches(
        [
          { quantity_on_hand: 0, expiry_date: '2026-12-01' },
          { quantity_on_hand: 5, expiry_date: '2027-09-01' },
        ],
        TODAY
      )
    ).toMatchObject({ nextExpiryDate: '2027-09-01', expiringSoon: false });
  });
});

describe('usePharmacyPrescriptionQueue stock and expiry (QA-265)', () => {
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    // 26 Nov 2026 00:30 in Dubai, still 25 Nov in UTC.
    vi.setSystemTime(new Date('2026-11-25T20:30:00.000Z'));
    const item = (id: string, reorder: number) => ({
      id,
      sku: id,
      generic_name: `Medicine ${id}`,
      brand_name: '',
      strength: null,
      dosage_form: 'Tablets',
      atc_code: null,
      category: null,
      unit: 'tabs',
      reorder_level: reorder,
      is_controlled: false,
      is_dha_formulary: false,
    });
    const tables: Record<string, unknown> = {
      organization_members: createSupabaseQueryBuilder({
        data: [{ organization_id: 'org-1', is_primary: true, starts_at: null, ends_at: null }],
        error: null,
      }),
      organizations: createSupabaseQueryBuilder({
        data: [{ id: 'org-1', name: 'QA Pharmacy', slug: 'qa', city: null, notes: null }],
        error: null,
      }),
      pharmacy_facility_profiles: createSupabaseQueryBuilder({ data: null, error: null }),
      organization_staff_members: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_dispensing_tasks: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_inventory_items: createSupabaseQueryBuilder({ data: [item('expired', 20), item('low-expiring', 50)], error: null }),
      pharmacy_inventory_batches: createSupabaseQueryBuilder({
        data: [
          { id: 'b1', inventory_item_id: 'expired', quantity_on_hand: 30, expiry_date: '2026-11-25' },
          { id: 'b2', inventory_item_id: 'expired', quantity_on_hand: 40, expiry_date: '2027-08-01' },
          { id: 'b3', inventory_item_id: 'low-expiring', quantity_on_hand: 10, expiry_date: '2026-12-15' },
        ],
        error: null,
      }),
      pharmacy_claims: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_messages: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_settings: createSupabaseQueryBuilder({ data: [], error: null }),
    };
    fromMock.mockImplementation(((table: string) => tables[table]) as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves expired units out of the stock, uses the Dubai date, and does not hide low stock behind expiry', async () => {
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.inventory).toHaveLength(2));

    const byId = new Map(result.current.data?.inventory.map((item) => [item.id, item]));
    expect(byId.get('expired')).toMatchObject({ stock: 40, expiredStock: 30, status: 'healthy', expiringSoon: false });
    expect(byId.get('low-expiring')).toMatchObject({ stock: 10, expiredStock: 0, status: 'low', expiringSoon: true });
    // Expired units on the shelf are an alert as well.
    expect(result.current.data?.lowStockAlerts).toBe(2);
  });

  it('writes the next expiry as a Dubai date with the year (QA-269)', async () => {
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.inventory).toHaveLength(2));

    const byId = new Map(result.current.data?.inventory.map((item) => [item.id, item]));
    expect(byId.get('low-expiring')?.expiryMonth).toBe('Dec 15, 2026');
    expect(byId.get('expired')?.expiryMonth).toBe('Aug 1, 2027');
  });
});

describe('describeInventoryBatches (QA-267)', () => {
  it('lists every batch with its state, earliest expiry first and no expiry last', () => {
    const batches = describeInventoryBatches(
      [
        { id: 'b-none', inventory_item_id: 'i', batch_number: 'NONE-1', quantity_on_hand: 5, expiry_date: null, received_at: '2026-10-01T08:00:00Z' },
        { id: 'b-late', inventory_item_id: 'i', batch_number: 'LATE-1', quantity_on_hand: 40, expiry_date: '2027-08-01', received_at: null },
        { id: 'b-old', inventory_item_id: 'i', batch_number: 'OLD-1', quantity_on_hand: 30, expiry_date: '2026-11-25', received_at: null },
        { id: 'b-soon', inventory_item_id: 'i', batch_number: 'SOON-1', quantity_on_hand: 10, expiry_date: '2026-12-15', received_at: null },
        { id: 'b-empty', inventory_item_id: 'i', batch_number: ' ', quantity_on_hand: 0, expiry_date: '2026-12-01', received_at: null },
      ],
      '2026-11-26'
    );

    expect(batches.map((batch) => [batch.batchNumber, batch.state])).toEqual([
      ['OLD-1', 'expired'],
      ['—', 'empty'],
      ['SOON-1', 'expiring_soon'],
      ['LATE-1', 'usable'],
      ['NONE-1', 'usable'],
    ]);
    expect(batches[4]).toMatchObject({ quantity: 5, expiryDate: null, receivedAt: '2026-10-01T08:00:00Z' });
  });
});

describe('which pharmacy the portal opens (QA-313)', () => {
  const member = (organization_id: string, extra: Partial<{ is_primary: boolean; starts_at: string | null; ends_at: string | null }> = {}) => ({
    organization_id,
    is_primary: false,
    starts_at: null,
    ends_at: null,
    ...extra,
  });
  const now = new Date('2026-11-30T08:00:00Z');

  it('keeps only memberships running now', () => {
    expect(
      activePharmacyMemberships(
        [
          member('a'),
          member('ended', { ends_at: '2026-11-01T00:00:00Z' }),
          member('later', { starts_at: '2026-12-15T00:00:00Z' }),
          member('until-next-year', { ends_at: '2027-01-01T00:00:00Z' }),
        ],
        now
      ).map((m) => m.organization_id)
    ).toEqual(['a', 'until-next-year']);
  });

  it('opens a pharmacy the person is a member of (primary first), never an older one they can only see', () => {
    const orgs = [
      { id: 'al-shifa', created_at: '2026-04-27' },
      { id: 'mine-old', created_at: '2026-10-01' },
      { id: 'mine-primary', created_at: '2026-11-25' },
    ];
    expect(pickMemberPharmacy([member('mine-old'), member('mine-primary', { is_primary: true })], orgs)?.id).toBe('mine-primary');
    expect(pickMemberPharmacy([member('mine-old'), member('mine-primary')], orgs)?.id).toBe('mine-old');
    expect(pickMemberPharmacy([], orgs)).toBeNull();
  });

  it('loads the member pharmacy even when the account can see other, older pharmacies', async () => {
    const tables: Record<string, ReturnType<typeof createSupabaseQueryBuilder>> = {
      organization_members: createSupabaseQueryBuilder({
        data: [{ organization_id: 'org-mine', is_primary: true, starts_at: null, ends_at: null }],
        error: null,
      }),
      // What a too-wide rule lets the account see: the oldest is not theirs.
      organizations: createSupabaseQueryBuilder({
        data: [
          { id: 'org-al-shifa', name: 'Al Shifa Pharmacy', slug: 'al-shifa', city: null, notes: null, created_at: '2026-04-27' },
          { id: 'org-mine', name: 'QA Test Pharmacy', slug: 'qa', city: null, notes: null, created_at: '2026-11-25' },
        ],
        error: null,
      }),
      pharmacy_facility_profiles: createSupabaseQueryBuilder({ data: null, error: null }),
      organization_staff_members: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_dispensing_tasks: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_inventory_items: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_claims: createSupabaseQueryBuilder({ data: [], error: null }),
      pharmacy_settings: createSupabaseQueryBuilder({ data: [], error: null }),
    };
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      const builder = tables[table];
      if (!builder) throw new Error(`Unexpected table ${table}`);
      return builder;
    }) as never);
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.data?.organization).not.toBeNull());
    expect(result.current.data?.organization?.id).toBe('org-mine');
    expect(tables.organization_members.eq).toHaveBeenCalledWith('user_id', 'pharmacist-1');
    expect(tables.organizations.in).toHaveBeenCalledWith('id', ['org-mine']);
    expect(tables.pharmacy_dispensing_tasks.eq).toHaveBeenCalledWith('organization_id', 'org-mine');
  });

  it('opens nothing for a signed-in person who is not a member of any pharmacy', async () => {
    const orgs = createSupabaseQueryBuilder({ data: [{ id: 'org-al-shifa', name: 'Al Shifa Pharmacy' }], error: null });
    vi.mocked(supabase.from).mockImplementation(((table: string) =>
      table === 'organization_members' ? createSupabaseQueryBuilder({ data: [], error: null }) : orgs) as never);
    const { result } = renderHook(() => usePharmacyPrescriptionQueue());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.organization ?? null).toBeNull();
    expect(orgs.select).not.toHaveBeenCalled();
  });
});
