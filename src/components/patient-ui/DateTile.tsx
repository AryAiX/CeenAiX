import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';

/**
 * "Calendar page" date tile (approved style A): white page, teal top band with the weekday,
 * the day number large, the month underneath.
 * Edge: dark green #35746E, 1.5px, no glow, on every page (rezhina 2026-12-04; 1.5px 2026-12-09).
 */
export const DateTile = ({
  date,
  language,
  size = 'md',
  muted = false,
}: {
  date: Date;
  language: string;
  /** sm = 52px (slim Appointments cards), md = 60px, lg = 68px. */
  size?: 'sm' | 'md' | 'lg';
  muted?: boolean;
}) => {
  const locale = resolveLocale(language);
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(locale, dateTimeFormatWithNumerals(language, options));
  const small = size === 'sm';
  const width = size === 'lg' ? 'w-[68px]' : small ? 'w-[52px]' : 'w-[60px]';
  const dayText = size === 'lg' ? 'text-[28px]' : small ? 'text-xl' : 'text-2xl';

  return (
    <div
      className={`cx-date-tile ${width} shrink-0 overflow-hidden bg-white text-center ${small ? 'rounded-[14px] pb-1.5' : 'rounded-2xl pb-2'} ${muted && small ? 'opacity-80 grayscale' : ''} shadow-[0_0_0_1.5px_#35746E,0_1px_2px_rgba(15,23,42,0.06)]`}
    >
      <small
        className={`block font-bold ${small ? 'py-[3px]' : 'py-1'} text-[13px] uppercase tracking-[0.06em] text-white ${
          muted ? 'bg-slate-400' : 'bg-teal-600'
        }`}
      >
        {fmt({ weekday: 'short' })}
      </small>
      <b className={`block font-bold leading-none text-slate-800 ${small ? 'pt-1' : 'pt-1.5'} ${dayText}`}>{fmt({ day: 'numeric' })}</b>
      <span className={`mt-1 block font-semibold text-slate-500 text-[13px]`}>{fmt({ month: 'short' })}</span>
    </div>
  );
};
