import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});
vi.mock('../../lib/csv-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/csv-export')>();
  return { ...actual, downloadCsv: vi.fn() };
});

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, toCsv, type CsvCell } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import { LabQueue } from './Portal';
import { labQueueExportTable, labQueueFileName, queueDepartments, sampleMatchesDepartment } from './queue-export';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

/**
 * QA-607 (B-L01): the queue export is back, made safe (QA-397 removed a one-click export of
 * patient, doctor and clinic details with no formula protection), and the department filter is
 * back from the test catalogue (QA-398 removed one guessed from test names).
 */
const sample = (id: string, patientName: string, departments: Array<string | null>, overrides: Partial<LabPortalSample> = {}) =>
  labSample({
    id,
    orderCode: `LAB-${id}`,
    patientName,
    tests: departments.map((department, index) =>
      labSampleTest({ itemId: `${id}-item-${index}`, testName: `Test ${id} ${index}`, department })
    ),
    ...overrides,
  });

const samples = () => [
  sample('a', '=HYPERLINK("http://x","click")', ['hematology']),
  sample('b', 'Test Patient Chem', ['chemistry']),
  sample('c', 'Test Patient Mixed', ['hematology', null]),
  sample('d', 'Test Patient Custom', [null]),
];

const renderQueue = (list: LabPortalSample[] = samples()) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: list }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabQueue />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const rowsDownloaded = () => vi.mocked(downloadCsv).mock.calls[0]?.[1] as CsvCell[][];

beforeEach(() => {
  vi.mocked(supabase.rpc).mockResolvedValue({ data: 4, error: null } as never);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue export (QA-607, B-L01)', () => {
  it('asks first, records the export for the rows shown, then downloads Excel-safe cells', async () => {
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));

    const dialog = await screen.findByRole('dialog', { name: 'Export the queue' });
    expect(dialog).toHaveTextContent('4 samples (the rows your filters show).');
    expect(dialog).toHaveTextContent(/recorded under your name/);
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(await within(dialog).findByText('Downloaded 4 samples.')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('lab_record_queue_export', { p_order_ids: ['a', 'b', 'c', 'd'] });
    expect(vi.mocked(supabase.rpc).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(downloadCsv).mock.invocationCallOrder[0]);
    expect(vi.mocked(downloadCsv).mock.calls[0][0]).toBe(`lab-queue-qa-lab-${clinicTodayKey()}.csv`);
    const csv = toCsv(rowsDownloaded());
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it('downloads nothing when the export is refused', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'Only orders assigned to your lab can be exported.' } } as never);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('You can export only orders assigned to your lab.');
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('records and downloads nothing when cancelled', async () => {
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('cannot export an empty queue', () => {
    const page = renderQueue([]);
    expect(within(page).getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  });

  it('exports every row the filters show, not only the first 50 on screen', async () => {
    const many = Array.from({ length: 60 }, (_, index) => sample(`s${index}`, `Test Patient ${index}`, ['chemistry']));
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 60, error: null } as never);
    const page = renderQueue(many);
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('60 samples');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    await within(dialog).findByText('Downloaded 60 samples.');
    expect(rowsDownloaded()).toHaveLength(61);
  });

  it('shows the count in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('button', { name: 'تصدير CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'تصدير قائمة العينات' });
    expect(dialog).toHaveTextContent('٤ عينات');
    expect(dialog).toHaveAttribute('dir', 'rtl');
  });
});

