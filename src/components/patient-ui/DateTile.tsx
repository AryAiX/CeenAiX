import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';

/**
 * "Calendar page" date tile (approved style A): white page, teal top band with the weekday,
 * the day number large, the month underneath.
 */
export const DateTile = ({
  date,
  language,
  size = 'md',
  muted = false,
  edge = 'mint',
}: {
  date: Date;
  language: string;
  /** sm = 52px (slim Appointments cards), md = 60px, lg = 68px. */
  size?: 'sm' | 'md' | 'lg';
  muted?: boolean;
  /** dark = thin dark-green edge with a soft mint glow (Dashboard Next Appointment, rezhina 2026-12-04). */
  edge?: 'mint' | 'dark';
}) => {
  const locale = resolveLocale(language);
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(locale, dateTimeFormatWithNumerals(language, options));
  const small = size === 'sm';
  const width = size === 'lg' ? 'w-[68px]' : small ? 'w-[52px]' : 'w-[60px]';
  const dayText = size === 'lg' ? 'text-[28px]' : small ? 'text-xl' : 'text-2xl';

  return (
    <div
      className={`${width} shrink-0 overflow-hidden bg-white text-center ${small ? 'rounded-[14px] pb-1.5' : 'rounded-2xl pb-2'} ${muted && small ? 'opacity-80 grayscale' : ''} ${
        edge === 'dark'
          ? 'shadow-[0_0_0_1px_#35746E,0_0_10px_2px_rgba(45,212,191,0.30),0_6px_12px_-8px_rgba(13,148,136,0.40)]'
          : 'shadow-[0_0_0_1px_#CCFBF1,0_8px_16px_-10px_rgba(13,148,136,0.45)]'
      }`}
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
