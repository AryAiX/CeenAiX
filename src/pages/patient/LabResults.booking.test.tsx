import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientLabResults } from '../../hooks';
import type { PatientLabOrderRecord } from '../../hooks/use-patient-lab-results';
import { useAuth } from '../../lib/auth-context';
import { loadLabBookingOptions } from '../../lib/lab-booking';
import { PatientLabResults } from './LabResults';

vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, usePatientLabResults: vi.fn() };
});
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/lab-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/lab-booking')>()),
  loadLabBookingOptions: vi.fn(),
}));

const upcoming = {
  id: 'upcoming',
  patient_id: 'patient-1',
  doctor_id: 'doctor-1',
  status: 'ordered',
  ordered_at: '2026-12-14T08:00:00Z',
  results_released_at: null,
  lab_order_code: 'LAB-upcoming',
  due_by: null,
  fasting_required: false,
  doctorName: 'Doctor 1',
  labName: 'Gamma Lab',
  labAddress: null,
  labCity: null,
  items: [],
  parentItems: [
    { id: 'lipid', lab_order_id: 'upcoming', parent_item_id: null, test_name: 'Lipid panel', status: 'ordered', fasting_required: false },
  ],
  subItemsByParent: {},
  abnormalCount: 0,
  resultedCount: 0,
  pendingCount: 1,
  normalCount: 0,
  monitorCount: 0,
  reviewStatus: 'pending',
  daysUntilDue: 5,
  daysSinceOrdered: 3,
  trends: {},
  isUpcoming: true,
} as unknown as PatientLabOrderRecord;

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  vi.mocked(usePatientLabResults).mockReturnValue({ data: [upcoming], loading: false, error: null, refetch: vi.fn() } as never);
  vi.mocked(loadLabBookingOptions).mockResolvedValue({
    labAssigned: true,
    bookingEnabled: true,
    canBook: true,
    maxPatientsPerWindow: 4,
    preparationNote: null,
    fastingRequired: false,
    fastingInstructions: null,
    windows: [{ start: '2099-01-04T05:00:00.000Z', end: '2099-01-04T07:00:00.000Z', placesLeft: 2, mine: false }],
    booking: null,
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('PatientLabResults lab booking (QA-625, B-M10)', () => {
  it('books a real lab window instead of the "not available yet" form', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PatientLabResults />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('tab', { name: /Upcoming/ }));
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));

    expect(loadLabBookingOptions).toHaveBeenCalledWith('upcoming');
    expect(screen.getByRole('button', { name: '09:00–11:00, 2 places left' })).toBeInTheDocument();
    expect(screen.queryByText(/Online lab booking is not available yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm lab appointment' })).not.toBeInTheDocument();
  });
});
