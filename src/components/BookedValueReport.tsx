import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBookedValue } from '../hooks/use-booked-value';
import { BOOKED_VALUE_DAYS, type BookedValue, type BookedValueDays } from '../lib/booked-value';
import { formatClinicDate } from '../lib/clinic-booking-time';
import { formatLocaleCurrency, formatLocaleDigits, usesArabicEasternNumerals } from '../lib/i18n-ui';

const B = 'shared.bookedValue';

/**
 * QA-637 (B-D05, B-A04): booked value of the last 30, 90 or 365 days, in total and per clinic, for the
 * doctor's own visits or for the whole platform. It is not a payment, and the page says so.
 */
export const BookedValueReport = ({ scope }: { scope: 'admin' | 'doctor' }) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [days, setDays] = useState<BookedValueDays>(30);
  const { data, loading, error, refetch } = useBookedValue(scope, days);

  const num = (value: number) => (usesArabicEasternNumerals(lang) ? formatLocaleDigits(value, lang) : value.toLocaleString('en-US'));
  const money = (value: number | null) => (value === null ? '—' : formatLocaleCurrency(value, lang));
  const visitsLine = ({ visits, withoutPrice }: BookedValue) =>
    [
      t(`${B}.visits`, { count: visits, value: num(visits) }),
      withoutPrice > 0 ? t(`${B}.withoutPrice`, { value: num(withoutPrice) }) : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <section aria-labelledby="booked-value-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="booked-value-title" className="text-lg font-bold text-slate-900">
            {t(`${B}.title`)}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{t(`${B}.rule`)}</p>
        </div>
        <div role="group" aria-label={t(`${B}.periodLabel`)} className="flex flex-wrap gap-2">
          {BOOKED_VALUE_DAYS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={days === option}
              onClick={() => setDays(option)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                days === option ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t(`${B}.last${option}`)}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div role="alert" className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          {t(`${B}.failed`)}
          <button type="button" onClick={refetch} className="ms-2 font-semibold underline">
            {t('shared.retry')}
          </button>
        </div>
      ) : loading || !data ? (
        <p role="status" className="py-10 text-center text-sm text-slate-500">
          {t(`${B}.loading`)}
        </p>
      ) : (
        <>
          <div className="mt-5" data-testid="booked-value-total">
            <p className="font-mono text-3xl font-bold text-slate-900">{money(data.current.value)}</p>
            <p className="mt-1 text-sm text-slate-600">{visitsLine(data.current)}</p>
            <p className="mt-1 text-xs text-slate-500">
              {t(`${B}.range`, { from: formatClinicDate(data.from, lang), to: formatClinicDate(data.to, lang) })}
            </p>
          </div>
          {data.previous.visits > 0 ? (
            <p className="mt-3 text-sm text-slate-600" data-testid="booked-value-before">
              {t(`${B}.before`, { period: t(`${B}.last${days}`), value: money(data.previous.value) })} · {visitsLine(data.previous)}
            </p>
          ) : null}

          {data.places.length > 0 ? (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h3 className="mb-2 text-sm font-bold text-slate-900">{t(`${B}.byClinic`)}</h3>
              <ul className="divide-y divide-slate-100">
                {data.places.map((place) => (
                  <li
                    key={place.facilityId ?? 'none'}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3"
                    data-testid="booked-value-place"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">
                        {place.name ? <bdi>{place.name}</bdi> : t(place.facilityId ? `${B}.unknownClinic` : `${B}.noClinic`)}
                      </p>
                      <p className="text-xs text-slate-500">{visitsLine(place)}</p>
                    </div>
                    <p className="font-mono font-bold text-slate-900">{money(place.value)}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">{t(`${B}.empty`)}</p>
          )}
        </>
      )}
      <p className="mt-4 border-t border-slate-100 pt-4 text-xs text-slate-500">{t(`${B}.notPayments`)}</p>
    </section>
  );
};
