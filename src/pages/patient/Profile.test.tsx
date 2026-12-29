import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  softDeletePatientDocument,
  uploadPatientDocument,
  usePatientDocumentVault,
  usePatientInsurance,
  usePatientRecords,
  useUserProfile,
} from '../../hooks';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { Profile } from './Profile';

vi.mock('../../hooks', () => ({
  resolvePatientDocumentUrl: vi.fn(() => Promise.resolve('')),
  softDeletePatientDocument: vi.fn(() => Promise.resolve()),
  uploadPatientDocument: vi.fn(),
  usePatientDocumentVault: vi.fn(),
  usePatientInsurance: vi.fn(),
  usePatientRecords: vi.fn(),
  useUserProfile: vi.fn(),
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }));
vi.mock('../../components/patient/FamilyLinks', () => ({
  FamilyLinks: ({ adding }: { adding: boolean }) => <p>{adding ? 'family form open' : 'family list'}</p>,
}));
vi.mock('../../components/AccountSecurityPanel', () => ({ PatientAccountSecurityBody: () => null }));

/**
 * B-M11: the patient Profile page had tests for its error messages only (QA-567). These cover what
 * the page shows and saves: the summary, personal details, insurance, photos and the Emirates ID,
 * and that the family section opens its form (FamilyLinks has its own tests).
 */
const refetchProfile = vi.fn(() => Promise.resolve());
const refetchVault = vi.fn(() => Promise.resolve());
let builders: { table: string; builder: ReturnType<typeof createSupabaseQueryBuilder> }[] = [];
let patientProfileAnswer: Promise<{ data: unknown; error: unknown }>;
const storageBucket = {
  upload: vi.fn(() => Promise.resolve({ data: { path: 'x' }, error: null })),
  getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://files.test/avatars/${path}` } })),
  remove: vi.fn(() => Promise.resolve({ data: null, error: null })),
};

const plan = {
  id: 'ins-1',
  providerCompany: 'Test Insurer',
  policyNumber: 'POL-1',
  memberId: 'MEM-1',
  networkType: 'Network B',
  coverageType: 'Gold',
  validFrom: '2026-01-01',
  validUntil: '2026-12-31',
  cardPhotoUrl: null,
};

const calls = (table: string, method: 'update' | 'upsert') =>
  builders.filter((entry) => entry.table === table).flatMap((entry) => (entry.builder[method as 'update'] as ReturnType<typeof vi.fn>).mock.calls);

const renderProfile = () =>
  render(
    <MemoryRouter>
      <Profile />
    </MemoryRouter>
  );

/** The page opens a file picker of its own; the test catches it and picks a file. */
let pickers: HTMLInputElement[] = [];
let clickSpy: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;
const pickFile = async (file: File) => {
  const picker = pickers[pickers.length - 1];
  expect(picker).toBeDefined();
  Object.defineProperty(picker, 'files', { value: [file] });
  await act(async () => {
    await (picker.onchange as (event: Event) => Promise<void>)({ target: picker } as unknown as Event);
  });
};
const png = (name = 'photo.png', size = 1024) => new File([new Uint8Array(size)], name, { type: 'image/png' });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  builders = [];
  pickers = [];
  clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    if (this.type === 'file') pickers.push(this);
  });
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1', email: 'test.patient@example.test' } } as never);
  vi.mocked(useUserProfile).mockReturnValue({
    data: {
      user_id: 'patient-1',
      full_name: 'Test Patient',
      emirates_id: '784-1990-1234567-1',
      date_of_birth: '1990-05-14',
      avatar_url: null,
    },
    loading: false,
    error: null,
    refetch: refetchProfile,
  } as never);
  vi.mocked(usePatientRecords).mockReturnValue({
    data: {
      conditions: [{ condition_name: 'Asthma' }],
      allergies: [{ allergen: 'Penicillin', reaction: 'Rash' }],
      vaccinations: [],
    },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);
  vi.mocked(usePatientInsurance).mockReturnValue({ data: { primaryPlan: plan }, loading: false, error: null, refetch: vi.fn() } as never);
  vi.mocked(usePatientDocumentVault).mockReturnValue({ data: [], loading: false, error: null, refetch: refetchVault } as never);
  patientProfileAnswer = Promise.resolve({
    data: { blood_type: 'O+', emergency_contact_name: 'Test Contact', emergency_contact_phone: '+971511111111' },
    error: null,
  });
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const builder = createSupabaseQueryBuilder({ data: null, error: null });
    if (table === 'patient_profiles') builder.maybeSingle = vi.fn(() => patientProfileAnswer);
    (builder as unknown as { upsert: ReturnType<typeof vi.fn> }).upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    builders.push({ table, builder });
    return builder;
  }) as never);
  vi.mocked(supabase.storage.from).mockReturnValue(storageBucket as never);
});

