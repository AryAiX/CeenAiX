import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsuranceClaim, type InsurancePortalData } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsuranceClaims } from './Portal';
import { claimPaymentErrorKey, claimPaymentState } from './claim-payments';

/**
 * QA-617 (Q5, B-I07): claim payment targets (manager decision, 24 Dec 2026): 45 days after the
 * first submission, 30 days after a resubmission. The database sets the due date; the insurer
 * records the payment of an approved claim.
 */
const NOW = new Date('2026-12-24T08:00:00.000Z'); // 12:00 in Dubai

const claim = (id: string, status: InsuranceClaim['status'], extra: Partial<InsuranceClaim> = {}): InsuranceClaim => ({
  id,
  externalRef: `CL-${id}`,
  patientName: `Patient ${id}`,
  planName: 'Gold',
  planTier: null,
  claimType: 'consultation',
  providerName: 'Test Clinic',
  amountAed: 500,
  status,
  submittedAt: '2026-12-01T06:00:00.000Z',
  adjudicatedAt: status === 'approved' || status === 'denied' ? '2026-12-02T06:00:00.000Z' : null,
  adjudicationNote: status === 'denied' ? 'Not covered' : null,
  resubmittedAt: null,
  paymentDueAt: '2027-01-15T06:00:00.000Z',
  paidAt: null,
  ...extra,
});

const portalData = (claims: InsuranceClaim[]): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations: [],
  claims,
  members: [],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
});

let refetch: ReturnType<typeof vi.fn>;
const show = (claims: InsuranceClaim[]) => {
  refetch = vi.fn();
  vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData(claims), loading: false, error: null, refetch });
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <InsuranceClaims />
    </MemoryRouter>
  );

const rowOf = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement;
const openTab = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

const standardClaims = () => [
  claim('DUE', 'approved'),
  claim('LATE', 'approved', { paymentDueAt: '2026-12-20T06:00:00.000Z' }),
  claim('PAID', 'approved', { paidAt: '2026-12-10T08:00:00.000Z' }),
  claim('PAIDLATE', 'approved', { paymentDueAt: '2026-12-05T06:00:00.000Z', paidAt: '2026-12-10T08:00:00.000Z' }),
  claim('DENIED', 'denied', { paymentDueAt: '2026-12-01T06:00:00.000Z' }),
  claim('OPENLATE', 'under_review', { paymentDueAt: '2026-12-22T06:00:00.000Z' }),
  claim('RESUB', 'appealed', { resubmittedAt: '2026-12-20T06:00:00.000Z', paymentDueAt: '2027-01-19T06:00:00.000Z' }),
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.mocked(supabase.rpc).mockReset();
  show(standardClaims());
});

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

describe('Claim payment state (QA-617 helpers)', () => {
  it('works out where each claim stands against its target', () => {
    const now = NOW.getTime();
    const byId = Object.fromEntries(standardClaims().map((c) => [c.id, claimPaymentState(c, now)]));
    expect(byId).toEqual({
      DUE: 'due',
      LATE: 'overdue',
      PAID: 'paid',
      PAIDLATE: 'paidLate',
      DENIED: 'none',
      OPENLATE: 'overdue',
      RESUB: 'due',
    });
    expect(claimPaymentState(claim('X', 'submitted', { paymentDueAt: null }), now)).toBe('unknown');
  });

  it('turns database refusals into page messages', () => {
    expect(claimPaymentErrorKey({ code: '42501' })).toBe('insurance.claimPayment.noPermission');
    expect(claimPaymentErrorKey({ code: '22023' })).toBe('insurance.claimPayment.badDate');
    expect(claimPaymentErrorKey({ code: 'P0001', message: 'This claim is already marked as paid.' })).toBe('insurance.claimPayment.alreadyPaid');
    expect(claimPaymentErrorKey({ code: 'P0001', message: 'Only an approved claim can be marked as paid.' })).toBe('insurance.claimPayment.notApproved');
    expect(claimPaymentErrorKey(new Error('x'))).toBe('insurance.claimPayment.failed');
  });
});

