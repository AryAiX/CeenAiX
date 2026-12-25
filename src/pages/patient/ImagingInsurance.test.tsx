import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useImagingStudies, usePatientInsurance } from '../../hooks';
import i18n from '../../i18n';
import { useAuth } from '../../lib/auth-context';
import { PatientImaging } from './Imaging';
import { PatientInsurance } from './Insurance';

vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useImagingStudies: vi.fn(), usePatientInsurance: vi.fn() };
});
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
// QA-640: these tests are not about the insurer's contact details.
vi.mock('../../hooks/use-insurer-contact', () => ({
  usePatientInsurerContacts: () => ({ data: {}, loading: false, error: null, refetch: () => undefined }),
}));

const RAW = 'permission denied for table imaging_studies';

describe('Imaging and Insurance load errors (QA-561)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('Imaging shows a plain message, not the database error', () => {
    vi.mocked(useImagingStudies).mockReturnValue({ data: [], loading: false, error: RAW, refetch: vi.fn() } as never);
    render(
      <MemoryRouter>
        <PatientImaging />
      </MemoryRouter>
    );

    expect(screen.getByText('Imaging data could not be loaded right now.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('Insurance shows a plain message, not the database error', () => {
    vi.mocked(usePatientInsurance).mockReturnValue({ data: null, loading: false, error: RAW, refetch: vi.fn() } as never);
    render(
      <MemoryRouter>
        <PatientInsurance />
      </MemoryRouter>
    );

    expect(screen.getByText('Insurance data could not be loaded right now.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });
});

const study = {
  id: 'study-1',
  releasedAt: '2026-12-01T08:00:00Z',
  scheduledAt: '2026-11-30T08:00:00Z',
  modality: 'MRI',
  studyName: 'Knee MRI',
  clinicName: 'Alpha Imaging',
  doctorName: 'Doctor 1',
  status: 'released',
  alerts: [],
  recommendations: null,
  findings: 'No tear.',
  impression: null,
};

describe('Imaging share text (QA-562)', () => {
  let share: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(useImagingStudies).mockReturnValue({ data: [study], loading: false, error: null, refetch: vi.fn() } as never);
    share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  });

  afterEach(async () => {
    Reflect.deleteProperty(navigator, 'share');
    await i18n.changeLanguage('en');
  });

  const sharedText = async () => {
    render(
      <MemoryRouter>
        <PatientImaging />
      </MemoryRouter>
    );
    await userEvent.click(screen.getAllByRole('button', { name: i18n.t('patient.imaging.shareStudies') })[0]);
    return String((share.mock.calls[0]?.[0] as { text?: string } | undefined)?.text ?? '');
  };

  it('uses the page status words in English', async () => {
    await i18n.changeLanguage('en');
    const text = await sharedText();
    expect(text).toContain('Facility: Alpha Imaging');
    expect(text).toContain('Status: Report released');
    expect(text).not.toContain('reviewed');
  });

  it('uses Arabic labels and status words on the Arabic page', async () => {
    await i18n.changeLanguage('ar');
    const text = await sharedText();
    expect(text).toContain('المنشأة: Alpha Imaging');
    expect(text).toContain('الحالة: صدر التقرير');
    expect(text).not.toMatch(/Date:|Facility:|Status:|reviewed/);
  });
});

describe('Insurance benefits without made-up numbers (QA-563)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientInsurance).mockReturnValue({
      data: {
        primaryPlan: {
          id: 'plan-1',
          planName: 'Gold',
          providerCompany: 'Test Insurer',
          coverageType: 'comprehensive',
          networkType: null,
          coPayPercent: 20,
          annualLimit: 100000,
          annualLimitUsed: 5000,
          policyNumber: 'POL-1',
          memberId: 'MEM-1',
          cardPhotoUrl: null,
          validFrom: null,
          validUntil: null,
          isPrimary: true,
          isActive: true,
        },
        plans: [],
        activity: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
  });

  it('shows the plan percentage only where it comes from the plan, and "Check with your insurer" elsewhere', async () => {
    render(
      <MemoryRouter>
        <PatientInsurance />
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole('tab', { name: /Covered benefits/ }));

    // Specialists, labs and telehealth come from the plan's 20% co-pay: 80% covered.
    expect(screen.getAllByText('80%').length).toBeGreaterThanOrEqual(3);
    // Pharmacy and physio used to show "80% - 10%"; preventive care used to show "100%, No co-pay".
    expect(screen.queryByText('70%')).not.toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
    expect(screen.queryByText('No co-pay')).not.toBeInTheDocument();
    expect(screen.getAllByText('Check with your insurer')).toHaveLength(3);
  });
});

describe('Insurance Arabic layout (QA-564)', () => {
  const physicalClasses = (root: HTMLElement) =>
    Array.from(root.querySelectorAll('[class]'))
      .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
      .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name))
      // Centring with left-1/2 + -translate-x-1/2 is the same in both directions.
      .filter((name) => !/^-?(left|right)-1\/2$/.test(name));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
    vi.mocked(usePatientInsurance).mockReturnValue({
      data: { primaryPlan: null, plans: [], activity: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('uses only logical (start / end) classes, so the insurance card mirrors in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const { container } = render(
      <MemoryRouter>
        <PatientInsurance />
      </MemoryRouter>
    );
    expect(physicalClasses(container)).toEqual([]);
  });
});
