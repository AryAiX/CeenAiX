import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../lib/supabase';
import { PatientClinicAccess } from './ClinicAccess';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'patient-1' } }) }));

const CONSENTS = [
  {
    id: 'consent-pending',
    facility_id: 'facility-1',
    clinic_name: 'Marina Clinic',
    status: 'pending',
    requested_at: '2026-11-20T08:00:00Z',
    decided_at: null,
    expires_at: null,
    approval_method: null,
  },
  {
    id: 'consent-approved',
    facility_id: 'facility-2',
    clinic_name: 'Jumeirah Clinic',
    status: 'approved',
    requested_at: '2026-11-01T08:00:00Z',
    decided_at: '2026-11-01T08:05:00Z',
    expires_at: '2099-11-01T08:05:00Z',
    approval_method: 'in_app',
  },
];

const renderPage = (path = '/patient/clinic-access') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <PatientClinicAccess />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'patient_record_consents'
        ? { data: CONSENTS, error: null }
        : { data: 'approved', error: null }
    )) as never);
});

describe('PatientClinicAccess (QA-192)', () => {
  it('lists waiting and approved clinics and lets the patient approve or withdraw', async () => {
    renderPage();
    const pending = await screen.findByRole('region', { name: 'Waiting for your answer' });
    expect(within(pending).getByText('Marina Clinic')).toBeInTheDocument();
    const approved = screen.getByRole('region', { name: 'Clinics that can open your records' });
    expect(within(approved).getByText('Jumeirah Clinic')).toBeInTheDocument();

    fireEvent.click(within(pending).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('patient_decide_record_consent', {
        p_consent_id: 'consent-pending',
        p_decision: 'approve',
        p_reception_code: null,
      })
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Access approved.');

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Clinics that can open your records' })).getByRole('button', {
        name: 'Withdraw access',
      })
    );
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('patient_decide_record_consent', {
        p_consent_id: 'consent-approved',
        p_decision: 'revoke',
        p_reception_code: null,
      })
    );
  });

  it('approves with the reception code from the scanned QR link', async () => {
    renderPage('/patient/clinic-access?code=AB12CD34');
    expect(screen.getByLabelText('Reception code')).toHaveValue('AB12CD34');
    fireEvent.click(screen.getByRole('button', { name: 'Approve access' }));
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('patient_decide_record_consent', {
        p_consent_id: null,
        p_decision: 'approve',
        p_reception_code: 'AB12CD34',
      })
    );
  });

  it('says when the reception code is wrong or expired', async () => {
    vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
      Promise.resolve(
        name === 'patient_record_consents'
          ? { data: [], error: null }
          : { data: null, error: { code: 'P0002', message: 'Code not found' } }
      )) as never);
    renderPage('/patient/clinic-access?code=WRONG123');
    fireEvent.click(screen.getByRole('button', { name: 'Approve access' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This code is not valid or has expired. Ask the reception for a new one.'
    );
  });
});
