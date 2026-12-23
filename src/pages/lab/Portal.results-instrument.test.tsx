import { fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabPortalData, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { instrumentQcStatus, resultInstrumentOptions } from './result-instrument';
import { labEquipment, labPortalData, labQcRun, labSample, labSampleTest } from './test-fixtures';

/**
 * QA-608 (B-L03): each result records the instrument it ran on (QA-418 removed a picker that was
 * saved nowhere), with the instrument's real latest QC run and a warning when QC failed today.
 */
const NOW = new Date('2026-12-08T08:00:00.000Z'); // 12:00 in Dubai

const equipment = [
  labEquipment({ id: 'eq-chem', name: 'Chem Analyser', status: 'online' }),
  labEquipment({ id: 'eq-haem', name: 'Haem Analyser', status: 'online' }),
  labEquipment({ id: 'eq-off', name: 'Old Analyser', status: 'offline' }),
  labEquipment({ id: 'eq-ct', name: 'CT Scanner', status: 'online', department: 'radiology' }),
];

const renderResults = (
  sampleOverrides: Partial<LabPortalSample> = {},
  testOverrides: Partial<LabPortalSample['tests'][number]> = {},
  dataOverrides: Partial<LabPortalData> = {}
) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      equipment,
      qcRuns: [labQcRun({ id: 'qc-chem', instrumentName: 'Chem Analyser', lotNumber: 'LOT-7', runAt: '2026-12-08T04:30:00.000Z' })],
      samples: [
        labSample({
          id: 'order-1',
          status: 'processing',
          tests: [
            labSampleTest({ itemId: 'item-k', testName: 'Potassium', resultValue: null, resultUnit: 'mmol/L', status: 'processing', ...testOverrides }),
          ],
          ...sampleOverrides,
        }),
      ],
      ...dataOverrides,
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const picker = (page: HTMLElement) => within(page).getByRole('combobox', { name: 'Instrument for Potassium' });
const save = (page: HTMLElement) => fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-k', status: 'resulted' }, error: null } as never);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Result instrument (QA-608, B-L03)', () => {
  it("lists only the lab's online laboratory instruments", () => {
    const page = renderResults();
    const options = within(picker(page)).getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Instrument: not recorded', 'Chem Analyser', 'Haem Analyser']);
    expect(picker(page)).toHaveValue('');
  });

  it('saves the instrument with the result', async () => {
    const page = renderResults();
    fireEvent.change(within(page).getByLabelText('Result for Potassium'), { target: { value: '4.4' } });
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });
    save(page);

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', expect.objectContaining({ result_value: '4.4', p_equipment_id: 'eq-chem' }))
    );
  });

  it('saves a change of instrument alone on a saved result, and asks to save before release', async () => {
    const page = renderResults({}, { resultValue: '4.2', status: 'resulted', equipmentId: 'eq-chem' });
    expect(picker(page)).toHaveValue('eq-chem');
    fireEvent.change(picker(page), { target: { value: 'eq-haem' } });
    expect(within(page).getByRole('button', { name: 'Release results' })).toBeDisabled();
    save(page);

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('lab_record_item_result', expect.objectContaining({ result_value: '4.2', p_equipment_id: 'eq-haem' }))
    );
  });

  it('asks for the result before saving an instrument on a test without one', async () => {
    const page = renderResults();
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });
    save(page);

    expect(await within(page).findByRole('alert')).toHaveTextContent('Enter a result before recording its instrument: Potassium.');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("shows the chosen instrument's latest QC run, with no warning when it passed today", () => {
    const page = renderResults();
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });

    expect(within(page).getByTestId('result-instrument-qc')).toHaveTextContent(/Latest QC: Passed · .*08:30 · lot LOT-7/);
    expect(within(page).queryByText(/QC failed today/)).not.toBeInTheDocument();
    expect(within(page).queryByText('No QC run today on this instrument.')).not.toBeInTheDocument();
  });

  it('warns when the latest QC today failed', () => {
    const page = renderResults({}, {}, {
      qcRuns: [
        labQcRun({ id: 'qc-old', instrumentName: 'Chem Analyser', status: 'passed', runAt: '2026-12-08T04:00:00.000Z' }),
        labQcRun({ id: 'qc-new', instrumentName: 'Chem Analyser', status: 'failed', lotNumber: 'LOT-9', runAt: '2026-12-08T06:00:00.000Z' }),
      ],
    });
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });

    expect(within(page).getByRole('alert')).toHaveTextContent('QC failed today on Chem Analyser. Check the QC before you use or release these results.');
    expect(within(page).getByTestId('result-instrument-qc')).toHaveTextContent(/Latest QC: Failed .*lot LOT-9/);
  });

  it('says when QC failed earlier today but the latest run did not', () => {
    const page = renderResults({}, {}, {
      qcRuns: [
        labQcRun({ id: 'qc-fail', instrumentName: 'Chem Analyser', status: 'failed', runAt: '2026-12-08T04:00:00.000Z' }),
        labQcRun({ id: 'qc-pass', instrumentName: 'Chem Analyser', status: 'passed', runAt: '2026-12-08T06:00:00.000Z' }),
      ],
    });
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });

    expect(within(page).queryByRole('alert')).not.toBeInTheDocument();
    expect(page).toHaveTextContent('QC failed earlier today; the latest run did not fail.');
  });

  it('says when the instrument has no QC today, or none at all', () => {
    const page = renderResults({}, {}, {
      qcRuns: [labQcRun({ instrumentName: 'Chem Analyser', runAt: '2026-12-07T05:00:00.000Z' })],
    });
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });
    expect(page).toHaveTextContent('No QC run today on this instrument.');

    fireEvent.change(picker(page), { target: { value: 'eq-haem' } });
    expect(page).toHaveTextContent('No QC run recorded on this instrument.');
  });

  it('keeps a saved instrument that is no longer online, marked as such', () => {
    const page = renderResults({}, { resultValue: '4.2', status: 'resulted', equipmentId: 'eq-off' });

    expect(picker(page)).toHaveValue('eq-off');
    expect(within(picker(page)).getByRole('option', { name: 'Old Analyser (not online)' })).toBeInTheDocument();
    expect(page).toHaveTextContent('This instrument is not online now.');
  });

  it('shows the instrument of a released result read-only', () => {
    const page = renderResults(
      { status: 'resulted', releasedAt: '2026-12-08T06:00:00.000Z' },
      { resultValue: '4.2', status: 'resulted', equipmentId: 'eq-chem' }
    );
    expect(picker(page)).toBeDisabled();
    expect(picker(page)).toHaveValue('eq-chem');
  });

  it('explains a refused instrument in plain words', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'This instrument is not online. Choose an online instrument.' },
    } as never);
    const page = renderResults();
    fireEvent.change(within(page).getByLabelText('Result for Potassium'), { target: { value: '4.4' } });
    fireEvent.change(picker(page), { target: { value: 'eq-chem' } });
    save(page);

    expect(await within(page).findByRole('alert')).toHaveTextContent('This instrument is not online. Choose an online instrument.');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults();
    const select = within(page).getByRole('combobox', { name: 'جهاز فحص Potassium' });
    expect(within(select).getAllByRole('option')[0]).toHaveTextContent('الجهاز: غير مسجل');
  });
});

