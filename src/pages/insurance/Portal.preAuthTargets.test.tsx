import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsurancePayerProfile, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { InsurancePreAuthorizations } from './Portal';
import { effectivePreAuthTargets, parseTarget, preAuthTargetErrorKey, targetDurationLabel } from './pre-auth-targets';

/**
 * QA-616 (Q5, B-I07 / B-I08): pre-authorization response targets by request type (manager decision,
 * 24 Dec 2026): elective outpatient 6 hours, elective inpatient 24 hours, emergency immediately; an
 * insurer may set a stricter target, never a looser one. The database works out each deadline.
 */
const preAuth = (
  id: string,
  status: InsurancePreAuthorization['status'],
  requestType: InsurancePreAuthorization['requestType'] = null
): InsurancePreAuthorization => ({
  id,
  externalRef: `PA-${id}`,
  patientName: `Patient ${id}`,
  patientAge: 40,
  patientGender: 'female',
  planTier: null,
  planLabel: null,
  clinicianName: 'Dr. Test',
  providerName: 'Test Clinic',
  procedureName: `Procedure ${id}`,
  procedureIcdCode: null,
  priority: 'routine',
  status,
  requestedAmountAed: 1000,
  approvedAmountAed: null,
  coverageLabel: null,
  coveragePercent: null,
  isCeenaixEprescribed: false,
  requestedAt: '2026-11-30T06:00:00.000Z',
  slaDueAt: '2099-01-01T00:00:00.000Z',
  requestType,
  decisionAt: status === 'approved' ? '2026-11-30T08:00:00.000Z' : null,
  decisionNote: null,
});

const profile = (outpatient: number | null, inpatient: number | null) =>
  ({ displayName: 'QA Insurer', preauthTargetOutpatientMinutes: outpatient, preauthTargetInpatientMinutes: inpatient }) as InsurancePayerProfile;

const portalData = (preAuthorizations: InsurancePreAuthorization[], payer: InsurancePayerProfile | null = null): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: payer,
  preAuthorizations,
  claims: [],
  members: [],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
});

let refetch: ReturnType<typeof vi.fn>;
const show = (rows: InsurancePreAuthorization[], payer: InsurancePayerProfile | null = null) => {
  refetch = vi.fn();
  vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData(rows, payer), loading: false, error: null, refetch });
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <InsurancePreAuthorizations />
    </MemoryRouter>
  );

const rowOf = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement;

beforeEach(() => {
  vi.mocked(supabase.rpc).mockReset();
  show([preAuth('OPEN', 'review'), preAuth('TYPED', 'review', 'inpatient'), preAuth('DONE', 'approved', 'outpatient')]);
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Response targets (QA-616 helpers)', () => {
  it('uses the standard targets, or the insurer\'s own when they are stricter', () => {
    expect(effectivePreAuthTargets(null)).toEqual({ outpatient: 360, inpatient: 1440, emergency: 0 });
    expect(effectivePreAuthTargets(profile(240, null))).toEqual({ outpatient: 240, inpatient: 1440, emergency: 0 });
    // A looser (or broken) target never replaces the standard.
    expect(effectivePreAuthTargets(profile(600, 2000))).toEqual({ outpatient: 360, inpatient: 1440, emergency: 0 });
    expect(effectivePreAuthTargets(profile(0, Number.NaN))).toEqual({ outpatient: 360, inpatient: 1440, emergency: 0 });
  });

  it('reads a typed target like the database checks it', () => {
    expect(parseTarget('', '', 360)).toEqual({ minutes: null });
    expect(parseTarget('4', '', 360)).toEqual({ minutes: 240 });
    expect(parseTarget('', '45', 360)).toEqual({ minutes: 45 });
    expect(parseTarget(' 1 ', '30', 360)).toEqual({ minutes: 90 });
    expect(parseTarget('6', '', 360)).toEqual({ minutes: 360 });
    expect(parseTarget('6', '1', 360)).toEqual({ problem: 'tooLoose' });
    expect(parseTarget('0', '0', 360)).toEqual({ problem: 'tooShort' });
    expect(parseTarget('1', '60', 360)).toEqual({ problem: 'invalid' });
    expect(parseTarget('-1', '', 360)).toEqual({ problem: 'invalid' });
    expect(parseTarget('1.5', '', 360)).toEqual({ problem: 'invalid' });
  });

  it('words a duration in English and in Arabic (Arabic digits)', async () => {
    const t = i18n.t.bind(i18n);
    expect(targetDurationLabel(t, 360, 'en')).toBe('6h');
    expect(targetDurationLabel(t, 750, 'en')).toBe('12h 30m');
    expect(targetDurationLabel(t, 45, 'en')).toBe('45m');
    await i18n.changeLanguage('ar');
    expect(targetDurationLabel(i18n.t.bind(i18n), 1440, 'ar')).toBe('٢٤ س');
  });

  it('turns database refusals into page messages', () => {
    expect(preAuthTargetErrorKey({ code: '42501' })).toBe('insurance.preAuthTargets.noPermission');
    expect(preAuthTargetErrorKey({ code: '22023' })).toBe('insurance.preAuthTargets.tooLoose');
    expect(preAuthTargetErrorKey({ code: 'P0002' })).toBe('insurance.preAuthTargets.noProfile');
    expect(preAuthTargetErrorKey({ code: 'P0001' })).toBe('insurance.preAuthTargets.alreadyDecided');
    expect(preAuthTargetErrorKey(new Error('x'))).toBe('insurance.preAuthTargets.failed');
  });
});

