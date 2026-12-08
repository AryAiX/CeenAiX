// A booking in progress is kept for this browser tab, so leaving mid-way (to check
// something, take a screenshot, read a message) and coming back can pick up where it was.
// The Book buttons on Appointments and the Dashboard ask first (UnfinishedBookingSheet):
// start a new booking or continue the saved one (rezhina 2026-12-08).
export const BOOKING_DRAFT_KEY = 'ceenaix.bookingDraft';
export const BOOKING_PATH = '/patient/appointments/book';

export type BookingDraft = {
  userId: string | null;
  step: number;
  selectedDoctorId: string | null;
  /** Shown in the "unfinished booking" window only. */
  doctorName?: string | null;
  /** Saved English specialty, translated when shown. */
  doctorSpecialty?: string | null;
  selectedDate: string | null;
  selectedSlotIso: string | null;
  searchTerm: string;
  selectedSpecializationIds: string[];
  chiefComplaint: string;
  notes: string;
  appointmentType: 'in_person' | 'virtual';
};

export const readBookingDraft = (): BookingDraft | null => {
  try {
    const raw = typeof window !== 'undefined' ? window.sessionStorage.getItem(BOOKING_DRAFT_KEY) : null;
    return raw ? (JSON.parse(raw) as BookingDraft) : null;
  } catch {
    return null;
  }
};

export const writeBookingDraft = (draft: BookingDraft) => {
  try {
    window.sessionStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage can be unavailable (private mode). The booking still works, it just is not kept.
  }
};

export const clearBookingDraft = () => {
  try {
    window.sessionStorage.removeItem(BOOKING_DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
};

/**
 * The saved booking of this patient, if it holds anything worth going back to
 * (past step 1, or something already picked or typed). Otherwise null.
 */
export const readResumableBookingDraft = (userId: string | null): BookingDraft | null => {
  const draft = readBookingDraft();
  if (!draft || draft.userId !== userId) return null;
  const hasProgress =
    draft.step > 1 ||
    Boolean(draft.selectedDoctorId) ||
    (draft.selectedSpecializationIds?.length ?? 0) > 0 ||
    Boolean(draft.chiefComplaint?.trim()) ||
    Boolean(draft.notes?.trim());
  return hasProgress ? draft : null;
};
