import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabQueue } from './Portal';
import { labCriticalValue, labPortalData, labSample, labSampleTest } from './test-fixtures';

let restoreScreen: () => void = () => undefined;

const ready = labSample({
  id: 'ready',
  orderCode: 'LAB-READY',
  patientName: 'Test Patient Ready',
  status: 'processing',
  tests: [labSampleTest({ itemId: 'ready-item', testName: 'Glucose' })],
});
const critical = labSample({
  id: 'critical',
  orderCode: 'LAB-CRIT',
  patientName: 'Test Patient Critical',
  priority: 'STAT',
  tests: [labSampleTest({ itemId: 'crit-item', testName: 'Potassium', flag: 'HH', statusCategory: 'critical' })],
});

const renderQueue = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [ready, critical],
      criticalValues: [labCriticalValue({ labOrderItemId: 'crit-item', status: 'pending' })],
    }),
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

beforeEach(() => {
  restoreScreen = mockScreen(true);
});

afterEach(async () => {
  restoreScreen();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab queue on a phone (QA-405)', () => {
  it('shows one card per sample and no wide table', () => {
    const page = renderQueue();

    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
    const cards = within(page).getAllByTestId('lab-queue-card');
    expect(cards).toHaveLength(2);
    // STAT first (QA-403).
    expect(cards[0]).toHaveAccessibleName('Test Patient Critical');
  });

  it('puts status, priority, critical tag and the actions on the card', () => {
    const page = renderQueue();

    const card = within(page).getByRole('listitem', { name: 'Test Patient Critical' });
    expect(card).toHaveTextContent('⚡ STAT');
    expect(card).toHaveTextContent('Resulted');
    expect(card).toHaveTextContent('Critical — doctor not told');
    expect(within(card).getByRole('checkbox', { name: 'Select sample LAB-CRIT' })).toBeDisabled();

    const readyCard = within(page).getByRole('listitem', { name: 'Test Patient Ready' });
    expect(within(readyCard).getByRole('button', { name: 'View sample LAB-READY' })).toBeInTheDocument();
  });

  it('folds the filters away behind a button', () => {
    const page = renderQueue();

    expect(within(page).queryByRole('searchbox', { name: 'Search samples' })).not.toBeInTheDocument();
    const toggle = within(page).getByRole('button', { name: 'Search and filters' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);

    expect(within(page).getByRole('button', { name: 'Hide search and filters' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(within(page).getByRole('searchbox', { name: 'Search samples' }), { target: { value: 'ready' } });
    expect(within(page).getAllByTestId('lab-queue-card')).toHaveLength(1);
  });

  it('keeps the table on a wide screen', () => {
    restoreScreen();
    restoreScreen = mockScreen(false);
    const page = renderQueue();

    expect(within(page).getByRole('table')).toBeInTheDocument();
    expect(within(page).queryByTestId('lab-queue-card')).not.toBeInTheDocument();
    expect(within(page).getByRole('searchbox', { name: 'Search samples' })).toBeInTheDocument();
  });

  it('is in Arabic with logical classes only', async () => {
    await i18n.changeLanguage('ar');
    const page = renderQueue();

    fireEvent.click(within(page).getByRole('button', { name: 'البحث والتصفية' }));
    expect(within(page).getByRole('complementary', { name: 'تصفية قائمة الانتظار' })).toBeInTheDocument();
    const classes = Array.from(page.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.join(' ')).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r)(-|\s|$)/);
  });
});
