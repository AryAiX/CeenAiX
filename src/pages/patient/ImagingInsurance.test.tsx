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
