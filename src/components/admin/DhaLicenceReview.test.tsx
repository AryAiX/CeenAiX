import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../lib/supabase';
import { isDhaLicenceBadgeVisible } from '../../lib/dha-licence';
import { DhaLicenceDecisionForm, DhaLicenceReviewPanel } from './DhaLicenceReview';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

const rpc = vi.mocked(supabase.rpc);

describe('isDhaLicenceBadgeVisible (QA-238)', () => {
  const now = new Date('2026-12-01T19:30:00Z'); // 2026-12-01 23:30 in Dubai

  it.each([
    ['active', '2026-12-01', true],
    ['active', '2026-11-30', false],
    ['active', null, false],
    ['pending', '2999-01-01', false],
    ['expired', '2999-01-01', false],
    ['suspended', '2999-01-01', false],
    ['rejected', '2999-01-01', false],
    ['licensed', '2999-01-01', false],
  ])('status %s with expiry %s -> %s', (status, expiry, expected) => {
    expect(isDhaLicenceBadgeVisible(status, expiry, now)).toBe(expected);
  });

  it('uses the Dubai date, not the UTC date', () => {
    // 2026-12-01 21:00 UTC is already 2 December in Dubai
    expect(isDhaLicenceBadgeVisible('active', '2026-12-01', new Date('2026-12-01T21:00:00Z'))).toBe(false);
  });
});

describe('DhaLicenceDecisionForm (QA-238)', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  const target = { subjectType: 'doctor' as const, subjectId: 'doc-1', displayName: 'Dr Test', status: 'pending' as const };

  it('needs licence number, expiry and evidence before saving an active licence', async () => {
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'active' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/licence number, expiry date and evidence/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('records the decision through admin_set_dha_licence_status', async () => {
    rpc.mockResolvedValue({ data: null, error: null } as never);
    const onSaved = vi.fn();
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'active' } });
    fireEvent.change(screen.getByLabelText(/Licence number/), { target: { value: ' DHA-123 ' } });
    fireEvent.change(screen.getByLabelText(/Licence expiry/), { target: { value: '2027-06-30' } });
    fireEvent.change(screen.getByLabelText(/Evidence/), { target: { value: 'Sheryan lookup by Emirates ID' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith('admin_set_dha_licence_status', {
      p_subject_type: 'doctor',
      p_subject_id: 'doc-1',
      p_status: 'active',
      p_license_number: 'DHA-123',
      p_license_expiry: '2027-06-30',
      p_evidence: 'Sheryan lookup by Emirates ID',
    });
  });

  it('can suspend without details and shows a database refusal', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('Only a super admin can record a DHA licence decision.') } as never);
    const onSaved = vi.fn();
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'suspended' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only a super admin');
    expect(rpc).toHaveBeenCalledWith('admin_set_dha_licence_status', expect.objectContaining({ p_status: 'suspended', p_license_number: null }));
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('DhaLicenceReviewPanel (QA-238)', () => {
  it('lists real doctors and clinics from admin_list_dha_licences', async () => {
    rpc.mockResolvedValue({
      data: [
        { subject_type: 'doctor', subject_id: 'd1', display_name: 'Dr Active', dha_status: 'active', license_number: 'DHA-1', license_expiry: '2999-01-01', dha_verification_evidence: 'x', dha_verified_at: '2026-11-30T10:00:00Z', dha_verified_by_name: 'Admin', badge_visible: true },
        { subject_type: 'facility', subject_id: 'f1', display_name: 'Clinic One', dha_status: 'pending', license_number: null, license_expiry: null, dha_verification_evidence: null, dha_verified_at: null, dha_verified_by_name: null, badge_visible: false },
      ],
      error: null,
    } as never);
    render(<DhaLicenceReviewPanel />);
    expect(await screen.findByText('Dr Active')).toBeInTheDocument();
    expect(screen.queryByText('Clinic One')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clinics' }));
    expect(screen.getByText('Clinic One')).toBeInTheDocument();
    expect(screen.queryByText('Dr Active')).not.toBeInTheDocument();
  });
});
