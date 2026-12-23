import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsuranceFraudAlert, type InsurancePortalData } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsuranceFraudDetection, InsurancePortal, InsuranceRiskAnalytics } from './Portal';

/**
 * QA-604 (B-I03): "Savings found" from real amounts. The reviewer may record the amount recovered or
 * prevented when resolving a fraud alert; Risk Analytics adds up only those recorded amounts.
 */
const alert = (id: string, overrides: Partial<InsuranceFraudAlert> = {}): InsuranceFraudAlert => ({
  id,
  externalRef: `FRD-${id}`,
  subjectName: `Clinic ${id}`,
  subjectType: 'provider',
  reason: 'Repeat claims',
  score: 80,
  exposureAmountAed: 9000,
  severity: 'high',
  status: 'open',
  ...overrides,
});

const portalData = (fraudAlerts: InsuranceFraudAlert[]): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations: [],
  claims: [],
  members: [],
  fraudAlerts,
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
});

const refetch = vi.fn();
const rpc = () => vi.mocked(supabase.rpc);
const mockData = (fraudAlerts: InsuranceFraudAlert[]) =>
  vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData(fraudAlerts), loading: false, error: null, refetch });

beforeEach(() => {
  refetch.mockReset();
  rpc().mockReset();
  rpc().mockImplementation(((_name: string, args?: Record<string, unknown>) =>
    Promise.resolve({ data: { id: args?.p_alert_id }, error: null })) as never);
});

const renderWith = (ui: JSX.Element) => render(<MemoryRouter>{ui}</MemoryRouter>);

const openResolve = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  return within(screen.getByRole('dialog', { name: 'Resolve fraud alert' }));
};

describe('Resolving a fraud alert records the amount saved (QA-604)', () => {
  beforeEach(() => mockData([alert('1')]));

  it('has an optional "Amount saved" field and sends it with the note', async () => {
    renderWith(<InsurancePortal />);
    const dialog = openResolve();
    const amount = dialog.getByLabelText('Amount saved (AED), optional');
    expect(amount).toHaveAccessibleDescription('What was recovered or prevented. Leave empty if nothing was saved.');
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'Duplicate billing stopped' } });
    fireEvent.change(amount, { target: { value: '1250.5' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: '1',
      p_status: 'resolved',
      p_resolution_note: 'Duplicate billing stopped',
      p_savings_amount_aed: 1250.5,
    });
  });

  it('can be left empty (no amount sent)', async () => {
    renderWith(<InsurancePortal />);
    const dialog = openResolve();
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'False alarm' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: '1',
      p_status: 'resolved',
      p_resolution_note: 'False alarm',
    });
  });

  it('refuses a negative amount', () => {
    renderWith(<InsurancePortal />);
    const dialog = openResolve();
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'n' } });
    const amount = dialog.getByLabelText('Amount saved (AED), optional');
    fireEvent.change(amount, { target: { value: '-5' } });
    expect(amount).toHaveAttribute('aria-invalid', 'true');
    expect(amount).toHaveAccessibleDescription('Enter 0 or more.');
    expect(dialog.getByRole('button', { name: 'Resolve' })).toBeDisabled();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('shows a plain message when the database refuses the amount', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc().mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'The amount saved must be between 0 and 9,999,999,999.99 AED.' },
    } as never);
    renderWith(<InsurancePortal />);
    const dialog = openResolve();
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'n' } });
    fireEvent.change(dialog.getByLabelText('Amount saved (AED), optional'), { target: { value: '10' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('The amount saved must be between 0 and 9,999,999,999.99 AED.');
    expect(refetch).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe('A resolved fraud alert shows the amount saved (QA-604)', () => {
  it('shows it when recorded, and nothing when not', () => {
    mockData([
      alert('1', { status: 'resolved', resolvedAt: '2026-12-01T06:00:00.000Z', resolutionNote: 'Stopped', savingsAmountAed: 1250.5 }),
      alert('2', { status: 'resolved', resolvedAt: '2026-12-01T06:00:00.000Z', resolutionNote: 'False alarm', savingsAmountAed: null }),
    ]);
    renderWith(<InsuranceFraudDetection />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Alert status' })).getByRole('button', { name: /^Resolved 2$/ }));
    const savings = screen.getAllByTestId('fraud-savings');
    expect(savings).toHaveLength(1);
    expect(savings[0]).toHaveTextContent(/^Amount saved: AED\s?1,250\.50$/);
  });
});

describe('"Savings found" adds up only recorded amounts (QA-604)', () => {
  it('adds the amounts recorded on resolved alerts, never the amount at risk', () => {
    mockData([
      alert('1', { status: 'resolved', savingsAmountAed: 1250.5 }),
      alert('2', { status: 'resolved', savingsAmountAed: 500 }),
      alert('3', { status: 'resolved', savingsAmountAed: null }),
      alert('4', { status: 'open' }),
      alert('5', { status: 'investigating' }),
    ]);
    renderWith(<InsuranceRiskAnalytics />);
    const card = screen.getByTestId('risk-savings');
    expect(card).toHaveTextContent('Savings found');
    expect(card).toHaveTextContent(/AED\s?1,750\.50/);
    expect(card).toHaveTextContent('Recovered or prevented, recorded on 2 resolved alerts');
    expect(card).not.toHaveTextContent(/45,000|9,000/);
  });

  it('shows "—" until an amount is recorded', () => {
    mockData([alert('1', { status: 'resolved', savingsAmountAed: null }), alert('2')]);
    renderWith(<InsuranceRiskAnalytics />);
    const card = screen.getByTestId('risk-savings');
    expect(card).toHaveTextContent('—');
    expect(card).toHaveTextContent('No amounts recorded yet. Add one when you resolve a fraud alert.');
  });
});

describe('"Savings found" in Arabic (QA-604)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the card and the amount field in Arabic', () => {
    mockData([alert('1', { status: 'resolved', savingsAmountAed: 300 }), alert('2'), alert('3', { status: 'resolved', savingsAmountAed: 200 }), alert('4', { status: 'resolved', savingsAmountAed: 100 })]);
    const { unmount } = renderWith(<InsuranceRiskAnalytics />);
    const card = screen.getByTestId('risk-savings');
    expect(card).toHaveTextContent('المبالغ الموفَّرة');
    expect(card).toHaveTextContent('٦٠٠');
    expect(card).toHaveTextContent('مسجلة على ٣ تنبيهات مغلقة');
    unmount();

    renderWith(<InsurancePortal />);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('insurance.fraud.resolve') }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByLabelText('المبلغ الذي تم توفيره (درهم)، اختياري')).toBeInTheDocument();
  });
});