describe('Lab queue department filter (QA-607, B-L01)', () => {
  it('lists the catalogue departments in the queue and filters by one', () => {
    const page = renderQueue();
    const group = within(page).getByRole('radiogroup', { name: 'Department' });
    expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      'All departments',
      'Chemistry',
      'Haematology',
      'Not in the test catalogue',
    ]);
    expect(within(group).getByRole('radio', { name: 'All departments' })).toBeChecked();

    fireEvent.click(within(group).getByRole('radio', { name: 'Haematology' }));
    expect(within(page).getByText('Test Patient Mixed')).toBeInTheDocument();
    expect(within(page).queryByText('Test Patient Chem')).not.toBeInTheDocument();
    expect(within(page).queryByText('Test Patient Custom')).not.toBeInTheDocument();

    fireEvent.click(within(group).getByRole('radio', { name: 'Not in the test catalogue' }));
    expect(within(page).getByText('Test Patient Custom')).toBeInTheDocument();
    expect(within(page).getByText('Test Patient Mixed')).toBeInTheDocument();
    expect(within(page).queryByText('Test Patient Chem')).not.toBeInTheDocument();

    fireEvent.click(within(page).getAllByRole('button', { name: 'Reset' })[0]);
    expect(within(group).getByRole('radio', { name: 'All departments' })).toBeChecked();
    expect(within(page).getByText('Test Patient Chem')).toBeInTheDocument();
  });

  it('exports only the department chosen', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: 1, error: null } as never);
    const page = renderQueue();
    fireEvent.click(within(page).getByRole('radio', { name: 'Chemistry' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('1 sample (the rows your filters show).');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));

    await within(dialog).findByText('Downloaded 1 sample.');
    expect(supabase.rpc).toHaveBeenCalledWith('lab_record_queue_export', { p_order_ids: ['b'] });
  });

  it('has no department filter when no test is in the catalogue', () => {
    const page = renderQueue([sample('x', 'Test Patient Hb', [null])]);
    expect(within(page).queryByRole('radiogroup', { name: 'Department' })).not.toBeInTheDocument();
    expect(within(page).getByText('Test Patient Hb')).toBeInTheDocument();
  });
});

describe('queue export helpers (QA-607)', () => {
  it('builds the table with translated headers, Dubai times and departments', () => {
    const rows = labQueueExportTable(
      [
        sample('a', 'Test Patient', ['hematology', 'chemistry'], {
          orderedAt: '2026-12-04T21:30:00.000Z',
          receivedAt: null,
          priority: 'STAT',
          tatMinutes: 75,
        }),
      ],
      i18n.t
    );
    expect(rows[0]).toEqual([
      'Order', 'Patient', 'Age', 'Gender', 'Doctor', 'Clinic', 'Tests', 'Departments',
      'Priority', 'Stage', 'Ordered (Dubai time)', 'Received (Dubai time)', 'Turnaround (minutes)', 'Technician',
    ]);
    expect(rows[1][0]).toBe('LAB-a');
    expect(rows[1][6]).toBe('Test a 0; Test a 1');
    expect(rows[1][7]).toBe('Haematology; Chemistry');
    expect(rows[1][8]).toBe('STAT');
    expect(rows[1][10]).toBe('2026-12-05 01:30');
    expect(rows[1][11]).toBe('');
    expect(rows[1][12]).toBe(75);
  });

  it('names the file after the lab and the Dubai day', () => {
    expect(labQueueFileName('QA Lab/1', new Date('2026-12-22T21:00:00.000Z'))).toBe('lab-queue-qa-lab-1-2026-12-23.csv');
    expect(labQueueFileName(null, new Date('2026-12-22T19:00:00.000Z'))).toBe('lab-queue-2026-12-22.csv');
  });

  it('matches departments from the catalogue only', () => {
    const list = samples();
    expect(queueDepartments(list)).toEqual({ departments: ['chemistry', 'hematology'], hasUncatalogued: true });
    expect(list.filter((item) => sampleMatchesDepartment(item, 'hematology')).map((item) => item.id)).toEqual(['a', 'c']);
    expect(list.filter((item) => sampleMatchesDepartment(item, 'none')).map((item) => item.id)).toEqual(['c', 'd']);
    expect(list.filter((item) => sampleMatchesDepartment(item, 'all'))).toHaveLength(4);
  });
});
