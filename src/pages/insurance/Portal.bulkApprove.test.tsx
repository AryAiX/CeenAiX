import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsurancePreAuthorizations } from './Portal';

/**
 * QA-642 (Q6, B-I01): approve several pre-authorizations at once, without AI: approve only, at most
 * 25, every row listed, a reason, and each row checked again by the database (Parnia, 24 Dec 2026).
 */
const openPreAuth = (status: InsurancePreAuthorization['status'] = 'review') =>
  ({
    id: 'p1',
    externalRef: 'PA-1',
    patientName: 'Pat One',
    clinicianName: 'Dr. Good',
    providerName: 'Good Clinic',
    procedureName: 'MRI',
    priority: 'routine',
    status,
    requestedAmountAed: 1000,
    slaDueAt: '2099-01-01T00:00:00Z',
    requestedAt: '2026-12-20T00:00:00Z',
  }) as InsurancePreAuthorization;

const ready = (n: number, over = {}) => ({
  id: `r${n}`,
  version: `v${n}`,
  ref: `REF-${n}`,
  patient: `Person ${n}`,
  clinician: 'Dr. Good',
  provider: 'Good Clinic',
  procedure: `Procedure ${n}`,
  icd: 'G1',
  coverage: 'Covers 90%',
  priority: 'routine',
  amount: 100,
  due_at: '2099-01-01T08:00:00Z',
  ...over,
});
const listOf = (rows: unknown[], over = {}) => ({
  max: 25,
  ready: rows,
  ready_total: rows.length,
  blocked: [{ id: 'b1', ref: 'REF-B1', patient: 'Blocked One', reasons: ['fraud_alert', 'missing_details'] }],
  blocked_total: 1,
  unmatched_alerts: 0,
  ...over,
});

let refetch: ReturnType<typeof vi.fn>;
let listAnswer: unknown;
let approveAnswer: unknown;

const show = (rows = [openPreAuth()]) => {
  const data = {
    organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa', city: 'Dubai' },
    profile: null,
    preAuthorizations: rows,
    claims: [],
    members: [],
    fraudAlerts: [],
    networkProviders: [],
    riskSegments: [],
    reportRuns: [],
    settings: [],
  } as InsurancePortalData;
  vi.mocked(useInsurancePortal).mockReturnValue({ data, loading: false, error: null, refetch });
  render(
    <MemoryRouter>
      <InsurancePreAuthorizations />
    </MemoryRouter>
  );
};
const openDialog = async (name: RegExp = /^Approve several$/) => {
  fireEvent.click(screen.getByRole('button', { name }));
  const dialog = await screen.findByRole('dialog');
  return within(dialog);
};
const approveCalls = () =>
  vi.mocked(supabase.rpc).mock.calls.filter(([name]) => (name as string) === 'insurance_bulk_approve_pre_authorizations');

