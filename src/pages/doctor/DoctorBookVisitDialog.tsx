import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { fetchAppointmentPriceQuote, priceReasonForPatientBooking, type AppointmentPriceQuote } from '../../lib/appointment-price';
import { CLINIC_APPOINTMENT_REASONS, visitReasonLabel } from '../../lib/clinic-booking';
import { clinicTodayKey, formatClinicSlot } from '../../lib/clinic-booking-time';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
import {
  bookVisitAsDoctor,
  doctorBookingErrorKey,
  isDoctorSlotGone,
  loadDoctorDaySlots,
  type DoctorVisitType,
} from '../../lib/doctor-booking';

const K = 'doctorBooking';

type PriceState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; quote: AppointmentPriceQuote | null };

/**
 * QA-621 (B-D03): the doctor books a visit for one of their patients, straight away, in one of
 * their own free slots. The patient is notified and can cancel or reschedule.
 */
export default function DoctorBookVisitDialog({
  doctorId,
  patientId,
  patientName,
  onClose,
  onBooked,
}: {
  doctorId: string;
  patientId: string;
  patientName: string;
  onClose: () => void;
  onBooked: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const dateId = useId();
  const typeId = useId();
  const reasonId = useId();
  const notesId = useId();
  const [dateKey, setDateKey] = useState(() => clinicTodayKey());
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [time, setTime] = useState('');
  const [type, setType] = useState<DoctorVisitType>('in_person');
  const [reason, setReason] = useState<string>('Follow-up Visit');
  const [notes, setNotes] = useState('');
  const [price, setPrice] = useState<PriceState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadSlots = useCallback(
    async (day: string) => {
      setSlots(null);
      setSlotsFailed(false);
      setTime('');
      try {
        setSlots(await loadDoctorDaySlots(doctorId, day));
      } catch (caught) {
        console.error('[doctor] booking slots failed:', caught);
        setSlotsFailed(true);
      }
    },
    [doctorId]
  );

  useEffect(() => {
    if (dateKey) void loadSlots(dateKey);
  }, [dateKey, loadSlots]);

  useEffect(() => {
    let cancelled = false;
    setPrice({ status: 'loading' });
    fetchAppointmentPriceQuote(supabase, { doctorId, type, reason: priceReasonForPatientBooking(reason) })
      .then((quote) => {
        if (!cancelled) setPrice({ status: 'ready', quote });
      })
      .catch(() => {
        if (!cancelled) setPrice({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [doctorId, type, reason]);

  const submit = async () => {
    if (busy || !time) return;
    setBusy(true);
    setError(null);
    try {
      await bookVisitAsDoctor({ patientId, dateKey, time, type, reason, notes });
      onBooked(t(`${K}.booked`, { name: patientName, when: formatClinicSlot(dateKey, time, i18n.language) }));
    } catch (caught) {
      console.error('[doctor] booking failed:', caught);
      setError(t(doctorBookingErrorKey(caught)));
      setBusy(false);
      if (isDoctorSlotGone(caught)) void loadSlots(dateKey);
    }
  };

  const field = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none';
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">{t(`${K}.title`, { name: patientName })}</h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${K}.intro`)}</p>

        <label htmlFor={dateId} className="mt-4 block text-sm font-semibold text-slate-700">{t(`${K}.dateLabel`)}</label>
        <input id={dateId} type="date" value={dateKey} min={clinicTodayKey()} onChange={(event) => setDateKey(event.target.value)} className={field} />

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-slate-700">{t(`${K}.timeLabel`)}</legend>
          {slotsFailed ? (
            <p role="alert" className="mt-1 text-sm text-red-700">{t(`${K}.slotsFailed`)}</p>
          ) : slots === null ? (
            <p className="mt-1 text-sm text-slate-500">{t(`${K}.loadingSlots`)}</p>
          ) : slots.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">{t(`${K}.noSlots`)}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t(`${K}.timeLabel`)}>
              {slots.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  role="radio"
                  aria-checked={time === slot}
                  onClick={() => setTime(slot)}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${
                    time === slot ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <bdi dir="ltr">{slot}</bdi>
                </button>
              ))}
            </div>
          )}
        </fieldset>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={typeId} className="block text-sm font-semibold text-slate-700">{t(`${K}.typeLabel`)}</label>
            <select id={typeId} value={type} onChange={(event) => setType(event.target.value as DoctorVisitType)} className={field}>
              <option value="in_person">{t(`${K}.inPerson`)}</option>
              <option value="virtual">{t(`${K}.video`)}</option>
            </select>
          </div>
          <div>
            <label htmlFor={reasonId} className="block text-sm font-semibold text-slate-700">{t(`${K}.reasonLabel`)}</label>
            <select id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} className={field}>
              {CLINIC_APPOINTMENT_REASONS.map((option) => (
                <option key={option} value={option}>{visitReasonLabel(t, option)}</option>
              ))}
            </select>
          </div>
        </div>

        <label htmlFor={notesId} className="mt-4 block text-sm font-semibold text-slate-700">{t(`${K}.notesLabel`)}</label>
        <textarea id={notesId} value={notes} maxLength={2000} rows={2} onChange={(event) => setNotes(event.target.value)} className={field} />

        <div data-testid="doctor-book-price" className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs font-semibold text-slate-600">{t(`${K}.price`)}</span>
          {price.status === 'loading' ? (
            <span className="text-xs text-slate-400">…</span>
          ) : price.status === 'error' ? (
            <span className="text-xs text-amber-600">{t(`${K}.priceFailed`)}</span>
          ) : price.quote?.amount != null ? (
            <span className="text-sm font-bold text-slate-900">{formatLocaleCurrency(price.quote.amount, i18n.language, price.quote.currency)}</span>
          ) : (
            <span className="text-xs text-slate-500">{t(`${K}.priceNotSet`)}</span>
          )}
        </div>
        <p className="mt-3 text-xs text-slate-500">{t(`${K}.patientTold`)}</p>

        {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${K}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || !time}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy ? t(`${K}.booking`) : t(`${K}.confirm`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
