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
}: {
  date: Date;
  language: string;
  size?: 'md' | 'lg';
  muted?: boolean;
}) => {
  const locale = resolveLocale(language);
  const fmt = (options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(locale, dateTimeFormatWithNumerals(language, options));
  const width = size === 'lg' ? 'w-[68px]' : 'w-[60px]';
  const dayText = size === 'lg' ? 'text-[28px]' : 'text-2xl';

  return (
    <div
      className={`${width} shrink-0 overflow-hidden rounded-2xl bg-white pb-2 text-center shadow-[0_0_0_1px_#CCFBF1,0_8px_16px_-10px_rgba(13,148,136,0.45)]`}
    >
      <small
        className={`block py-1 text-xs font-bold uppercase tracking-[0.06em] text-white ${
          muted ? 'bg-slate-400' : 'bg-teal-600'
        }`}
      >
        {fmt({ weekday: 'short' })}
      </small>
      <b className={`block pt-1.5 font-bold leading-none text-slate-800 ${dayText}`}>{fmt({ day: 'numeric' })}</b>
      <span className="mt-1 block text-[13px] font-semibold text-slate-500">{fmt({ month: 'short' })}</span>
    </div>
  );
};