describe('Request type on a pre-authorization (QA-616, B-I07)', () => {
  it('shows the type when it is set, and Set type / Change type on open rows only', () => {
    renderPage();
    expect(within(rowOf('PA-OPEN')).queryByTestId('preauth-request-type')).not.toBeInTheDocument();
    expect(within(rowOf('PA-OPEN')).getByTestId('preauth-set-type')).toHaveTextContent('Set type');
    expect(within(rowOf('PA-TYPED')).getByTestId('preauth-request-type')).toHaveTextContent('Inpatient');
    expect(within(rowOf('PA-TYPED')).getByTestId('preauth-set-type')).toHaveTextContent('Change type');
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(within(rowOf('PA-DONE')).getByTestId('preauth-request-type')).toHaveTextContent('Outpatient');
    expect(within(rowOf('PA-DONE')).queryByTestId('preauth-set-type')).not.toBeInTheDocument();
  });

  it('sets the type through the database, which works out the deadline, then reloads', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: '2026-11-30T12:00:00.000Z', error: null } as never);
    show([preAuth('OPEN', 'review')], profile(240, null));
    renderPage();
    fireEvent.click(within(rowOf('PA-OPEN')).getByTestId('preauth-set-type'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Request type');
    // The insurer's own stricter outpatient target, the standard inpatient one, emergency immediately.
    expect(dialog).toHaveTextContent('Respond within 4h');
    expect(dialog).toHaveTextContent('Respond within 24h');
    expect(dialog).toHaveTextContent('Respond immediately');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: /Emergency/ }));
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('insurance_set_pre_auth_request_type', { p_pre_auth_id: 'OPEN', p_request_type: 'emergency' });
    expect(refetch).toHaveBeenCalled();
  });

  it('shows a refusal and stays open', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: 'P0001', message: 'decided' } } as never);
    renderPage();
    fireEvent.click(within(rowOf('PA-OPEN')).getByTestId('preauth-set-type'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Inpatient/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This pre-authorization has already been decided.');
    expect(refetch).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Response targets dialog (QA-616, B-I08)', () => {
  const openTargets = async () => {
    fireEvent.click(screen.getByTestId('preauth-targets-button'));
    return screen.findByRole('dialog');
  };

  it('shows the standard targets and refuses a looser one before calling the database', async () => {
    renderPage();
    const dialog = await openTargets();
    expect(within(dialog).getByRole('heading', { name: 'Response targets' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('elective outpatient 6 hours, elective inpatient 24 hours, emergency immediately');
    expect(dialog).not.toHaveTextContent(/DHA/);
    expect(within(dialog).getByTestId('preauth-targets-in-force')).toHaveTextContent('In force: outpatient 6h · inpatient 24h · emergency immediately');
    const outpatient = within(within(dialog).getByTestId('preauth-target-outpatient')).getByLabelText('Hours');
    fireEvent.change(outpatient, { target: { value: '7' } });
    expect(dialog).toHaveTextContent("A target can't be longer than the standard (6h).");
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('saves a stricter target (empty means the standard), then reloads', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    renderPage();
    const dialog = await openTargets();
    const outpatient = within(dialog).getByTestId('preauth-target-outpatient');
    fireEvent.change(within(outpatient).getByLabelText('Hours'), { target: { value: '3' } });
    fireEvent.change(within(outpatient).getByLabelText('Minutes'), { target: { value: '30' } });
    expect(within(dialog).getByTestId('preauth-targets-in-force')).toHaveTextContent('outpatient 3h 30m · inpatient 24h');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).toHaveBeenCalledWith('insurance_set_pre_auth_targets', {
      p_organization_id: 'org-1',
      p_outpatient_minutes: 210,
      p_inpatient_minutes: null,
    });
    expect(refetch).toHaveBeenCalled();
  });

  it('starts from the insurer\'s saved targets and shows a refusal', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } } as never);
    show([preAuth('OPEN', 'review')], profile(240, 720));
    renderPage();
    const dialog = await openTargets();
    expect(within(within(dialog).getByTestId('preauth-target-outpatient')).getByLabelText('Hours')).toHaveValue('4');
    expect(within(within(dialog).getByTestId('preauth-target-inpatient')).getByLabelText('Hours')).toHaveValue('12');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("You don't have permission to change this.");
    expect(refetch).not.toHaveBeenCalled();
  });

  it('is in Arabic, with no English words left', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    const dialog = await openTargets();
    expect(within(dialog).getByRole('heading', { name: 'أهداف وقت الرد' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('preauth-targets-in-force')).toHaveTextContent('المعمول به: العيادات الخارجية ٦ س · التنويم ٢٤ س · الطوارئ فورًا');
    expect(dialog.textContent ?? '').not.toMatch(/[A-Za-z]{3,}/);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(within(rowOf('PA-OPEN')).getByTestId('preauth-set-type'));
    const typeDialog = await screen.findByRole('dialog');
    expect(typeDialog).toHaveTextContent('الرد خلال ٦ س');
    expect(typeDialog).toHaveTextContent('الرد فورًا');
    expect((typeDialog.textContent ?? '').replace(/PA-OPEN/, '')).not.toMatch(/[A-Za-z]{3,}/);
  });
});
