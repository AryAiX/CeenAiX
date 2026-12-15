import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useImagingStudies, usePatientInsurance } from '../../hooks';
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