afterEach(async () => {
  clickSpy.mockRestore();
  consoleError.mockRestore();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Patient Profile page (B-M11)', () => {
  it('shows the summary from the account, health record and insurance', async () => {
    renderProfile();

    const personal = document.getElementById('profile-personal')!;
    expect(await within(personal).findByText('O+')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Test Patient' })).toBeInTheDocument();
    expect(personal).toHaveTextContent('784-1990-1234567-1');
    expect(personal).toHaveTextContent('May 14, 1990');
    expect(personal).toHaveTextContent('Penicillin (Rash)');
    expect(personal).toHaveTextContent('Asthma');
    expect(personal).toHaveTextContent('Test Contact');
    expect(personal).toHaveTextContent('+971511111111');
    // Allergies and conditions are changed in My Health, not here.
    expect(within(personal).getAllByRole('link', { name: 'Manage in My Health' })[0]).toHaveAttribute('href', '/patient/records');

    const insurance = document.getElementById('profile-insurance')!;
    expect(insurance).toHaveTextContent('Test Insurer');
    expect(insurance).toHaveTextContent('POL-1');
    expect(insurance).toHaveTextContent('MEM-1');
    expect(insurance).toHaveTextContent('Dec 31, 2026');
  });

  it('shows grey bars in the summary, not "Not set", while the health details load', async () => {
    let answer: (value: { data: unknown; error: unknown }) => void = () => {};
    patientProfileAnswer = new Promise((resolve) => {
      answer = resolve;
    });
    renderProfile();

    const summary = screen.getByRole('heading', { level: 2 }).parentElement!.parentElement!;
    expect(summary).not.toHaveTextContent('Not set');
    expect(summary).not.toHaveTextContent('Test Patient');
    await act(async () => answer({ data: null, error: null }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Test Patient');
    expect(summary).toHaveTextContent('Not set');
  });

  it('saves the personal details to the account and the health profile', async () => {
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    await user.click(screen.getAllByRole('button', { name: 'Edit profile' })[0]);
    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'Test Patient Renamed');
    await user.selectOptions(screen.getByLabelText('Blood type'), 'A+');
    await user.clear(screen.getByLabelText('Date of birth'));
    await user.clear(screen.getByLabelText('Emergency contact phone'));
    await user.type(screen.getByLabelText('Emergency contact phone'), '+971522222222');
    await user.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);

    expect(await screen.findByText('Personal information saved successfully!')).toBeInTheDocument();
    expect(calls('user_profiles', 'update')).toEqual([
      [{ full_name: 'Test Patient Renamed', emirates_id: '784-1990-1234567-1', date_of_birth: null, avatar_url: null }],
    ]);
    expect(builders.find((entry) => entry.table === 'user_profiles')?.builder.eq).toHaveBeenCalledWith('user_id', 'patient-1');
    expect(calls('patient_profiles', 'upsert')).toEqual([
      [
        {
          user_id: 'patient-1',
          blood_type: 'A+',
          emergency_contact_name: 'Test Contact',
          emergency_contact_phone: '+971522222222',
        },
        { onConflict: 'user_id' },
      ],
    ]);
    expect(refetchProfile).toHaveBeenCalled();
    // The form closes and the summary shows the new values.
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
    expect(document.getElementById('profile-personal')).toHaveTextContent('A+');
  });

  it('saves the insurance details the patient may change, on their own plan', async () => {
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    await user.click(screen.getAllByRole('button', { name: 'Edit insurance' })[0]);
    // The provider, network and coverage come from the plan and have no box to change them.
    expect(screen.queryByLabelText('Insurance provider')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Member ID'));
    await user.type(screen.getByLabelText('Member ID'), 'MEM-2');
    await user.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);

    expect(await screen.findByText('Insurance information saved successfully!')).toBeInTheDocument();
    expect(calls('patient_insurance', 'update')).toEqual([
      [{ policy_number: 'POL-1', member_id: 'MEM-2', card_photo_url: null, valid_from: '2026-01-01', valid_until: '2026-12-31' }],
    ]);
    expect(builders.find((entry) => entry.table === 'patient_insurance')?.builder.eq).toHaveBeenCalledWith('id', 'ins-1');
  });

  it('saves nothing for insurance when the patient has no plan', async () => {
    vi.mocked(usePatientInsurance).mockReturnValue({ data: { primaryPlan: null }, loading: false, error: null, refetch: vi.fn() } as never);
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    const insurance = document.getElementById('profile-insurance')!;
    expect(insurance).toHaveTextContent(i18n.t('patient.profile.noPlanLinked'));
    for (const button of within(insurance).getAllByRole('button', { name: 'Edit insurance' })) {
      expect(button).toBeDisabled();
      await user.click(button);
    }
    expect(screen.queryByLabelText('Member ID')).not.toBeInTheDocument();
    expect(calls('patient_insurance', 'update')).toHaveLength(0);
  });

  it('changes the profile photo, and refuses a file that is not a photo', async () => {
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    await user.click(screen.getByRole('button', { name: 'Change profile photo' }));
    await pickFile(new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please choose a JPG, PNG or WebP image.');
    expect(storageBucket.upload).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Change profile photo' }));
    await pickFile(png());
    expect(supabase.storage.from).toHaveBeenCalledWith('avatars');
    const [path] = storageBucket.upload.mock.calls[0] as unknown as [string];
    expect(path).toMatch(/^patient-1\/avatar_\d+\.png$/);
    expect(calls('user_profiles', 'update')).toEqual([[{ avatar_url: `https://files.test/avatars/${path}` }]]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses a profile photo over 5 MB', async () => {
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    await user.click(screen.getByRole('button', { name: 'Change profile photo' }));
    await pickFile(png('big.png', 5 * 1024 * 1024 + 1));
    expect(screen.getByRole('alert')).toHaveTextContent('This photo is too large. The maximum size is 5 MB.');
    expect(storageBucket.upload).not.toHaveBeenCalled();
  });

  it('keeps the Emirates ID photo private in the document vault and replaces the old one', async () => {
    vi.mocked(usePatientDocumentVault).mockReturnValue({
      data: [{ id: 'doc-old', originalFileName: 'emirates-id-front.jpg', storagePath: 'patient-1/old-front.jpg' }],
      loading: false,
      error: null,
      refetch: refetchVault,
    } as never);
    vi.mocked(uploadPatientDocument).mockResolvedValue({ storagePath: 'patient-1/new-front.png' } as never);
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    await user.click(screen.getByRole('button', { name: /Front side of Emirates ID/ }));
    await pickFile(png('IMG_0001.PNG'));

    const [upload] = vi.mocked(uploadPatientDocument).mock.calls[0];
    expect(upload).toMatchObject({
      patientId: 'patient-1',
      title: 'Emirates ID (front)',
      category: 'other',
      allowCareTeamAccess: false,
    });
    expect(upload.file.name).toBe('emirates-id-front.png');
    expect(softDeletePatientDocument).toHaveBeenCalledWith('doc-old');
    expect(refetchVault).toHaveBeenCalled();
  });

  it('opens the family form from the family section', async () => {
    const user = userEvent.setup();
    renderProfile();
    await screen.findAllByText('O+');

    const family = document.getElementById('profile-family')!;
    expect(family).toHaveTextContent('family list');
    await user.click(within(family).getAllByRole('button', { name: /Add member/ })[0]);
    expect(family).toHaveTextContent('family form open');
  });

  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderProfile();

    expect(screen.getByRole('heading', { level: 1, name: 'ملفي الشخصي' })).toBeInTheDocument();
    const personal = document.getElementById('profile-personal')!;
    await within(personal).findByText('O+');
    expect(personal).toHaveTextContent('١٩٩٠');
    expect(within(personal).getAllByRole('button', { name: 'تعديل الملف الشخصي' }).length).toBeGreaterThan(0);
  });
});