describe('Claims page payment targets (QA-617)', () => {
  it('states the targets, with no "DHA requires"', () => {
    renderPage();
    expect(screen.getByTestId('claim-payment-targets')).toHaveTextContent(
      'Payment targets: 45 days after the first submission, 30 days after a resubmission.'
    );
    expect(screen.queryByText(/DHA/)).not.toBeInTheDocument();
  });

  it('shows each claim against its target in a Payment column', () => {
    renderPage();
    openTab(/^All/);
    expect(screen.getByRole('columnheader', { name: 'Payment' })).toBeInTheDocument();
    const payment = (ref: string) => within(rowOf(ref)).getByTestId('claim-payment');
    expect(payment('CL-DUE')).toHaveTextContent('Pay by Jan 15, 2027');
    expect(payment('CL-DUE')).toHaveTextContent('Target: 45 days from submission');
    expect(payment('CL-LATE')).toHaveTextContent('Payment overdue (due Dec 20, 2026)');
    expect(payment('CL-PAID')).toHaveTextContent('Paid Dec 10, 2026');
    expect(payment('CL-PAIDLATE')).toHaveTextContent('Paid late, Dec 10, 2026');
    expect(payment('CL-RESUB')).toHaveTextContent('Target: 30 days from resubmission');
    expect(within(rowOf('CL-DENIED')).queryByTestId('claim-payment')).not.toBeInTheDocument();
  });

  it('has a "Payment overdue" tab with unpaid claims past their due date, oldest due first', () => {
    renderPage();
    const tab = screen.getByRole('button', { name: /^Payment overdue/ });
    expect(tab).toHaveTextContent('2');
    fireEvent.click(tab);
    const refs = screen.getAllByRole('row').slice(1).map((row) => row.querySelector('td')?.textContent);
    expect(refs).toEqual(['CL-LATE', 'CL-OPENLATE']);
  });

  it('offers "Mark as paid" on approved, unpaid claims only', () => {
    renderPage();
    openTab(/^All/);
    expect(within(rowOf('CL-DUE')).getByTestId('claim-mark-paid')).toHaveTextContent('Mark as paid');
    expect(within(rowOf('CL-LATE')).getByTestId('claim-mark-paid')).toBeInTheDocument();
    for (const ref of ['CL-PAID', 'CL-PAIDLATE', 'CL-DENIED', 'CL-OPENLATE', 'CL-RESUB']) {
      expect(within(rowOf(ref)).queryByTestId('claim-mark-paid')).not.toBeInTheDocument();
    }
  });
});

describe('Mark as paid (QA-617)', () => {
  const openDialog = async (ref = 'CL-DUE') => {
    openTab(/^All/);
    fireEvent.click(within(rowOf(ref)).getByTestId('claim-mark-paid'));
    return screen.findByRole('dialog');
  };

  it('records today as "now" through the database, then reloads', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: NOW.toISOString(), error: null } as never);
    renderPage();
    const dialog = await openDialog();
    const date = within(dialog).getByLabelText('Payment date (Dubai)');
    expect(date).toHaveValue('2026-12-24');
    expect(date).toHaveAttribute('min', '2026-12-01');
    expect(date).toHaveAttribute('max', '2026-12-24');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as paid' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('insurance_mark_claim_paid', { p_claim_id: 'DUE', p_paid_on: null });
    expect(refetch).toHaveBeenCalled();
  });

  it('sends an earlier day as that day, and refuses a future one before calling the database', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    renderPage();
    const dialog = await openDialog();
    const date = within(dialog).getByLabelText('Payment date (Dubai)');
    const save = within(dialog).getByRole('button', { name: 'Mark as paid' });
    fireEvent.change(date, { target: { value: '2026-12-25' } });
    expect(save).toBeDisabled();
    expect(dialog).toHaveTextContent('Pick a day from Dec 1, 2026 to Dec 24, 2026.');
    fireEvent.change(date, { target: { value: '2026-11-30' } });
    expect(save).toBeDisabled();
    fireEvent.change(date, { target: { value: '2026-12-18' } });
    fireEvent.click(save);
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('insurance_mark_claim_paid', { p_claim_id: 'DUE', p_paid_on: '2026-12-18' }));
  });

  it('shows a refusal and stays open; Escape closes', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: 'P0001', message: 'This claim is already marked as paid.' } } as never);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as paid' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This claim is already marked as paid.');
    expect(refetch).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is in Arabic, with Arabic digits and no English words', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    expect(screen.getByTestId('claim-payment-targets')).toHaveTextContent('أهداف الدفع: ٤٥ يومًا بعد التقديم الأول، و٣٠ يومًا بعد إعادة التقديم.');
    expect(screen.getByRole('button', { name: /^دفع متأخر/ })).toHaveTextContent('٢');
    fireEvent.click(screen.getByRole('button', { name: /^الكل/ }));
    const payment = within(rowOf('CL-LATE')).getByTestId('claim-payment');
    expect(payment.textContent ?? '').toMatch(/^الدفع متأخر/);
    expect(payment.textContent ?? '').not.toMatch(/[A-Za-z0-9]/);
    fireEvent.click(within(rowOf('CL-DUE')).getByTestId('claim-mark-paid'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('تسجيل الدفع');
    expect((dialog.textContent ?? '').replace('CL-DUE', '')).not.toMatch(/[A-Za-z]{3,}/);
  });
});
