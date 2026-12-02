import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { ToneIcon, type ToneHue, type ToneIconName } from './ToneIcon';

/**
 * Shared pieces for the Medications and Lab results pages (approved demo v14, 2026-12-02):
 * one calm stat strip, the grey Appointments-style tab bar with an iPhone swipe hint,
 * white boxes, calm notes, dashed empty states and the small medicine-form icon.
 */

/** White box around each part of a page: radius 20, hairline edge, light shadow. */
export const BOX =
  'rounded-[20px] border border-slate-900/[0.04] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]';

/** Small uppercase label used inside boxes ("Dosing schedule", "Ordered tests"). */
export const MINI_LABEL = 'text-xs font-bold uppercase tracking-[0.06em] text-slate-500';

// ---------- Stat strip ----------

export type StatSubTone = 'link' | 'green' | 'amber' | 'red' | 'muted';

const SUB_TONE: Record<StatSubTone, string> = {
  link: 'text-[#0A6A96]',
  green: 'text-[#047857]',
  amber: 'text-[#B45309]',
  red: 'text-[#B42318]',
  muted: 'text-slate-600',
};

export interface StatCellProps {
  icon: ToneIconName;
  hue: ToneHue;
  value: ReactNode;
  label: string;
  sub?: ReactNode;
  subTone?: StatSubTone;
  extra?: ReactNode;
  /** 0 to 100: a thin green bar at the bottom (Taken Today). */
  bar?: number;
  onClick: () => void;
  testId?: string;
}

/** Five stat boxes as one white strip; on a phone two per row and the last one full width. Each opens its tab. */
export const StatStrip = ({ children }: { children: ReactNode }) => (
  <div
    className={`${BOX} mb-3 grid grid-cols-2 gap-px overflow-hidden !bg-[#EEF2F6] md:mb-4 md:grid-cols-5`}
  >
    {children}
  </div>
);

export const StatCell = ({ icon, hue, value, label, sub, subTone = 'muted', extra, bar, onClick, testId }: StatCellProps) => (
  <button
    type="button"
    onClick={onClick}
    data-testid={testId}
    className="relative flex min-w-0 flex-col gap-[3px] bg-white px-3 py-2.5 text-start transition last:col-span-2 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7] md:gap-1.5 md:p-4 md:last:col-span-1"
  >
    <span className="mb-0.5 flex min-w-0 items-center gap-2 pe-4 md:mb-1 md:gap-2.5">
      <ToneIcon
        name={icon}
        hue={hue}
        size={36}
        className="max-md:!h-[30px] max-md:!w-[30px] max-md:!rounded-[9px] [&_svg]:max-md:h-[18px] [&_svg]:max-md:w-[18px]"
      />
      <span className="truncate whitespace-nowrap text-lg font-extrabold leading-tight tracking-[-0.01em] text-slate-900 md:text-[22px]">
        {value}
      </span>
    </span>
    <span className="text-[13px] font-semibold leading-snug text-slate-700 md:text-sm">{label}</span>
    {sub ? <span className={`text-xs leading-snug md:text-[13px] ${SUB_TONE[subTone]}`}>{sub}</span> : null}
    {extra}
    {bar != null ? (
      <span className="mt-1 block h-[5px] overflow-hidden rounded-full bg-slate-100 md:mt-auto md:h-1.5">
        <i
          className="block h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#059669] transition-all duration-500"
          style={{ width: `${Math.max(0, Math.min(100, bar))}%` }}
        />
      </span>
    ) : null}
    <ChevronRight className="absolute end-2 top-2 h-3.5 w-3.5 text-slate-300 md:end-2.5 md:top-3 rtl:rotate-180" aria-hidden="true" />
  </button>
);

// ---------- Tabs ----------

export interface SectionTab<T extends string> {
  id: T;
  label: string;
  count?: number | null;
}

/**
 * The grey tab bar from Appointments: the tab you are on is dark and counts sit in small badges.
 * When the tabs are wider than the screen (iPhone) the row slides sideways, with a soft fade and a round
 * arrow on the side that has more tabs, and a short position bar under the row. The tab you are on always
 * slides into view.
 */
