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

import { useLabOpsPortal, type LabPortalSample } from '../../hooks';
import i18n from '../../i18n';
import { LabOrders } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

const order = (id: string, overrides: Partial<LabPortalSample>) =>
  labSample({ id, orderCode: `LAB-${id}`, patientName: `Test Patient ${id}`, tests: [labSampleTest({ itemId: `${id}-item` })], ...overrides });

const samples = [
  order('ordered', { status: 'ordered' }),
  order('processing', { status: 'processing' }),
  order('resulted', { status: 'resulted' }),
  order('released', { status: 'resulted', releasedAt: '2026-12-06T05:00:00.000Z' }),
  order('reviewed', { status: 'reviewed' }),
  order('told', { status: 'resulted', priority: 'Routine', criticalValue: 'Glucose: 31 mmol/L' }),
  order('waiting', { status: 'resulted', priority: 'Routine', criticalValue: 'Glucose: 32 mmol/L' }),
];

beforeEach(() => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples,
      criticalValues: [
        labCriticalValue({ id: 'cv-told', labOrderItemId: 'told-item', status: 'notified' }),
        labCriticalValue({ id: 'cv-waiting', labOrderItemId: 'waiting-item', status: 'pending' }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderOrders = () => {
  render(
    <MemoryRouter>
      <LabOrders />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const shown = (page: HTMLElement) =>
  within(page)
    .queryAllByRole('article')
    .map((card) => within(card).getByText(/^Test Patient /).textContent);

describe('Lab orders tabs (QA-411)', () => {
  it('puts every order in a tab by its real stage', () => {
    const page = renderOrders();

    fireEvent.click(within(page).getByRole('button', { name: 'Results ready (3)' }));
    expect(shown(page)).toEqual(['Test Patient resulted', 'Test Patient told', 'Test Patient waiting']);

    fireEvent.click(within(page).getByRole('button', { name: /Completed \(2\)/ }));
    expect(shown(page)).toEqual(['Test Patient released', 'Test Patient reviewed']);

    fireEvent.click(within(page).getByRole('button', { name: /In progress \(1\)/ }));
    expect(shown(page)).toEqual(['Test Patient processing']);
  });

  it('has no "Review Each" button that does nothing', () => {
    const page = renderOrders();

    expect(within(page).queryByRole('button', { name: 'Review Each' })).not.toBeInTheDocument();
  });

  it('shows the red critical accent only while the doctor has not been told', () => {
    const page = renderOrders();
    fireEvent.click(within(page).getByRole('button', { name: 'Results ready (3)' }));

    const cardOf = (patient: string) => within(page).getByText(patient).closest('article') as HTMLElement;
    expect(cardOf('Test Patient waiting').className).toContain('border-red-200');
    expect(cardOf('Test Patient told').className).not.toContain('border-red-200');
  });

  it('shows the tabs in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderOrders();

    expect(within(page).getByRole('button', { name: 'النتائج جاهزة (٣)' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: /مكتملة \(٢\)/ })).toBeInTheDocument();
  });
});
