import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalCriticalValue } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { LabResults } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

const sample = labSample({
  id: 'order-1',
  orderCode: 'LAB-CRIT-1',
  patientName: 'Test Patient Critical',
  status: 'resulted',
  criticalValue: 'Potassium: 6.9 mmol/L',
  tests: [
    labSampleTest({ itemId: 'item-k', testName: 'Potassium', resultValue: '6.9', flag: 'HH', statusCategory: 'critical' }),
    labSampleTest({ itemId: 'item-g', testName: 'Glucose', resultValue: '5.1' }),
  ],
});

const renderWith = (criticalValues: LabPortalCriticalValue[]) => {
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

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab results critical and clearing (QA-419)', () => {
  it('shows a critical result as waiting only while the doctor has not been told', () => {
    const page = renderWith([labCriticalValue({ labOrderItemId: 'item-k', status: 'pending' })]);

    expect(page).toHaveTextContent('Doctor not told yet: Potassium');
    expect(within(page).getByRole('button', { name: /LAB-CRIT-1/ })).toHaveTextContent('Critical — doctor not told');
  });

  it('stops showing it once the doctor was told', () => {
    const page = renderWith([labCriticalValue({ labOrderItemId: 'item-k', status: 'notified' })]);

    expect(page).toHaveTextContent('CriticalNone waiting');
    expect(page).not.toHaveTextContent(/CRITICAL UNNOTIFIED|Potassium: 6.9 mmol\/L/);
    expect(within(page).getByRole('button', { name: /LAB-CRIT-1/ })).toHaveTextContent('Resulted');
  });

  it('says a saved result cannot be emptied, instead of skipping it silently', () => {
    const page = renderWith([]);

    fireEvent.change(within(page).getByLabelText('Result for Glucose'), { target: { value: '' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Save results' }));

    expect(within(page).getByRole('alert')).toHaveTextContent("A saved result can't be emptied (Glucose). Enter the correct value instead. Nothing was saved.");
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderWith([labCriticalValue({ labOrderItemId: 'item-k', status: 'pending' })]);

    expect(page).toHaveTextContent('لم يُبلَّغ الطبيب بعد: Potassium');
  });
});
