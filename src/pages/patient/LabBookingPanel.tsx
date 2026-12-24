import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CalendarPlus, Clock, Info } from 'lucide-react';
import { BOX, MINI_LABEL, Note } from '../../components/patient-ui/SectionParts';
import { labResultsUi as lui, ui } from '../../components/patient-ui/ui';
import type { PatientLabOrderRecord } from '../../hooks/use-patient-lab-results';
import {
  bookLabWindow,
  buildLabBookingIcs,
  cancelLabBooking,
  formatLabWindowDay,
  formatLabWindowTime,
  groupLabWindowsByDay,
  labBookingErrorKey,
  loadLabBookingOptions,
  type LabBookingOptions,
} from '../../lib/lab-booking';
import { saveTextFile } from '../../lib/save-file';

// QA-625 / B-M10: the patient books one of the lab's 2-hour windows (Parnia, 24 Dec), sees the
// preparation notes, and can add the real window to their calendar, change it or cancel it.

type Mode = 'closed' | 'choose' | 'booked';

export const LabBookingPanel = ({ order }: { order: PatientLabOrderRecord }) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('closed');
  const [options, setOptions] = useState<LabBookingOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dayKey, setDayKey] = useState<string | null>(null);
  const [selectedStart, setSelectedStart] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const next = await loadLabBookingOptions(order.id);
      setOptions(next);
      return next;
    } catch {
      setLoadFailed(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, [order.id]);

  useEffect(() => {
    let active = true;
    loadLabBookingOptions(order.id)
      .then((next) => {
        if (!active) return;
        setOptions(next);
        if (next.booking) setMode('booked');
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [order.id]);

  const days = useMemo(() => groupLabWindowsByDay(options?.windows ?? []), [options?.windows]);
  const activeDay = days.find((day) => day.key === dayKey) ?? days[0] ?? null;
  const language = i18n.language || 'en';
  const labName = order.labName ?? t('labBooking.thisLab');

  const preparation = options ? (
    options.fastingRequired || options.fastingInstructions || options.preparationNote ? (
      <div className="grid gap-2" data-testid="lab-booking-preparation">
        <p className={MINI_LABEL}>{t('labBooking.preparationTitle')}</p>
        {options.fastingRequired || options.fastingInstructions ? (
          <Note tone="violet" icon={<Clock className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
            {options.fastingInstructions ?? t('labBooking.fastingDefault')}
          </Note>
        ) : null}
        {options.preparationNote ? <Note tone="grey">{options.preparationNote}</Note> : null}
      </div>
    ) : null
  ) : null;

  const handleBook = async () => {
    if (!selectedStart || saving) return;
    setSaving(true);
    setErrorKey(null);
    try {
      await bookLabWindow(order.id, selectedStart);
      const next = await refresh();
      setSelectedStart(null);
      setMode(next?.booking ? 'booked' : 'choose');
    } catch (error) {
      setErrorKey(labBookingErrorKey(error));
      // A full window or a stale list: show the lab's current places.
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    const booking = options?.booking;
    if (!booking || saving) return;
    setSaving(true);
    setErrorKey(null);
    try {
      await cancelLabBooking(booking.id);
      await refresh();
      setConfirmCancel(false);
      setMode('choose');
    } catch (error) {
      setErrorKey(labBookingErrorKey(error));
    } finally {
      setSaving(false);
    }
  };

  const handleCalendar = () => {
    const booking = options?.booking;
    if (!booking) return;
    const tests = order.parentItems.map((item) => item.test_name).filter(Boolean).join(', ');
    const lines = [
      tests ? t('labBooking.invite.tests', { tests }) : null,
      order.lab_order_code ? t('labBooking.invite.reference', { code: order.lab_order_code }) : null,
      options?.fastingRequired || options?.fastingInstructions
        ? t('labBooking.invite.fasting', { text: options?.fastingInstructions ?? t('labBooking.fastingDefault') })
        : null,
      options?.preparationNote ? t('labBooking.invite.note', { text: options.preparationNote }) : null,
    ].filter((line): line is string => Boolean(line));
    const ics = buildLabBookingIcs({
      bookingId: booking.id,
      start: booking.start,
      end: booking.end,
      title: t('labBooking.invite.title', { lab: labName }),
      description: lines.join('\n'),
      location: [order.labName, order.labAddress ?? order.labCity].filter(Boolean).join(', '),
    });
    void saveTextFile(ics, `lab-visit-${order.lab_order_code ?? booking.id}.ics`, 'text/calendar').catch(() => undefined);
  };

  const errorNote = errorKey ? (
    <p role="alert" className="rounded-[14px] border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-800">
      {t(`labBooking.errors.${errorKey}`)}
    </p>
  ) : null;

  if (loading && !options) {
    return <p className="mt-3 text-sm text-slate-500">{t('labBooking.loading')}</p>;
  }

  if (loadFailed && !options) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <p role="alert" className="text-sm text-red-700">
          {t('labBooking.loadFailed')}
        </p>
        <button type="button" onClick={() => void refresh()} className={ui.btnSecondary}>
          {t('labBooking.retry')}
        </button>
      </div>
    );
  }

  if (!options) return null;

  // Booked: the real window, the preparation notes, and what the patient can do next.
  if (options.booking && mode !== 'choose') {
    const booking = options.booking;
    const rows: Array<[string, string]> = [
      [t('labBooking.booked.lab'), labName],
      [t('labBooking.booked.day'), formatLabWindowDay(booking.start, language)],
      [t('labBooking.booked.time'), t('labBooking.windowDubai', { time: formatLabWindowTime(booking.start, booking.end) })],
    ];
    if (order.labAddress) rows.push([t('labBooking.booked.address'), order.labAddress]);
    if (order.lab_order_code) rows.push([t('labBooking.booked.reference'), order.lab_order_code]);
    return (
      <div className={`${BOX} mt-3`} data-testid="lab-booking-booked">
        <div className="grid gap-3 p-4">
          <h2 className={ui.sectionTitle}>{t('labBooking.booked.title')}</h2>
          <div>
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-2.5 border-t border-slate-100 py-2 text-sm">
                <span className="text-slate-500">{label}</span>
                <b className="text-end font-bold text-slate-900">{value}</b>
              </div>
            ))}
          </div>
          {preparation}
          {errorNote}
          {confirmCancel ? (
            <div className="grid gap-2 rounded-[14px] border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm text-slate-700">{t('labBooking.cancelConfirm')}</p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setConfirmCancel(false)} className={ui.btnSecondary} disabled={saving}>
                  {t('labBooking.keepBooking')}
                </button>
                <button type="button" onClick={() => void handleCancel()} className={lui.btnPrimary} disabled={saving}>
                  {t('labBooking.cancelYes')}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-3">
              <button type="button" onClick={handleCalendar} className={lui.btnPrimary}>
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                {t('labBooking.addToCalendar')}
              </button>
              {options.canBook ? (
                <button
                  type="button"
                  onClick={() => {
                    setErrorKey(null);
                    setSelectedStart(null);
                    setMode('choose');
                  }}
                  className={ui.btnSecondary}
                >
                  {t('labBooking.change')}
                </button>
              ) : null}
              {new Date(booking.start).getTime() > Date.now() ? (
                <button type="button" onClick={() => setConfirmCancel(true)} className={ui.btnSecondary}>
                  {t('labBooking.cancel')}
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'closed') {
    return (
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={() => setMode('choose')} className={`${lui.btnPrimary} max-sm:w-full`}>
          {order.labName ? t('labBooking.openCta', { lab: order.labName }) : t('labBooking.openCtaNoLab')}
        </button>
      </div>
    );
  }

  const unavailableKey = !options.labAssigned
    ? 'labBooking.noLab'
    : !options.bookingEnabled
      ? 'labBooking.labNotTaking'
      : !options.canBook
        ? 'labBooking.notBookable'
        : days.length === 0
          ? 'labBooking.noWindows'
          : null;

  return (
    <div className={`${BOX} mt-3`} data-testid="lab-booking-choose">
      <div className="grid gap-3 p-4">
        <h2 className={ui.sectionTitle}>{t('labBooking.chooseTitle', { lab: labName })}</h2>
        {preparation}
        {unavailableKey ? (
          <>
            <Note tone="violet" icon={<Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
              {t(unavailableKey)}
            </Note>
            <div className="flex justify-end">
              <button type="button" onClick={() => navigate('/patient/messages')} className={ui.btnSecondary}>
                {t('labBooking.messageCareTeam')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-slate-500">{t('labBooking.windowsHint')}</p>
            <div role="group" aria-label={t('labBooking.dayGroup')} className="flex gap-2 overflow-x-auto pb-1">
              {days.map((day) => {
                const selected = activeDay?.key === day.key;
                return (
                  <button
                    key={day.key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDayKey(day.key);
                      setSelectedStart(null);
                    }}
                    className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold ${
                      selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {formatLabWindowDay(day.windows[0].start, language)}
                  </button>
                );
              })}
            </div>
            <div role="group" aria-label={t('labBooking.windowGroup')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(activeDay?.windows ?? []).map((window) => {
                const time = formatLabWindowTime(window.start, window.end);
                const full = window.placesLeft <= 0 && !window.mine;
                const selected = selectedStart === window.start;
                return (
                  <button
                    key={window.start}
                    type="button"
                    disabled={full}
                    aria-pressed={selected}
                    aria-label={
                      full
                        ? t('labBooking.windowFullLabel', { time })
                        : t('labBooking.windowLabel', { time, count: window.placesLeft })
                    }
                    onClick={() => setSelectedStart(window.start)}
                    className={`rounded-[14px] border px-3 py-2 text-start text-sm ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                        : full
                          ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400'
                          : 'border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <b className="block font-bold">{time}</b>
                    <span className="text-xs">
                      {window.mine
                        ? t('labBooking.yourWindow')
                        : full
                          ? t('labBooking.full')
                          : t('labBooking.placesLeft', { count: window.placesLeft })}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-500">{t('labBooking.dubaiTimeNote')}</p>
            {errorNote}
            <div className="flex flex-wrap justify-end gap-2">
              {options.booking ? (
                <button type="button" onClick={() => setMode('booked')} className={ui.btnSecondary} disabled={saving}>
                  {t('labBooking.keepCurrent')}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleBook()}
                disabled={!selectedStart || saving}
                className={`${lui.btnPrimary} max-sm:w-full disabled:cursor-not-allowed disabled:opacity-60`}
              >
                {saving ? t('labBooking.saving') : options.booking ? t('labBooking.confirmChange') : t('labBooking.confirm')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
