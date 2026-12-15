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

import { useLabOpsPortal, type LabPortalCriticalValue, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

const resulted = labSample({
  id: 'order-1',
  orderCode: 'LAB-RES-1',
  patientName: 'Test Patient Release',
  status: 'resulted',
  tests: [labSampleTest({ itemId: 'item-g', testName: 'Glucose', resultValue: '5.1', referenceMin: '3.9', referenceMax: '5.5' })],
});

const renderWith = (sample: LabPortalSample = resulted, criticalValues: LabPortalCriticalValue[] = []) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples: [sample], criticalValues }),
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

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results release (QA-417)', () => {
  it('has one honest "Release results" button, not two that do the same thing', () => {
    const page = renderWith();

    expect(within(page).getByRole('button', { name: 'Release results' })).toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /Verify & Release|Release & Notify Doctor/ })).not.toBeInTheDocument();
  });

  it('asks for confirmation, saying the patient will be notified', () => {
    const page = renderWith();

    fireEvent.click(within(page).getByRole('button', { name: 'Release results' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/each patient will be notified/)).toBeInTheDocument();
    expect(within(dialog).getByText('Test Patient Release')).toBeInTheDocument();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('releases after confirmation and reports it', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { id: 'order-1', results_released_at: '2026-12-07T08:00:00.000Z' },
      error: null,
    } as never);
    const page = renderWith();
    fireEvent.click(within(page).getByRole('button', { name: 'Release results' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Release' }));

    expect(await within(dialog).findByText('Released 1 of 1.')).toBeInTheDocument();
    expect(supabase.rpc).toHaveBeenCalledWith('lab_release_order', { target_order_id: 'order-1' });
    expect(page).not.toHaveTextContent(/verified|requesting doctor will be notified/i);
  });

  it('needs the results saved first', () => {
    const page = renderWith();

    fireEvent.change(within(page).getByLabelText('Result for Glucose'), { target: { value: '5.3' } });

    expect(within(page).getByRole('button', { name: 'Release results' })).toBeDisabled();
    expect(within(page).getByText('Save the results before releasing them.')).toBeInTheDocument();
  });

  it('waits until the doctor is told about a critical value', () => {
    const critical = labSample({
      ...resulted,
      tests: [labSampleTest({ itemId: 'item-c', testName: 'Glucose', resultValue: '31', flag: 'HH', statusCategory: 'critical' })],
    });
    const page = renderWith(critical, [labCriticalValue({ labOrderItemId: 'item-c', status: 'pending' })]);

    expect(within(page).getByRole('button', { name: 'Release results' })).toBeDisabled();
    expect(within(page).getByText('Tell the doctor about the critical value first')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderWith();

    expect(within(page).getByRole('button', { name: 'إصدار النتائج' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'حفظ النتائج' })).toBeInTheDocument();
  });
});