export function SectionTabs<T extends string>({
  tabs,
  active,
  onChange,
  label,
  formatCount,
  moreLabel,
  earlierLabel,
}: {
  tabs: Array<SectionTab<T>>;
  active: T;
  onChange: (id: T) => void;
  label: string;
  formatCount: (count: number) => string;
  moreLabel: string;
  earlierLabel: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState({ scrollable: false, atStart: true, atEnd: true, thumb: 0, offset: 0 });

  const isRtl = () => (rowRef.current ? getComputedStyle(rowRef.current).direction === 'rtl' : false);

  const update = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const max = row.scrollWidth - row.clientWidth;
    const scrollable = max > 2;
    const pos = Math.abs(row.scrollLeft);
    const trackWidth = trackRef.current?.clientWidth ?? 56;
    const thumb = scrollable ? Math.max(14, (trackWidth * row.clientWidth) / row.scrollWidth) : trackWidth;
    const offset = scrollable ? ((trackWidth - thumb) * pos) / Math.max(1, max) : 0;
    setState((prev) => {
      const next = { scrollable, atStart: pos <= 4, atEnd: pos >= max - 4, thumb, offset };
      return prev.scrollable === next.scrollable &&
        prev.atStart === next.atStart &&
        prev.atEnd === next.atEnd &&
        Math.abs(prev.thumb - next.thumb) < 0.5 &&
        Math.abs(prev.offset - next.offset) < 0.5
        ? prev
        : next;
    });
  }, []);

  useEffect(() => {
    update();
    const row = rowRef.current;
    if (!row) return undefined;
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(row);
    return () => {
      row.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [update, tabs.length]);

  // Keep the selected tab in view (it can be chosen from a stat box above).
  useEffect(() => {
    const row = rowRef.current;
    if (!row || row.scrollWidth <= row.clientWidth + 2) return;
    const tab = row.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tab) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    if (tabBox.left >= rowBox.left + 6 && tabBox.right <= rowBox.right - 44) return;
    const delta = tabBox.left + tabBox.width / 2 - (rowBox.left + rowBox.width / 2);
    row.scrollBy?.({ left: delta, behavior: 'smooth' });
  }, [active]);

  const nudge = (towardsEnd: boolean) => {
    const row = rowRef.current;
    if (!row) return;
    const sign = (towardsEnd ? 1 : -1) * (isRtl() ? -1 : 1);
    row.scrollBy?.({ left: sign * row.clientWidth * 0.7, behavior: 'smooth' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === active);
    const forward = (event.key === 'ArrowRight') !== isRtl();
    const nextIndex =
      event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[nextIndex].id);
    rowRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  };

  const showStart = state.scrollable && !state.atStart;
  const showEnd = state.scrollable && !state.atEnd;

  return (
    <div className={`relative ${state.scrollable ? 'mb-6' : 'mb-3.5'}`}>
      <div
        ref={rowRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="flex gap-1 overflow-x-auto rounded-[14px] bg-slate-100 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              className={`flex min-h-[42px] min-w-max flex-1 basis-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[11px] px-3.5 text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] md:min-h-[48px] md:px-2 md:text-sm ${
                selected ? 'bg-slate-800 text-white shadow-[0_1px_2px_rgba(15,23,42,0.2)]' : 'text-slate-600 hover:bg-white/70'
              }`}
            >
              {tab.label}
              {tab.count != null ? (
                <em
                  className={`rounded-full px-[7px] py-px text-xs font-bold not-italic ${
                    selected ? 'bg-white/20 text-white' : 'bg-white text-slate-500'
                  }`}
                >
                  {formatCount(tab.count)}
                </em>
              ) : null}
            </button>
          );
        })}
      </div>
      {/* Soft fades and round arrows on the side that has more tabs (only when the row scrolls). */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 start-0 w-16 rounded-s-[14px] bg-gradient-to-r from-slate-100 from-[38%] to-transparent transition-opacity rtl:bg-gradient-to-l ${
          showStart ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 end-0 w-16 rounded-e-[14px] bg-gradient-to-l from-slate-100 from-[38%] to-transparent transition-opacity rtl:bg-gradient-to-r ${
          showEnd ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {showStart ? (
        <button
          type="button"
          onClick={() => nudge(false)}
          aria-label={earlierLabel}
          className="absolute start-[7px] top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white text-slate-800 shadow-[0_0_0_1px_rgba(15,23,42,0.07),0_4px_12px_-4px_rgba(15,23,42,0.32)]"
        >
          <ChevronRight className="h-4 w-4 rotate-180 rtl:rotate-0" />
        </button>
      ) : null}
      {showEnd ? (
        <button
          type="button"
          onClick={() => nudge(true)}
          aria-label={moreLabel}
          className="absolute end-[7px] top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full bg-white text-slate-800 shadow-[0_0_0_1px_rgba(15,23,42,0.07),0_4px_12px_-4px_rgba(15,23,42,0.32)]"
        >
          <ChevronRight className="h-4 w-4 rtl:rotate-180" />
        </button>
      ) : null}
      {/* Short position bar under the row; it moves while the row scrolls. */}
      <span
        ref={trackRef}
        aria-hidden="true"
        className={`absolute -bottom-3 start-1/2 h-1 w-14 -translate-x-1/2 overflow-hidden rounded bg-slate-200 rtl:translate-x-1/2 ${
          state.scrollable ? 'block' : 'invisible'
        }`}
      >
        <i
          className="absolute inset-y-0 start-0 block rounded bg-slate-500"
          style={{ width: `${state.thumb}px`, transform: `translateX(${isRtlDocument() ? -state.offset : state.offset}px)` }}
        />
      </span>
    </div>
  );
}

const isRtlDocument = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

// ---------- Grey segmented filter (same style as the tabs) ----------

export function GreyFilter<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-[14px] bg-slate-100 p-1 max-sm:w-full">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.value)}
            className={`min-h-[40px] flex-1 whitespace-nowrap rounded-[11px] px-3 text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] max-sm:px-1.5 ${
              on ? 'bg-slate-800 text-white shadow-[0_1px_2px_rgba(15,23,42,0.2)]' : 'text-slate-600 hover:bg-white/70'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

// ---------- Notes and empty states ----------

const NOTE_TONE = {
  grey: 'border-[#EEF2F6] bg-slate-50 text-slate-600 [&>svg]:text-slate-500',
  amber: 'border-amber-200 bg-amber-50 text-amber-900 [&>svg]:text-[#B45309]',
  violet: 'border-[#E4DBFB] bg-[#F7F4FE] text-[#4C2A9E] [&>svg]:text-[#6E3FD8]',
} as const;

export const Note = ({
  tone = 'grey',
  icon,
  children,
  className = '',
}: {
  tone?: keyof typeof NOTE_TONE;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <div className={`flex items-start gap-2.5 rounded-[14px] border px-3 py-2.5 text-[13px] leading-snug ${NOTE_TONE[tone]} ${className}`}>
    {icon ?? <Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

/** Dashed, calm empty state with the page's own icon colour. */
export const EmptyBox = ({
  icon,
  hue,
  title,
  body,
  action,
}: {
  icon: ToneIconName;
  hue: ToneHue;
  title: string;
  body: string;
  action?: ReactNode;
}) => (
  <div className="grid justify-items-center gap-1.5 rounded-[20px] border-[1.5px] border-dashed border-slate-300 bg-[#FAFBFC] px-4 py-8 text-center">
    <ToneIcon name={icon} hue={hue} size={48} />
    <b className="mt-1.5 text-[17px] font-bold text-slate-900">{title}</b>
    <p className="max-w-[440px] text-sm text-slate-500">{body}</p>
    {action ? <div className="mt-2">{action}</div> : null}
  </div>
);

// ---------- Medicine form icon ----------

export type MedicineForm = 'tablet' | 'capsule' | 'injection';

/**
 * medication_catalog.dosage_form is free text ("Tablets", "Capsule", "Injection", "Solution for injection").
 * Anything we can't read, and medicines the patient reported, show the capsule.
 */
export const medicineFormOf = (dosageForm: string | null | undefined): MedicineForm => {
  const value = (dosageForm ?? '').toLowerCase();
  if (/inject|syringe|pen\b|vial|ampoule|ampule/.test(value)) return 'injection';
  if (/tab|caplet|lozenge/.test(value)) return 'tablet';
  return 'capsule';
};

const FORM_PATHS: Record<MedicineForm, ReactNode> = {
  tablet: (
    <>
      <circle cx="7" cy="7" r="5" />
      <circle cx="17" cy="17" r="5" />
      <path d="M12 17h10" />
      <path d="m3.46 10.54 7.08-7.08" />
    </>
  ),
  capsule: (
    <>
      <rect x="2.5" y="8" width="19" height="8" rx="4" />
      <path d="M12 8v8" />
    </>
  ),
  injection: (
    <>
      <path d="m18 2 4 4" />
      <path d="m17 7 3-3" />
      <path d="M19 9 8.7 19.3c-1 1-2.5 1-3.4 0l-.6-.6c-1-1-1-2.5 0-3.4L15 5" />
      <path d="m9 11 4 4" />
      <path d="m5 19-3 3" />
      <path d="m14 4 6 6" />
    </>
  ),
};

/** Small amber icon before a medicine name that shows its form (tablet, capsule or injection). */
export const MedicineFormIcon = ({ form, label }: { form: MedicineForm; label: string }) => (
  <svg
    role="img"
    aria-label={label}
    width="17"
    height="17"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="me-[7px] inline-block shrink-0 align-[-3px] text-[#B45309]"
  >
    <title>{label}</title>
    {FORM_PATHS[form]}
  </svg>
);

/** Removes emojis and decorative symbols that older copy carried (the redesign uses line icons only). */
export const plain = (text: string) =>
  text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{23E9}-\u{23FA}\u{231A}\u{231B}\u{2705}]/gu, '')
    .replace(/\u{FE0F}/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