beforeEach(() => {
  refetch = vi.fn();
  listAnswer = { data: listOf([ready(1), ready(2, { amount: 250.5, due_at: '2020-01-01T08:00:00Z' })]), error: null };
  approveAnswer = { data: { approved: [], left_out: [] }, error: null };
  vi.mocked(supabase.rpc)
    .mockReset()
    .mockImplementation(((name: string) => Promise.resolve(name === 'insurance_bulk_approval_list' ? listAnswer : approveAnswer)) as never);
});
afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Approve several pre-authorizations (QA-642)', () => {
  it('has no button when nothing is open', () => {
    show([openPreAuth('approved')]);
    expect(screen.queryByTestId('bulk-approve-button')).not.toBeInTheDocument();
  });

  it('lists the rows with nothing ticked, and those left out with the reasons', async () => {
    show();
    const dialog = await openDialog();
    const rows = await dialog.findAllByTestId('bulk-ready');
    expect(supabase.rpc).toHaveBeenCalledWith('insurance_bulk_approval_list', { p_organization_id: 'org-1' });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/Person 1.*REF-1.*Procedure 1.*Covers 90%.*Due/);
    expect(rows[1]).toHaveTextContent(/Overdue since/);
    dialog.getAllByRole('checkbox').forEach((box) => expect(box).not.toBeChecked());
    expect(dialog.getByText('Chosen: 0 of 25')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Next' })).toBeDisabled();
    expect(dialog.getByTestId('bulk-left-out')).toHaveTextContent(
      /REF-B1.*Blocked One.*An open fraud alert names someone on this request\. The diagnosis code, coverage or another detail is missing\./
    );
    expect(dialog.queryByText(/name nobody/)).not.toBeInTheDocument();
  });

  it('lets the officer tick 25 rows at most', async () => {
    listAnswer = { data: listOf(Array.from({ length: 27 }, (_, i) => ready(i + 1))), error: null };
    show();
    const dialog = await openDialog();
    await dialog.findAllByTestId('bulk-ready');
    dialog.getAllByRole('checkbox').slice(0, 25).forEach((box) => fireEvent.click(box));
    expect(dialog.getByText('Chosen: 25 of 25')).toBeInTheDocument();
    expect(dialog.getAllByRole('checkbox')[25]).toBeDisabled();
    fireEvent.click(dialog.getAllByRole('checkbox')[0]);
    expect(dialog.getAllByRole('checkbox')[25]).toBeEnabled();
  });

  it('shows every chosen row again, and needs a reason and the documents check', async () => {
    approveAnswer = {
      data: {
        approved: [{ id: 'r2', ref: 'REF-2', patient: 'Person 2', amount: 250.5 }],
        left_out: [{ id: 'r1', ref: 'REF-1', patient: 'Person 1', reasons: ['changed'] }],
      },
      error: null,
    };
    show();
    const dialog = await openDialog();
    await dialog.findAllByTestId('bulk-ready');
    dialog.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
    fireEvent.click(dialog.getByRole('button', { name: 'Next' }));
    expect(dialog.getAllByTestId('bulk-confirm-row')).toHaveLength(2);
    expect(dialog.getByTestId('bulk-total')).toHaveTextContent(/Requests: 2 · Total: .*350\.5/);
    const approve = dialog.getByRole('button', { name: 'Approve (2)' });
    expect(approve).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: '   ' } });
    fireEvent.click(dialog.getByRole('checkbox', { name: /checked the documents/ }));
    expect(approve).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Within policy ' } });
    expect(approve).toBeEnabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: /checked the documents/ }));
    expect(approve).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: /checked the documents/ }));
    fireEvent.click(approve);
    expect(await dialog.findByText(/^Approved: 1 · Total: .*250\.5/)).toBeInTheDocument();
    expect(approveCalls()).toEqual([
      [
        'insurance_bulk_approve_pre_authorizations',
        {
          p_organization_id: 'org-1',
          p_items: [
            { id: 'r1', version: 'v1' },
            { id: 'r2', version: 'v2' },
          ],
          p_reason: 'Within policy',
          p_documents_checked: true,
        },
      ],
    ]);
    expect(dialog.getByText('Not approved: 1')).toBeInTheDocument();
    expect(dialog.getByTestId('bulk-left-out')).toHaveTextContent(/REF-1.*The request changed after you opened the list\./);
    expect(refetch).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['an error', { data: null, error: { message: 'permission denied for function x' } }],
    ['an empty answer', { data: null, error: null }],
  ])('never says approved after %s, and reloads the page on closing', async (_name, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    approveAnswer = answer;
    show();
    const dialog = await openDialog();
    await dialog.findAllByTestId('bulk-ready');
    fireEvent.click(dialog.getAllByRole('checkbox')[0]);
    fireEvent.click(dialog.getByRole('button', { name: 'Next' }));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'x' } });
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve (1)' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent("couldn't be confirmed");
    expect(dialog.queryByText(/permission denied/)).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('says when the list could not be loaded (never "nothing to approve"), and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = listAnswer;
    listAnswer = { data: null, error: null };
    show();
    const dialog = await openDialog();
    expect(await dialog.findByRole('alert')).toHaveTextContent("The list couldn't be loaded.");
    expect(dialog.queryByText(/No open request/)).not.toBeInTheDocument();
    listAnswer = good;
    fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(await dialog.findAllByTestId('bulk-ready')).toHaveLength(2);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(refetch).not.toHaveBeenCalled();
  });

  it('warns about open fraud alerts that name nobody on these requests', async () => {
    listAnswer = { data: listOf([], { unmatched_alerts: 2 }), error: null };
    show();
    const dialog = await openDialog();
    expect(await dialog.findByText(/name nobody on these requests: 2/)).toBeInTheDocument();
    expect(dialog.getByText('No open request can be approved this way.')).toBeInTheDocument();
  });

  it('works in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    show();
    const dialog = await openDialog(/^الموافقة على عدة طلبات$/);
    expect(await dialog.findByText('المحدد: ٠ من ٢٥')).toBeInTheDocument();
    expect(dialog.getByTestId('bulk-left-out')).toHaveTextContent('يوجد تنبيه احتيال مفتوح');
  });
});
