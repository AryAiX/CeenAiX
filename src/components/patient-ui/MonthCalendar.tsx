import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { calendarWeekdayShort, dateTimeFormatWithNumerals, formatLocaleDigits, resolveLocale } from '../../lib/i18n-ui';

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const sameDay = (a: Date | null | undefined, b: Date | null | undefined) =>
  Boolean(a && b && startOfDay(a).getTime() === startOfDay(b).getTime());

/**
 * One calendar look for the whole patient side (approved v38): white card with a soft shadow,
 * light teal header strip with raised arrow buttons, ink selected day, teal-ringed today,
 * a small teal dot under days that have something, and a joined teal band for a date range.
 */
export const MonthCalendar = ({
  month,
  onMonthChange,
  canGoPrev = true,
  canGoNext = true,
  rangeStart = null,
  rangeEnd = null,
  onSelect,
  isDisabled,
  hasDot,
  dayLabel,
  legend,
  hint,
}: {
  month: Date;
  onMonthChange: (month: Date) => void;
  canGoPrev?: boolean;
  canGoNext?: boolean;
  rangeStart?: Date | null;
  rangeEnd?: Date | null;
  onSelect: (date: Date) => void;
  isDisabled?: (date: Date) => boolean;
  hasDot?: (date: Date) => boolean;
  /** Extra words for screen readers, such as "3 times free". */
  dayLabel?: (date: Date) => string;
  legend?: ReactNode;
  hint?: string | null;
}) => {
  const { t, i18n } = useTranslation('common');
  const locale = resolveLocale(i18n.language);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const leadingBlanks = new Date(year, monthIndex, 1).getDay();
  const today = new Date();
  const weekdays = calendarWeekdayShort(t);

  const start = rangeStart ? startOfDay(rangeStart).getTime() : null;
  const end = rangeEnd ? startOfDay(rangeEnd).getTime() : start;
  const isRange = start !== null && end !== null && end > start;

  return (
    <div className="overflow-hidden rounded-[20px] border border-[#E4ECEA] bg-white px-2.5 pb-3 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_24px_-16px_rgba(30,41,59,0.28)]">
      <div className="-mx-2.5 mb-2 flex items-center justify-between border-b border-teal-100 bg-gradient-to-b from-[#E6FBF7] to-[#F0FDFA] px-1.5 py-2">
        <button
          type="button"
          onClick={() => onMonthChange(new Date(year, monthIndex - 1, 1))}
          disabled={!canGoPrev}
          aria-label={t('shared.previousMonth', { defaultValue: 'Previous month' })}
          className="grid h-10 w-10 place-items-center rounded-xl bg-white text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.08),inset_0_0_0_1px_#E4ECEA] transition disabled:bg-transparent disabled:opacity-30 disabled:shadow-none"
        >
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
        </button>
        <b className="text-base font-bold text-slate-800">
          {month.toLocaleDateString(locale, dateTimeFormatWithNumerals(i18n.language, { month: 'long', year: 'numeric' }))}
        </b>
        <button
          type="button"
          onClick={() => onMonthChange(new Date(year, monthIndex + 1, 1))}
          disabled={!canGoNext}
          aria-label={t('shared.nextMonth', { defaultValue: 'Next month' })}
          className="grid h-10 w-10 place-items-center rounded-xl bg-white text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.08),inset_0_0_0_1px_#E4ECEA] transition disabled:bg-transparent disabled:opacity-30 disabled:shadow-none"
        >
          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 border-b border-dashed border-[#E6FBF7] pb-1 text-center">
        {weekdays.map((label, index) => (
          <span key={index} className="py-1 text-[13px] font-semibold text-slate-500">
            {label.charAt(0)}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1">
        {Array.from({ length: leadingBlanks }).map((_, index) => (
          <span key={`blank-${index}`} />
        ))}
        {Array.from({ length: daysInMonth }).map((_, index) => {
          const date = new Date(year, monthIndex, index + 1);
          const time = date.getTime();
          const disabled = isDisabled?.(date) ?? false;
          const dot = !disabled && (hasDot?.(date) ?? false);
          const isStart = start !== null && time === start;
          const isEnd = end !== null && time === end;
          const selected = isStart || isEnd;
          const inBand = isRange && start !== null && end !== null && time > start && time < end;
          const isToday = sameDay(date, today);

          let shape = 'rounded-xl';
          if (isRange && isStart) shape = 'rounded-s-xl rounded-e-none';
          if (isRange && isEnd) shape = 'rounded-e-xl rounded-s-none';
          if (inBand) shape = 'rounded-none';

          const look = selected
            ? 'bg-[linear-gradient(160deg,#134E4A_0%,#1E293B_100%)] font-bold text-white shadow-[0_6px_12px_-8px_rgba(30,41,59,0.6)]'
            : inBand
              ? `bg-gradient-to-b from-[#E6FBF7] to-[#CCFBF1] font-semibold text-slate-800${isToday ? ' shadow-[inset_0_0_0_1px_#0D9488]' : ''}`
              : isToday
                ? 'bg-[#F0FDFA] font-bold text-teal-600 shadow-[inset_0_0_0_1.5px_#0D9488,0_4px_10px_-6px_rgba(13,148,136,0.5)]'
                : disabled
                  ? 'font-medium text-[#C0C6CF]'
                  : 'font-medium text-slate-900 hover:bg-[#F0FDFA]';

          return (
            <button
              key={time}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(date)}
              aria-pressed={selected || inBand}
              aria-label={`${date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}${
                dayLabel ? `, ${dayLabel(date)}` : ''
              }`}
              className={`relative grid h-11 place-content-center text-sm leading-none transition disabled:cursor-default ${shape} ${look}`}
            >
              {formatLocaleDigits(index + 1, i18n.language)}
              {dot ? (
                <i
                  className={`absolute bottom-[5px] left-1/2 h-[5px] w-[5px] -translate-x-1/2 rounded-full ${
                    selected ? 'bg-[#99F6E4]' : 'bg-teal-600'
                  }`}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {legend ? <div className="mt-3 flex flex-wrap gap-x-3.5 gap-y-1.5 px-1 text-[13px] text-slate-500">{legend}</div> : null}
      {hint ? (
        <div className="mt-2 flex items-center gap-2 rounded-[10px] border border-teal-100 bg-[#F0FDFA] px-2.5 py-2 text-sm font-medium text-teal-800">
          <Info className="h-4 w-4 shrink-0 text-teal-700" />
          <span>{hint}</span>
        </div>
      ) : null}
    </div>
  );
};

export const CalendarLegendDot = ({ label }: { label: string }) => (
  <span className="inline-flex items-center gap-1.5">
    <i className="mx-1 inline-block h-1.5 w-1.5 rounded-full bg-teal-600" />
    {label}
  </span>
);

export const CalendarLegendToday = ({ label }: { label: string }) => (
  <span className="inline-flex items-center gap-1.5">
    <i className="inline-block h-3.5 w-3.5 rounded-[5px] shadow-[inset_0_0_0_1.5px_#0D9488]" />
    {label}
  </span>
);
