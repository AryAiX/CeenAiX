import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { LabResults } from './Portal';
import { isLabSupervisorRole, resultCorrectionErrorKey } from './result-corrections';
import { labPortalData, labSample, labSampleTest } from './test-fixtures';

/**
 * QA-619 (Q9, B-L03): a lab supervisor corrects a released result. The correction is a new version
 * marked "corrected" with when, who, why and their licence number, and the original stays readable.
 */
const NOW = new Date('2026-12-08T08:00:00.000Z');
const refetch = vi.fn();

const me = (roleLabel: string) => ({ fullName: 'Test Lab User', roleLabel, isActive: true, memberSince: '2026-01-01T05:00:00.000Z', isMe: true });

const renderResults = ({
  role = 'supervisor',
  sample = {},
  test = {},
}: { role?: string; sample?: Partial<LabPortalSample>; test?: Partial<LabPortalSample['tests'][number]> } = {}) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      staff: [me(role), { ...me('supervisor'), fullName: 'Test Other Supervisor', isMe: false }],
      samples: [
        labSample({
          id: 'order-1',
          status: 'resulted',
          releasedAt: '2026-12-07T05:00:00.000Z',
          tests: [
            labSampleTest({ itemId: 'item-g', testName: 'Glucose', resultValue: '5.1', resultUnit: 'mmol/L', referenceMin: '3.9', referenceMax: '5.5', flag: 'N', ...test }),
          ],
          ...sample,
        }),
      ],
    }),
    loading: false,
    error: null,
    refetch,
  });
  render(
    <MemoryRouter>
      <LabResults />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const dialog = () => screen.getByRole('dialog', { name: 'Correct result: Glucose' });
const fill = (label: string, value: string) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const saveButton = () => within(dialog()).getByRole('button', { name: 'Save correction' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.mocked(supabase.rpc).mockResolvedValue({ data: { id: 'item-g' }, error: null } as never);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Correcting a released result (QA-619, Q9)', () => {
  it('offers "Correct result" on a released result to a lab supervisor only', () => {
    expect(within(renderResults({ role: 'technician' })).queryByRole('button', { name: 'Correct result' })).not.toBeInTheDocument();
  });

  it('does not offer it before release (the lab edits the result directly then)', () => {
    const page = renderResults({ sample: { releasedAt: null } });
    expect(within(page).queryByRole('button', { name: 'Correct result' })).not.toBeInTheDocument();
    expect(within(page).getByLabelText('Result for Glucose')).toBeEnabled();
  });

  it('saves the correction with the reason and licence, then tells the user and reloads', async () => {
    const page = renderResults({ role: ' Lab Supervisor ' });
    fireEvent.click(within(page).getByRole('button', { name: 'Correct result' }));

    expect(dialog()).toHaveTextContent('Current result: 5.1 mmol/L');
    expect(saveButton()).toBeDisabled();
    fill('Corrected value', '6.2');
    fill('Reason for the correction', 'Sample re-run after calibration');
    expect(saveButton()).toBeDisabled();
    fill('Your licence number', 'DHA-LAB-123');
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());

    await vi.waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('lab_correct_result', {
        p_item_id: 'item-g',
        p_result_value: '6.2',
        p_result_unit: 'mmol/L',
        p_flag: null,
        p_reason: 'Sample re-run after calibration',
        p_licence_number: 'DHA-LAB-123',
      })
    );
    expect(await within(page).findByText('Correction saved. The doctor has been told.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(refetch).toHaveBeenCalled();
  });

  it('will not save a correction that changes nothing', () => {
    renderResults();
    fireEvent.click(screen.getByRole('button', { name: 'Correct result' }));
    fill('Reason for the correction', 'Typo');
    fill('Your licence number', 'DHA-1');

    expect(dialog()).toHaveTextContent('This is the same as the current result.');
    expect(saveButton()).toBeDisabled();
  });

  it('warns when the corrected value is critical (the doctor gets an urgent alert)', () => {
    renderResults();
    fireEvent.click(screen.getByRole('button', { name: 'Correct result' }));
    fill('Flag', 'HH');

    expect(dialog()).toHaveTextContent('Critical value: the ordering doctor gets an urgent alert.');
  });

  it('shows a plain message when the database refuses', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'Only a supervisor of this lab can correct a released result.' } } as never);
    renderResults();
    fireEvent.click(screen.getByRole('button', { name: 'Correct result' }));
    fill('Corrected value', '6.2');
    fill('Reason for the correction', 'Re-run');
    fill('Your licence number', 'DHA-1');
    fireEvent.click(saveButton());

    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Only a lab supervisor can correct a released result.');
  });

  it('lets a supervisor open a doctor-reviewed order to correct it, but not a technician', () => {
    expect(within(renderResults({ sample: { status: 'reviewed' } })).getByRole('button', { name: 'Correct result' })).toBeInTheDocument();
    cleanup();
    expect(within(renderResults({ role: 'technician', sample: { status: 'reviewed' } })).queryByLabelText('Result for Glucose')).not.toBeInTheDocument();
  });

  it('shows "Corrected" with when, who, why and the licence, and the original on request', async () => {
    vi.mocked(supabase.from).mockReturnValue(
      createSupabaseQueryBuilder({
        data: [
          { version_no: 1, kind: 'original', result_value: '5.1', result_unit: 'mmol/L', flag: 'N', recorded_at: '2026-12-07T04:00:00.000Z', recorded_by_name: 'Test Tech', licence_number: null, reason: null },
          { version_no: 2, kind: 'corrected', result_value: '6.2', result_unit: 'mmol/L', flag: 'H', recorded_at: '2026-12-08T06:30:00.000Z', recorded_by_name: 'Test Supervisor', licence_number: 'DHA-LAB-123', reason: 'Re-run' },
        ],
        error: null,
      }) as never
    );
    const page = renderResults({
      role: 'technician',
      test: {
        resultValue: '6.2',
        flag: 'H',
        correctedAt: '2026-12-08T06:30:00.000Z',
        correctedByName: 'Test Supervisor',
        correctionReason: 'Re-run',
        correctionLicence: 'DHA-LAB-123',
      },
    });

    const note = within(page).getByTestId('result-correction');
    expect(note).toHaveTextContent('Corrected');
    expect(note).toHaveTextContent('Corrected on Dec 8 at 10:30 by Test Supervisor (licence DHA-LAB-123).');
    expect(note).toHaveTextContent('Reason: Re-run');
    fireEvent.click(within(note).getByRole('button', { name: 'Show the original and all versions' }));

    const versions = await within(note).findByTestId('result-versions');
    expect(supabase.from).toHaveBeenCalledWith('lab_result_versions');
    expect(within(versions).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Original: 5.1 mmol/L (Normal) · Dec 7 at 08:00',
      'Version 2: 6.2 mmol/L (High) · Dec 8 at 10:30 · Test Supervisor',
    ]);
  });

  it('shows the correction in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderResults({
      test: { correctedAt: '2026-12-08T06:30:00.000Z', correctedByName: 'Test Supervisor', correctionReason: 'Re-run', correctionLicence: 'DHA-1' },
    });
    const note = within(page).getByTestId('result-correction');
    expect(note).toHaveTextContent('مُصحّحة');
    expect(note).toHaveTextContent('السبب: Re-run');
    expect(within(page).getByRole('button', { name: 'تصحيح النتيجة' })).toBeInTheDocument();
  });
});

describe('Correction helpers (QA-619)', () => {
  it('matches the database list of supervisor roles', () => {
    expect(['supervisor', ' Pathologist ', 'LAB_MANAGER', 'lab director'].every(isLabSupervisorRole)).toBe(true);
    expect(['technician', 'courier', '', null, undefined].some(isLabSupervisorRole)).toBe(false);
  });

  it('maps database errors to plain messages', () => {
    expect(resultCorrectionErrorKey({ code: '42501' })).toBe('lab.resultCorrection.noPermission');
    expect(resultCorrectionErrorKey({ code: '22023' })).toBe('lab.resultCorrection.invalid');
    expect(resultCorrectionErrorKey({ code: 'P0001', message: 'The corrected result is the same as the current one.' })).toBe('lab.resultCorrection.same');
    expect(resultCorrectionErrorKey({ code: 'P0001', message: 'Only a released result is corrected; change this one in Results entry.' })).toBe('lab.resultCorrection.notReleased');
    expect(resultCorrectionErrorKey(new Error('network'))).toBe('lab.resultCorrection.failed');
  });
});
