import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));

import { useAdminComplianceFacts } from '../../hooks/use-admin-compliance-facts';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { ComplianceFacts } from './ComplianceFacts';
import { complianceFactsPayload, licenceFacts } from './compliance-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const problem = (kind: string, id: string, name: string, licence_group: string, license_expiry: string | null, last_checked_at: string | null) => ({
  key: `${kind}:${id}`, kind, id, name, licence_group, license_expiry, last_checked_at,
});

const payload = {
  ...complianceFactsPayload({
    licences: {
      doctor: licenceFacts({ total: 7, valid: 3, expiring: 1, expired: 2, unconfirmed: 1, last_checked_at: '2026-12-10T08:00:00Z' }),
      clinic: licenceFacts({ total: 2, valid: 2, last_checked_at: '2026-11-01T08:00:00Z' }),
      pharmacy: licenceFacts({ total: 1, unconfirmed: 1 }),
    },
    not_checked: { lab: 3, insurance: 2 },
    nabidh: { clinics: 2, set_up: 1, key_expired: 1, waiting: 0, blocked: 0, failed: 4, last_accepted_at: null },
  }),
  total: 2,
  rows: [
    problem('doctor', 'd1', 'Dr. Test Expired', 'expired', '2026-12-01', '2026-01-05T08:00:00Z'),
    problem('pharmacy', 'o1', 'Test Pharmacy', 'unconfirmed', null, null),
  ],
};

const Page = ({ summaryOnly = false }: { summaryOnly?: boolean }) => (
  <ComplianceFacts data={useAdminComplianceFacts()} summaryOnly={summaryOnly} />
);
const renderFacts = (summaryOnly = false) =>
  render(
    <MemoryRouter>
      <Page summaryOnly={summaryOnly} />
    </MemoryRouter>
  );

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockImplementation((() => Promise.resolve({ data: payload, error: null })) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('ComplianceFacts (QA-638)', () => {
  it('shows each fact with its source and last check, and no score', async () => {
    const { container } = renderFacts();

    const doctors = await screen.findByTestId('fact-doctor');
    expect(doctors).toHaveTextContent('Doctor licences: 7');
    for (const badge of ['Expired: 2', 'Not confirmed: 1', 'Expires within 30 days: 1', 'Valid: 3']) {
      expect(within(doctors).getByText(badge)).toBeInTheDocument();
    }
    expect(doctors).toHaveTextContent('Source: checks recorded by a CeenAiX admin, with evidence.');
    expect(doctors).toHaveTextContent('Last checked: Dec 10, 2026');
    expect(within(screen.getByTestId('fact-clinic')).queryByText(/Expired/)).not.toBeInTheDocument();
    expect(screen.getByTestId('fact-pharmacy')).toHaveTextContent('Last checked: no check recorded');

    const nabidh = screen.getByTestId('fact-nabidh');
    expect(nabidh).toHaveTextContent('NABIDH set up: 1 of 2 clinics');
    expect(nabidh).toHaveTextContent('Messages failed: 4');
    expect(nabidh).toHaveTextContent('Clinics with an expired key: 1');
    expect(nabidh).toHaveTextContent('Last message accepted: none yet');
    expect(nabidh).toHaveTextContent('Last checked: Dec 25, 2026 · 14:30');

    expect(screen.getByTestId('facts-not-checked')).toHaveTextContent('does not check these licences yet. Labs: 3. Insurers: 2.');
    expect(container).not.toHaveTextContent(/%|ISO|retention|Compliant/i);
  });

  it('lists the licences that need attention, with a link to where they are handled', async () => {
    renderFacts();

    const [expired, unconfirmed] = await screen.findAllByTestId('licence-problem');
    expect(expired).toHaveTextContent('Dr. Test ExpiredDoctorExpiry date: Dec 1, 2026 · Last checked: Jan 5, 2026Expired');
    expect(within(expired).getByRole('link', { name: 'Open the page for Dr. Test Expired' })).toHaveAttribute('href', '/admin/doctors');
    expect(unconfirmed).toHaveTextContent('Expiry date: not recorded · Last checked: no check recordedNot confirmed');
    expect(within(unconfirmed).getByRole('link')).toHaveAttribute('href', '/admin/organizations');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('loads more licences when there are more', async () => {
    const more = problem('clinic', 'c9', 'Test Clinic Nine', 'expiring', '2027-01-10', '2026-12-01T08:00:00Z');
    rpcMock.mockImplementation(((_name: string, args: { p_offset: number }) =>
      Promise.resolve({ data: { ...payload, total: 51, rows: args.p_offset === 0 ? Array.from({ length: 50 }, (_, i) => problem('doctor', `x${i}`, `Dr. ${i}`, 'expired', '2026-12-01', null)) : [more] }, error: null })) as never);
    renderFacts();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Test Clinic Nine')).toBeInTheDocument();
    expect(rpcMock).toHaveBeenLastCalledWith('admin_compliance_facts_page', { p_limit: 50, p_offset: 50 });
    expect(screen.getAllByTestId('licence-problem')).toHaveLength(51);
  });

  it('on the dashboard shows the facts and a link, without the list', async () => {
    renderFacts(true);

    await screen.findByTestId('fact-doctor');
    expect(screen.getByRole('link', { name: 'Open compliance' })).toHaveAttribute('href', '/admin/compliance');
    expect(screen.queryByTestId('licence-problem')).not.toBeInTheDocument();
  });

  it('a failure is said plainly, never shown as "all valid", and can be tried again', async () => {
    rpcMock.mockImplementation((() => Promise.resolve({ data: null, error: { message: 'permission denied' } })) as never);
    renderFacts();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The licence and NABIDH records couldn't be loaded.");
    expect(document.body).not.toHaveTextContent(/permission denied|Every recorded licence/);

    rpcMock.mockImplementation((() => Promise.resolve({ data: payload, error: null })) as never);
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByTestId('fact-doctor')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const { container } = renderFacts();

    expect(await screen.findByTestId('fact-doctor')).toHaveTextContent('منتهية: ٢');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('التراخيص ونابض');
    const own = (container.textContent ?? '').replace(/Dr\. Test Expired|Test Pharmacy/g, '');
    expect(own.match(/[A-Za-z]{2,}|[0-9]/g)).toBeNull();
  });
});
