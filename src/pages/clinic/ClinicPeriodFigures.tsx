import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import {
  changeOfNumber,
  changeOfShare,
  clinicPeriodFigures,
  MIN_VISITS_FOR_PERCENT,
  PERIOD_DAYS,
  sharePercent,
  type Change,
  type PeriodDays,
  type PeriodVisit,
  type Share,
} from '../../lib/clinic-period-figures';
import {
  dateTimeFormatWithNumerals,
  formatLocaleCurrency,
  formatLocaleDigits,
  resolveLocale,
  usesArabicEasternNumerals,
} from '../../lib/i18n-ui';

const P = 'clinic.analyticsPage.period';
const CARD = 'rounded-2xl border border-slate-100 bg-white p-5 shadow-sm';

interface ClinicPeriodFiguresProps {
  visits: PeriodVisit[];
  /** false when only the newest visits could be read: a first visit may then be missing. */
  historyComplete: boolean;
}

/** QA-636 (B-C01): the clinic's figures for a period, with arrows against the period before. */
export const ClinicPeriodFigures = ({ visits, historyComplete }: ClinicPeriodFiguresProps) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [days, setDays] = useState<PeriodDays>(30);
  const { current, previous, hours } = useMemo(() => clinicPeriodFigures(visits, days), [visits, days]);

  const num = (value: number) => (usesArabicEasternNumerals(lang) ? formatLocaleDigits(value, lang) : value.toLocaleString('en-US'));
  const percent = (value: number) =>
    new Intl.NumberFormat(resolveLocale(lang), {
      style: 'percent',
      ...(usesArabicEasternNumerals(lang) ? { numberingSystem: 'arab' } : {}),
    }).format(value / 100);
  const share = (value: Share) => {
    const pct = sharePercent(value);
    return pct === null ? t(`${P}.share`, { part: num(value.part), whole: num(value.whole) }) : percent(pct);
  };
  const dayName = (daysAgo: number) => {
    const date = new Date(`${clinicTodayKey()}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - daysAgo);
    return new Intl.DateTimeFormat(
      resolveLocale(lang),
      dateTimeFormatWithNumerals(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    ).format(date);
  };
  const hourName = (hour: number) =>
    new Intl.DateTimeFormat(resolveLocale(lang), dateTimeFormatWithNumerals(lang, { hour: 'numeric', timeZone: 'UTC' })).format(
      new Date(Date.UTC(2026, 0, 1, hour))
    );

  const period = t(`${P}.last${days}`);
  const enoughVisits = current.booked >= MIN_VISITS_FOR_PERCENT && (previous?.booked ?? 0) >= MIN_VISITS_FOR_PERCENT;

  const notes = [
    previous ? null : t(`${P}.noPrevious`, { period }),
    current.booked < MIN_VISITS_FOR_PERCENT || (previous && previous.booked < MIN_VISITS_FOR_PERCENT) ? t(`${P}.fewVisits`) : null,
  ].filter((note): note is string => note !== null);

  /** `upIs`: more no-shows is bad news, more visits is good news. */
  const renderChange = (change: Change | null, upIs: 'good' | 'bad', money = false) => {
    if (!change) return null;
    if (change.value === 0) {
      return (
        <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-slate-500">
          <Minus size={14} aria-hidden="true" />
          {t(`${P}.same`, { period })}
        </p>
      );
    }
    const up = change.value > 0;
    const size = Math.abs(change.value);
    const value =
      change.unit === 'percent'
        ? percent(size)
        : change.unit === 'points'
          ? t(`${P}.points`, { count: size, value: num(size) })
          : money
            ? formatLocaleCurrency(size, lang)
            : num(size);
    const Icon = up ? ArrowUpRight : ArrowDownRight;
    return (
      <p className={`mt-2 flex items-start gap-1 text-xs font-semibold ${up === (upIs === 'good') ? 'text-emerald-700' : 'text-red-700'}`}>
        <Icon size={14} aria-hidden="true" className="mt-px shrink-0" />
        <span>{t(up ? `${P}.up` : `${P}.down`, { value, period })}</span>
      </p>
    );
  };
  const numberChange = (now: number | null, before: number | null | undefined) =>
    now === null || before === null || before === undefined ? null : changeOfNumber(now, before, enoughVisits);

  const cards = [
    { key: 'booked', label: t(`${P}.booked`), value: num(current.booked), sub: null, change: renderChange(numberChange(current.booked, previous?.booked), 'good') },
    {
      key: 'no-show',
      label: t(`${P}.noShowRate`),
      value: current.noShowShare.whole === 0 ? '—' : share(current.noShowShare),
      sub: t(`${P}.noShowRateSub`),
      change: renderChange(previous && changeOfShare(current.noShowShare, previous.noShowShare), 'bad'),
    },
    {
      key: 'cancelled',
      label: t(`${P}.cancelRate`),
      value: share(current.cancelledShare),
      sub: t(`${P}.cancelRateSub`),
      change: renderChange(previous && changeOfShare(current.cancelledShare, previous.cancelledShare), 'bad'),
    },
    ...(historyComplete
      ? [
          {
            key: 'new-patients',
            label: t(`${P}.newPatients`),
            value: num(current.newPatients),
            sub: `${t(`${P}.newPatientsSub`)}. ${t(`${P}.returningPatients`, { value: num(current.returningPatients) })}`,
            change: renderChange(numberChange(current.newPatients, previous?.newPatients), 'good'),
          },
        ]
      : []),
    // A figure with no data is hidden: older visits have no saved price.
    ...(current.bookedValue !== null
      ? [
          {
            key: 'booked-value',
            label: t(`${P}.bookedValue`),
            value: formatLocaleCurrency(current.bookedValue, lang),
            sub:
              t(`${P}.bookedValueSub`) +
              (current.withoutPrice > 0 ? `. ${t(`${P}.withoutPrice`, { value: num(current.withoutPrice) })}` : ''),
            change: renderChange(numberChange(current.bookedValue, previous?.bookedValue), 'good', true),
          },
        ]
      : []),
  ];

  const statuses = [
    { key: 'completed', label: t('shared.appointmentStatus.completed'), count: current.completed, color: 'bg-emerald-500' },
    { key: 'open', label: t(`${P}.statusOpen`), count: current.open, color: 'bg-blue-500' },
    { key: 'no_show', label: t('shared.appointmentStatus.no_show'), count: current.noShow, color: 'bg-amber-500' },
    { key: 'cancelled', label: t('shared.appointmentStatus.cancelled'), count: current.cancelled, color: 'bg-slate-400' },
  ];
  const busiest = Math.max(...hours.map((row) => row.count), 1);

  return (
    <section aria-labelledby="clinic-period-title" data-testid="clinic-period" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="clinic-period-title" className="font-bold text-slate-800">
            {t(`${P}.sectionTitle`)}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">{t(`${P}.periodSub`, { from: dayName(days - 1), to: dayName(0) })}</p>
        </div>
        <div role="group" aria-label={t(`${P}.periodLabel`)} className="flex gap-2">
          {PERIOD_DAYS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={days === option}
              onClick={() => setDays(option)}
              className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                days === option ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t(`${P}.last${option}`)}
            </button>
          ))}
        </div>
      </div>

      {current.booked === 0 ? (
        <div className={`${CARD} py-10 text-center text-sm text-slate-500`}>{t(`${P}.empty`)}</div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <div key={card.key} data-testid={`clinic-period-${card.key}`} className={CARD}>
                <div className="text-sm text-slate-500">{card.label}</div>
                <div className="mt-1 text-2xl font-bold text-slate-900">{card.value}</div>
                {card.sub ? <p className="mt-1 text-xs text-slate-500">{card.sub}</p> : null}
                {card.change}
              </div>
            ))}
          </div>
          {notes.length > 0 ? <p className="text-xs text-slate-500">{notes.join(' ')}</p> : null}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className={CARD}>
              <h4 className="mb-4 font-bold text-slate-800">{t(`${P}.byStatus`)}</h4>
              <ul className="space-y-3">
                {statuses.map((status) => (
                  <li key={status.key} data-testid={`clinic-period-status-${status.key}`}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                      <span className="text-slate-600">{status.label}</span>
                      <span className="font-bold text-slate-800">{num(status.count)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                      <div className={`h-full rounded-full ${status.color}`} style={{ width: `${(status.count / current.booked) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            {hours.length > 0 ? (
              <div className={CARD}>
                <h4 className="mb-4 font-bold text-slate-800">{t(`${P}.busiestHours`)}</h4>
                <div
                  role="img"
                  aria-label={t(`${P}.hoursSummary`, { list: hours.map((row) => `${hourName(row.hour)} ${num(row.count)}`).join(', ') })}
                  className="flex h-40 items-end gap-1 overflow-x-auto"
                >
                  {hours.map((row) => (
                    <div key={row.hour} aria-hidden="true" className="flex min-w-8 flex-1 flex-col items-center gap-1">
                      <span className="text-xs font-bold text-slate-700">{num(row.count)}</span>
                      <div
                        className={`w-full rounded-t-md ${row.count === busiest ? 'bg-teal-600' : 'bg-teal-300'}`}
                        style={{ height: `${Math.max((row.count / busiest) * 100, 2)}px` }}
                      />
                      <span className="whitespace-nowrap text-[11px] text-slate-500">{hourName(row.hour)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
};