describe('result instrument helpers (QA-608)', () => {
  it('works out the QC day in Dubai time', () => {
    // 21:30 UTC on 7 Dec is 01:30 on 8 Dec in Dubai: a run "today".
    const runs = [labQcRun({ instrumentName: 'Chem Analyser', status: 'failed', runAt: '2026-12-07T21:30:00.000Z' })];
    expect(instrumentQcStatus('Chem Analyser', runs, '2026-12-08')).toMatchObject({ failedToday: true, ranToday: true });
    expect(instrumentQcStatus('Chem Analyser', runs, '2026-12-09')).toMatchObject({ failedToday: false, ranToday: false });
    expect(instrumentQcStatus('Other', runs, '2026-12-08').latest).toBeNull();
  });

  it('ignores imaging QC runs with the same name', () => {
    const runs = [labQcRun({ instrumentName: 'Chem Analyser', department: 'radiology', status: 'failed', runAt: '2026-12-08T05:00:00.000Z' })];
    expect(instrumentQcStatus('Chem Analyser', runs, '2026-12-08')).toMatchObject({ latest: null, failedToday: false });
  });

  it('adds the saved instrument when it is not online', () => {
    expect(resultInstrumentOptions(equipment, 'eq-off').map((option) => [option.name, option.notOnline])).toEqual([
      ['Chem Analyser', false],
      ['Haem Analyser', false],
      ['Old Analyser', true],
    ]);
    expect(resultInstrumentOptions(equipment, 'eq-chem')).toHaveLength(2);
  });
});
