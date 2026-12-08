import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BottomSheet } from './BottomSheet';
import { InitialsAvatar, appointmentUi, ui } from './ui';
import { useAuth } from '../../lib/auth-context';
import {
  BOOKING_PATH,
  clearBookingDraft,
  readResumableBookingDraft,
  type BookingDraft,
} from '../../lib/booking-draft';
import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';
import { specialtyLabel } from '../../lib/specialty-label';

const TOTAL_STEPS = 5;

/**
 * "You have an unfinished booking": opened by a Book button when a booking was left half-way.
 * Continue booking (white, first) goes back to the saved step; Start new booking (main,
 * Appointments teal) clears it and starts at step 1. X or the dark area closes it and keeps it.
 */
export const UnfinishedBookingSheet = ({
  draft,
  onClose,
  onContinue,
  onStartNew,
}: {
  draft: BookingDraft;
  onClose: () => void;
  onContinue: () => void;
  onStartNew: () => void;
}) => {
  const { t, i18n } = useTranslation('common');
  const lang = i18n.language;
  const step = Math.min(Math.max(Math.round(draft.step) || 1, 1), TOTAL_STEPS);

  const slotText = (() => {
    if (!draft.selectedSlotIso) return null;
    const date = new Date(draft.selectedSlotIso);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleString(
      resolveLocale(lang),
      dateTimeFormatWithNumerals(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    );
  })();
  const specialtyText = draft.doctorName
    ? draft.doctorSpecialty
      ? specialtyLabel(t, lang, draft.doctorSpecialty)
      : t('shared.generalPractice')
    : null;
  const subLine = [specialtyText, slotText].filter(Boolean).join(' · ');
  const stepLine = t('patientUi.book.unfinished.stoppedAt', { step, total: TOTAL_STEPS });

  return (
    <BottomSheet
      title={t('patientUi.book.unfinished.title')}
      onClose={onClose}
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onContinue} className={`${ui.btnSecondary} px-3`}>
            {t('patientUi.book.unfinished.continue')}
          </button>
          <button type="button" onClick={onStartNew} className={`${appointmentUi.btnPrimary} px-3`}>
            {t('patientUi.book.unfinished.startNew')}
          </button>
        </div>
      }
    >
      <div className="space-y-3 pb-1 text-sm text-slate-600">
        <p>{t('patientUi.book.unfinished.body')}</p>
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3">
          {draft.doctorName ? (
            <InitialsAvatar name={draft.doctorName} seed={draft.selectedDoctorId ?? undefined} size={44} />
          ) : null}
          <div className="min-w-0">
            {draft.doctorName ? (
              <p className="truncate text-base font-semibold text-slate-900">
                <bdi>{draft.doctorName}</bdi>
              </p>
            ) : null}
            {subLine ? <p className="text-sm text-slate-600">{subLine}</p> : null}
            <p className={`${draft.doctorName ? 'mt-0.5 text-[13px]' : 'text-sm'} font-semibold text-[#0F766E]`}>{stepLine}</p>
          </div>
        </div>
        <p className="text-[13px] text-slate-500">{t('patientUi.book.unfinished.note')}</p>
      </div>
    </BottomSheet>
  );
};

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
