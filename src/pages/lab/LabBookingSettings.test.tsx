import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import {
  loadLabBookingSettings,
  loadLabUpcomingBookings,
  saveLabBookingSettings,
  type LabBookingSettings,
} from '../../lib/lab-booking';
import { LabBookingSettingsCard } from './LabBookingSettings';

vi.mock('../../lib/lab-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/lab-booking')>()),
  loadLabBookingSettings: vi.fn(),
  loadLabUpcomingBookings: vi.fn(),
  saveLabBookingSettings: vi.fn(),
}));

const settings: LabBookingSettings = {
  bookingEnabled: true,
  maxPatientsPerWindow: 3,
  opensAt: '07:00',
  closesAt: '13:00',
  openDays: [1, 2, 3, 4, 5],
  preparationNote: 'Bring your Emirates ID.',
  updatedAt: '2026-12-20T08:00:00Z',
};

beforeEach(() => {
  vi.mocked(loadLabBookingSettings).mockResolvedValue(settings);
  vi.mocked(saveLabBookingSettings).mockResolvedValue(undefined);
  vi.mocked(loadLabUpcomingBookings).mockResolvedValue([
    { id: 'b1', orderId: 'o1', start: '2099-01-05T03:00:00Z', end: '2099-01-05T05:00:00Z', orderCode: 'LAB-1', patientName: 'Test Patient A' },
    { id: 'b2', orderId: 'o2', start: '2099-01-05T03:00:00Z', end: '2099-01-05T05:00:00Z', orderCode: 'LAB-2', patientName: null },
  ]);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab patient booking settings (QA-625, B-M10)', () => {
  it('shows the saved hours as 2-hour windows and the booked visits per window', async () => {
    render(<LabBookingSettingsCard labId="lab-1" />);
    expect(await screen.findByLabelText('Patients per window')).toHaveValue(3);
    expect(screen.getByTestId('lab-booking-window-preview')).toHaveTextContent('07:00, 09:00, 11:00');
    expect(screen.getByLabelText('Preparation notes for patients')).toHaveValue('Bring your Emirates ID.');

    const list = screen.getByRole('list', { name: 'Booked visits' });
    expect(within(list).getByText('2 of 3 booked')).toBeInTheDocument();
    expect(within(list).getByText('LAB-1 · Test Patient A, LAB-2')).toBeInTheDocument();
    expect(within(list).getByText(/07:00–09:00/)).toBeInTheDocument();
  });

  it('saves the limit, days and notes for this lab', async () => {
    const user = userEvent.setup();
    render(<LabBookingSettingsCard labId="lab-1" />);
    const max = await screen.findByLabelText('Patients per window');
    await user.clear(max);
    await user.type(max, '5');
    await user.click(screen.getByRole('checkbox', { name: 'Sat' }));
    await user.click(screen.getByRole('button', { name: 'Save booking settings' }));

    expect(saveLabBookingSettings).toHaveBeenCalledWith(
      'lab-1',
      expect.objectContaining({ maxPatientsPerWindow: 5, openDays: [1, 2, 3, 4, 5, 6], bookingEnabled: true }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Booking settings saved.');
  });

  it('does not save hours that give no 2-hour window', async () => {
    const user = userEvent.setup();
    render(<LabBookingSettingsCard labId="lab-1" />);
    const closes = await screen.findByLabelText('Last window ends');
    await user.clear(closes);
    await user.type(closes, '08:00');
    await user.click(screen.getByRole('button', { name: 'Save booking settings' }));

    expect(saveLabBookingSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Closing time must be at least 2 hours after opening time.');
  });

  it('shows the database message when the save is refused', async () => {
    vi.mocked(saveLabBookingSettings).mockRejectedValue({ code: '42501', message: 'Only this lab' });
    const user = userEvent.setup();
    render(<LabBookingSettingsCard labId="lab-1" />);
    await user.click(await screen.findByRole('button', { name: 'Save booking settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("You don't have permission to do this.");
  });
});
