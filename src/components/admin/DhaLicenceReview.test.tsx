import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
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
    expect(await screen.findByRole('alert')).toHaveTextContent('Only an active super admin can record a licence decision.');
    expect(rpc).toHaveBeenCalledWith('admin_set_dha_licence_status', expect.objectContaining({ p_status: 'suspended', p_license_number: null }));
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('DhaLicenceDecisionForm messages (QA-482)', () => {
  const target = { subjectType: 'doctor' as const, subjectId: 'doc-1', displayName: 'Dr Test', status: 'pending' as const };

  beforeEach(() => {
    rpc.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage('en');
  });

  const saveActive = async () => {
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'active' } });
    fireEvent.change(screen.getByLabelText(/Licence number/), { target: { value: 'DHA-1' } });
    fireEvent.change(screen.getByLabelText(/Licence expiry/), { target: { value: '2027-06-30' } });
    fireEvent.change(screen.getByLabelText(/Evidence/), { target: { value: 'Checked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    return screen.findByRole('alert');
  };

  it.each([
    ['An active licence needs an expiry date that has not passed.', 'An active licence needs an expiry date that has not passed.'],
    ['Doctor profile not found.', "This doctor wasn't found. Reload the list and try again."],
    ['An active licence needs evidence of the check.', 'Describe how the licence was checked.'],
  ])('database reason "%s" shows a plain message', async (raw, plain) => {
    rpc.mockResolvedValue({ data: null, error: { message: raw, code: '22023' } } as never);
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={vi.fn()} />);

    const alert = await saveActive();
    expect(alert).toHaveTextContent(plain);
    expect(console.error).toHaveBeenCalledWith('[admin] licence decision failed:', raw);
  });

  it('an unknown or non-Error failure says "Try again", never "[object Object]" or the raw text', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'permission denied for table doctor_profiles', code: '42501' } } as never);
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={vi.fn()} />);

    const alert = await saveActive();
    expect(alert).toHaveTextContent("The decision couldn't be saved. Try again.");
    expect(alert).not.toHaveTextContent(/permission denied|object Object/);
  });

  it('Escape closes the form', () => {
    const onClose = vi.fn();
    render(<DhaLicenceDecisionForm target={target} onClose={onClose} onSaved={vi.fn()} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('is in Arabic, with Arabic messages', async () => {
    await i18n.changeLanguage('ar');
    render(<DhaLicenceDecisionForm target={target} onClose={vi.fn()} onSaved={vi.fn()} />);

    const form = screen.getByRole('dialog', { name: 'قرار ترخيص هيئة الصحة بدبي' });
    fireEvent.change(screen.getByLabelText(/الحالة/), { target: { value: 'active' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ القرار' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('يحتاج الترخيص الساري');
    const text = (form.textContent ?? '').replace('Dr Test', '');
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe('DhaLicenceReviewPanel (QA-238, QA-481)', () => {
  const ORIGINAL_TZ = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'America/New_York';
    rpc.mockResolvedValue({
      data: [
        { subject_type: 'doctor', subject_id: 'd1', display_name: 'Dr Active', dha_status: 'active', license_number: 'DHA-1', license_expiry: '2999-01-01', dha_verification_evidence: 'x', dha_verified_at: '2026-11-30T10:00:00Z', dha_verified_by_name: 'Admin', badge_visible: true },
        { subject_type: 'facility', subject_id: 'f1', display_name: 'Clinic One', dha_status: 'active', license_number: 'CL-1', license_expiry: '2027-03-31', dha_verification_evidence: 'y', dha_verified_at: '2026-11-30T21:30:00Z', dha_verified_by_name: 'Admin', badge_visible: true },
      ],
      error: null,
    } as never);
  });
  afterEach(() => {
    process.env.TZ = ORIGINAL_TZ;
  });

  it('lists the real clinics from admin_list_dha_licences', async () => {
    render(<DhaLicenceReviewPanel />);
    expect(await screen.findByText('Clinic One')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Clinic DHA licences' })).toBeInTheDocument();
  });

  it('has no doctor tab and no doctors (the Doctors list covers them)', async () => {
    render(<DhaLicenceReviewPanel />);
    await screen.findByText('Clinic One');
    expect(screen.queryByText('Dr Active')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Doctors' })).not.toBeInTheDocument();
  });

  it('shows the Dubai date of the check (it cut the UTC timestamp)', async () => {
    render(<DhaLicenceReviewPanel />);
    const row = (await screen.findByText('Clinic One')).closest('tr') as HTMLElement;
    // 21:30 UTC on 30 Nov is 1 Dec in Dubai
    expect(row).toHaveTextContent('Admin · Dec 1, 2026');
    expect(row).toHaveTextContent('Mar 31, 2027');
    expect(row).not.toHaveTextContent('2026-11-30');
  });
});
