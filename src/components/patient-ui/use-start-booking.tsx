import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UnfinishedBookingSheet } from './UnfinishedBookingSheet';
import { useAuth } from '../../lib/auth-context';
import { BOOKING_PATH, clearBookingDraft, readResumableBookingDraft, type BookingDraft } from '../../lib/booking-draft';

// Moved out of UnfinishedBookingSheet.tsx so that file exports only components (QA-535).

/**
 * For a plain Book appointment button: opens the booking, or first the "unfinished booking"
 * window when a booking was left half-way. Render `bookingSheet` somewhere on the page.
 * Booking a given doctor (?doctor=) or a reschedule does not use this; they start as before.
 */
export const useStartBooking = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [saved, setSaved] = useState<BookingDraft | null>(null);

  const startBooking = useCallback(() => {
    const draft = readResumableBookingDraft(user?.id ?? null);
    if (draft) setSaved(draft);
    else navigate(BOOKING_PATH);
  }, [navigate, user?.id]);

  const bookingSheet = saved ? (
    <UnfinishedBookingSheet
      draft={saved}
      onClose={() => setSaved(null)}
      onContinue={() => {
        setSaved(null);
        navigate(BOOKING_PATH);
      }}
      onStartNew={() => {
        clearBookingDraft();
        setSaved(null);
        navigate(BOOKING_PATH);
      }}
    />
  ) : null;

  return { startBooking, bookingSheet };
};
