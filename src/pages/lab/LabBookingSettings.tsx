import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_LAB_BOOKING_SETTINGS,
  formatLabWindowDay,
  formatLabWindowTime,
  labBookingErrorKey,
  labWindowStarts,
  loadLabBookingSettings,
  loadLabUpcomingBookings,
  saveLabBookingSettings,
  type LabBookingSettings,
  type LabUpcomingBooking,
} from '../../lib/lab-booking';

// QA-625 / B-M10: the lab sets when patients can book (2-hour windows), how many patients fit in
// one window, and the preparation notes patients see; below it, the visits patients have booked.

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const CARD = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const INPUT = 'rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900';

interface WindowGroup {
  start: string;
  end: string;
  bookings: LabUpcomingBooking[];
}

const groupByWindow = (bookings: readonly LabUpcomingBooking[]): WindowGroup[] => {
  const map = new Map<string, WindowGroup>();
  bookings.forEach((booking) => {
    const group = map.get(booking.start) ?? { start: booking.start, end: booking.end, bookings: [] };
    group.bookings.push(booking);
    map.set(booking.start, group);
  });
  return Array.from(map.values()).sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
};

export const LabBookingSettingsCard = ({ labId }: { labId: string | null | undefined }) => {
  const { t, i18n } = useTranslation();
  const [form, setForm] = useState<LabBookingSettings>(DEFAULT_LAB_BOOKING_SETTINGS);
  const [saved, setSaved] = useState<LabBookingSettings | null>(null);
  const [bookings, setBookings] = useState<LabUpcomingBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);

  useEffect(() => {
    if (!labId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([loadLabBookingSettings(labId), loadLabUpcomingBookings(labId)])
      .then(([settings, upcoming]) => {
        if (!active) return;
        setForm(settings);
        setSaved(settings);
        setBookings(upcoming);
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
  }, [labId]);

  const starts = useMemo(() => labWindowStarts(form.opensAt, form.closesAt), [form.opensAt, form.closesAt]);
  const groups = useMemo(() => groupByWindow(bookings), [bookings]);
  const language = i18n.language || 'en';

  if (!labId) return null;

  const update = (patch: Partial<LabBookingSettings>) => {
    setForm((current) => ({ ...current, ...patch }));
    setNotice(false);
    setErrorKey(null);
  };

  const toggleDay = (day: number) =>
    update({
      openDays: form.openDays.includes(day) ? form.openDays.filter((d) => d !== day) : [...form.openDays, day].sort(),
    });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (form.openDays.length === 0) {
      setErrorKey('days');
      return;
    }
    if (starts.length === 0) {
      setErrorKey('hours');
      return;
    }
    setSaving(true);
    setErrorKey(null);
    try {
      await saveLabBookingSettings(labId, form);
      const fresh = await loadLabBookingSettings(labId);
      setForm(fresh);
      setSaved(fresh);
      setNotice(true);
    } catch (error) {
      setErrorKey(labBookingErrorKey(error));
    } finally {
      setSaving(false);
    }
  };

  const dayName = (day: number) =>
    new Intl.DateTimeFormat(language.startsWith('ar') ? 'ar-AE' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(
      // 2024-01-01 was a Monday (ISO day 1).
      new Date(Date.UTC(2024, 0, day)),
    );

  return (
    <section className={CARD} aria-labelledby="lab-booking-settings-title">
      <h2 id="lab-booking-settings-title" className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
        {t('labBooking.settings.title')}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t('labBooking.settings.intro')}</p>

      {loading ? <p className="mt-4 text-sm text-slate-500">{t('labBooking.loading')}</p> : null}
      {loadFailed ? (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {t('labBooking.loadFailed')}
        </p>
      ) : null}

      {!loading && !loadFailed ? (
        <form className="mt-4 grid gap-4" onSubmit={(event) => void handleSubmit(event)}>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={form.bookingEnabled}
              onChange={(event) => update({ bookingEnabled: event.target.checked })}
            />
            {t('labBooking.settings.enabled')}
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-sm">
              <span className="font-semibold text-slate-700">{t('labBooking.settings.opensAt')}</span>
              <input type="time" step={1800} value={form.opensAt} onChange={(event) => update({ opensAt: event.target.value })} className={INPUT} />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-semibold text-slate-700">{t('labBooking.settings.closesAt')}</span>
              <input type="time" step={1800} value={form.closesAt} onChange={(event) => update({ closesAt: event.target.value })} className={INPUT} />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-semibold text-slate-700">{t('labBooking.settings.maxPerWindow')}</span>
              <input
                type="number"
                min={1}
                max={200}
                value={form.maxPatientsPerWindow}
                onChange={(event) => update({ maxPatientsPerWindow: Number(event.target.value) })}
                className={INPUT}
              />
            </label>
          </div>

          <p className="text-xs text-slate-500" data-testid="lab-booking-window-preview">
            {starts.length > 0
              ? t('labBooking.settings.windowsPreview', { windows: starts.join(', ') })
              : t('labBooking.errors.hours')}
          </p>

          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold text-slate-700">{t('labBooking.settings.openDays')}</legend>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((day) => (
                <label key={day} className="flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1 text-sm">
                  <input type="checkbox" checked={form.openDays.includes(day)} onChange={() => toggleDay(day)} />
                  {dayName(day)}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-1 text-sm">
            <label htmlFor="lab-booking-note" className="font-semibold text-slate-700">
              {t('labBooking.settings.note')}
            </label>
            <textarea
              id="lab-booking-note"
              rows={3}
              maxLength={1000}
              value={form.preparationNote}
              placeholder={t('labBooking.settings.notePlaceholder')}
              aria-describedby="lab-booking-note-help"
              onChange={(event) => update({ preparationNote: event.target.value })}
              className={INPUT}
            />
            <span id="lab-booking-note-help" className="text-xs text-slate-500">
              {t('labBooking.settings.noteHelp')}
            </span>
          </div>

          {errorKey ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {t(`labBooking.errors.${errorKey}`)}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {t('labBooking.settings.saved')}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {saved?.updatedAt
                ? t('labBooking.settings.lastSaved', { date: formatLabWindowDay(saved.updatedAt, language) })
                : t('labBooking.settings.neverSaved')}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? t('labBooking.saving') : t('labBooking.settings.save')}
            </button>
          </div>
        </form>
      ) : null}

      {!loading && !loadFailed ? (
        <div className="mt-6 border-t border-slate-100 pt-4">
          <h3 className="font-bold text-slate-900">{t('labBooking.settings.upcomingTitle')}</h3>
          {groups.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">{t('labBooking.settings.upcomingNone')}</p>
          ) : (
            <ul className="mt-2 grid gap-2" aria-label={t('labBooking.settings.upcomingTitle')}>
              {groups.map((group) => (
                <li key={group.start} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <b className="text-slate-900">
                      {formatLabWindowDay(group.start, language)} · {formatLabWindowTime(group.start, group.end)}
                    </b>
                    <span className="text-slate-600">
                      {t('labBooking.settings.windowCount', {
                        count: group.bookings.length,
                        max: saved?.maxPatientsPerWindow ?? form.maxPatientsPerWindow,
                      })}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    {group.bookings
                      .map((booking) => [booking.orderCode, booking.patientName].filter(Boolean).join(' · ') || t('labBooking.settings.unnamed'))
                      .join(', ')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
};
