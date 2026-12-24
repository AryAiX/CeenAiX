import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PatientLabOrderRecord } from '../../hooks/use-patient-lab-results';
import i18n from '../../i18n';
import { bookLabWindow, cancelLabBooking, loadLabBookingOptions, type LabBookingOptions } from '../../lib/lab-booking';
import { saveTextFile } from '../../lib/save-file';
import { LabBookingPanel } from './LabBookingPanel';

vi.mock('../../lib/lab-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/lab-booking')>()),
  loadLabBookingOptions: vi.fn(),
  bookLabWindow: vi.fn(),
  cancelLabBooking: vi.fn(),
}));
vi.mock('../../lib/save-file', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/save-file')>()),
  saveTextFile: vi.fn(),
}));

const order = {
  id: 'order-1',
  lab_order_code: 'LAB-0625',
  labName: 'Gamma Lab',
  labAddress: 'Al Wasl Road, Dubai',
  labCity: 'Dubai',
  parentItems: [{ test_name: 'HbA1c' }, { test_name: 'Lipid panel' }],
} as unknown as PatientLabOrderRecord;

// 03:00 UTC = 07:00 Dubai; 05:00 UTC = 09:00 Dubai.
const W1 = '2099-01-04T03:00:00.000Z';
const W2 = '2099-01-04T05:00:00.000Z';

const options = (patch: Partial<LabBookingOptions> = {}): LabBookingOptions => ({
  labAssigned: true,
  bookingEnabled: true,
  canBook: true,
  maxPatientsPerWindow: 4,
  preparationNote: 'Bring your Emirates ID.',
  fastingRequired: true,
  fastingInstructions: 'No food after 10 PM.',
  windows: [
    { start: W1, end: '2099-01-04T05:00:00.000Z', placesLeft: 0, mine: false },
    { start: W2, end: '2099-01-04T07:00:00.000Z', placesLeft: 3, mine: false },
  ],
  booking: null,
  ...patch,
});

const booked = (patch: Partial<LabBookingOptions> = {}) =>
  options({
    booking: { id: 'booking-1', start: W2, end: '2099-01-04T07:00:00.000Z' },
    windows: [
      { start: W1, end: '2099-01-04T05:00:00.000Z', placesLeft: 0, mine: false },
      { start: W2, end: '2099-01-04T07:00:00.000Z', placesLeft: 3, mine: true },
    ],
    ...patch,
  });

const renderPanel = () =>
  render(
    <MemoryRouter>
      <LabBookingPanel order={order} />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.mocked(bookLabWindow).mockResolvedValue('booking-1');
  vi.mocked(cancelLabBooking).mockResolvedValue(undefined);
  vi.mocked(saveTextFile).mockResolvedValue(undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab booking panel (QA-625, B-M10)', () => {
  it('lists the lab windows in Dubai time, with places left, and a full window cannot be picked', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValue(options());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));

    const windows = screen.getByRole('group', { name: '2-hour window' });
    expect(within(windows).getByRole('button', { name: '07:00–09:00, full' })).toBeDisabled();
    expect(within(windows).getByRole('button', { name: '09:00–11:00, 3 places left' })).toBeEnabled();
    expect(screen.getByText('Times are Dubai time.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Book this window' })).toBeDisabled();
  });

  it('shows the preparation notes: the fasting instructions and the lab note', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValue(options());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));

    const preparation = screen.getByTestId('lab-booking-preparation');
    expect(within(preparation).getByText('Before your visit')).toBeInTheDocument();
    expect(within(preparation).getByText('No food after 10 PM.')).toBeInTheDocument();
    expect(within(preparation).getByText('Bring your Emirates ID.')).toBeInTheDocument();
  });

  it('books the chosen window and then shows the booking', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValueOnce(options()).mockResolvedValue(booked());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));
    await user.click(screen.getByRole('button', { name: '09:00–11:00, 3 places left' }));
    await user.click(screen.getByRole('button', { name: 'Book this window' }));

    expect(bookLabWindow).toHaveBeenCalledWith('order-1', W2);
    const card = await screen.findByTestId('lab-booking-booked');
    expect(within(card).getByText('Your lab visit is booked')).toBeInTheDocument();
    expect(within(card).getByText('09:00–11:00 (Dubai time)')).toBeInTheDocument();
    expect(within(card).getByText('LAB-0625')).toBeInTheDocument();
  });

  it('says so when the window filled up meanwhile, and reloads the places', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValue(options());
    vi.mocked(bookLabWindow).mockRejectedValue({ code: 'P0001', hint: 'window_full', message: 'This window is full.' });
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));
    await user.click(screen.getByRole('button', { name: '09:00–11:00, 3 places left' }));
    await user.click(screen.getByRole('button', { name: 'Book this window' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That window has just filled up. Please choose another time.');
    expect(loadLabBookingOptions).toHaveBeenCalledTimes(2);
  });

  it('opens straight on the booking, and the calendar invite has the real window in the patient language', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(loadLabBookingOptions).mockResolvedValue(booked());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'أضف إلى التقويم' }));

    expect(saveTextFile).toHaveBeenCalledTimes(1);
    const [ics, fileName, mime] = vi.mocked(saveTextFile).mock.calls[0];
    expect(fileName).toBe('lab-visit-LAB-0625.ics');
    expect(mime).toBe('text/calendar');
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('DTSTART:20990104T050000Z');
    expect(unfolded).toContain('DTEND:20990104T070000Z');
    expect(unfolded).toContain('SUMMARY:زيارة المختبر في Gamma Lab');
    expect(unfolded).toContain('الصيام: No food after 10 PM.');
    expect(unfolded).toContain('من المختبر: Bring your Emirates ID.');
    expect(unfolded).not.toContain('Lab Tests at');
  });

  it('cancels a booking after confirming', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValueOnce(booked()).mockResolvedValue(options());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Cancel booking' }));
    expect(cancelLabBooking).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));

    expect(cancelLabBooking).toHaveBeenCalledWith('booking-1');
    expect(await screen.findByTestId('lab-booking-choose')).toBeInTheDocument();
  });

  it('can move the booking to another window', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValue(booked());
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Change time' }));
    const windows = screen.getByRole('group', { name: '2-hour window' });
    expect(within(windows).getByText('Your booking')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep my current time' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move my booking here' })).toBeDisabled();
  });

  it('explains when the lab does not take online bookings yet', async () => {
    vi.mocked(loadLabBookingOptions).mockResolvedValue(options({ bookingEnabled: false, canBook: false, windows: [] }));
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Book a visit at Gamma Lab' }));
    expect(
      screen.getByText("This lab doesn't take online bookings yet. Message your care team to arrange your visit."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Book this window' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Message my care team' })).toBeInTheDocument());
  });
});
