import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { ui } from './ui';
import { AppArt } from '../app-shell/AppArt';
import { useAppLook } from '../../lib/app-look';
import type { AppArtName } from '../app-shell/app-art-data';

/**
 * Shared pieces for the Medications and Lab results pages (approved demo v14, 2026-12-02):
 * one calm stat strip, the grey Appointments-style tab bar with an iPhone swipe hint,
 * white boxes, calm notes, calm empty tabs with one small line icon, and the small medicine-form icon.
 */

/** White box around each part of a page: radius 20, hairline edge, light shadow. */
export const BOX =
  'rounded-[20px] border border-slate-900/[0.04] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]';

/** Small sentence-case label used inside boxes (no all caps, rezhina 2026-12-07) ("Dosing schedule", "Ordered tests"). */
export const MINI_LABEL = 'text-[13px] font-bold text-slate-500';

// ---------- Stat strip ----------

export type StatSubTone = 'link' | 'green' | 'amber' | 'red' | 'muted';

const SUB_TONE: Record<StatSubTone, string> = {
  // The whole box is already clickable, so the plain info line is grey, not link blue.
  link: 'text-slate-500',
  green: 'text-[#047857]',
  amber: 'text-[#B45309]',
  red: 'text-[#B42318]',
  muted: 'text-slate-600',
};

export interface StatCellProps {
  /** Small line icon before the name, in the cell's colour (approved "B + small colour icon", 2026-12-02). */
  icon: LineMarkName;
  tone: LineMarkTone;
  value: ReactNode;
  label: string;
  sub?: ReactNode;
  subTone?: StatSubTone;
  extra?: ReactNode;
  /** 0 to 100: a thin green bar at the bottom (Taken Today). */
  bar?: number;
  onClick: () => void;
  testId?: string;
  /** Nothing to count (0 or —): the number shows pale grey, like Imaging, Insurance and Documents (rezhina 2026-12-08, option A). */
  empty?: boolean;
}

/**
 * Page colours for the strip: a 3px line along the top and a very faint wash that fades to white.
 * The line is solid across the strip and fades only right at the rounded corners, so it never bends into a hard curve.
 */
const STRIP_TONE = {
  violet:
    'bg-[linear-gradient(180deg,#F9F6FF_0%,#fff_100%)] before:bg-[linear-gradient(90deg,rgba(109,63,216,0)_4px,#6D3FD8_24px,#6D3FD8_calc(100%-24px),rgba(109,63,216,0)_calc(100%-4px))]',
  /** Medications: line in the lighter golden amber (rezhina 2026-12-07, option I). */
  amber:
    'bg-[linear-gradient(180deg,#FFFAF3_0%,#fff_100%)] before:bg-[linear-gradient(90deg,rgba(217,154,46,0)_4px,#D99A2E_24px,#D99A2E_calc(100%-24px),rgba(217,154,46,0)_calc(100%-4px))]',
  /** CeenAiX ocean blue, for pages with no section colour of their own (My Health, approved demo v16). */
  ocean:
    'bg-[linear-gradient(180deg,#F4FAFD_0%,#fff_100%)] before:bg-[linear-gradient(90deg,rgba(10,106,150,0)_4px,#0A6A96_24px,#0A6A96_calc(100%-24px),rgba(10,106,150,0)_calc(100%-4px))]',
  /** Imaging & Scans bluish indigo (rezhina 2026-12-04, colour B). */
  indigo:
    'bg-[linear-gradient(180deg,#F6F7FE_0%,#fff_100%)] before:bg-[linear-gradient(90deg,rgba(63,79,214,0)_4px,#3F4FD6_24px,#3F4FD6_calc(100%-24px),rgba(63,79,214,0)_calc(100%-4px))]',
} as const;

export type StripTone = keyof typeof STRIP_TONE;

/** The tappable-box surface on its own (3px top line that fades at the corners + faint wash), for boxes laid out differently from StatStrip. */
export const stripSurface = (tone: StripTone) =>
  `relative overflow-hidden before:pointer-events-none before:absolute before:z-[1] before:inset-x-0 before:top-0 before:h-[3px] before:content-[''] ${STRIP_TONE[tone]}`;

/**
 * Five stat boxes as one strip ("Wash + line", approved 2026-12-02): a thin page-colour line on top, a faint
 * page-colour wash and clear slate-300 lines between the boxes. On a phone two per row and the last one full width.
 */
export const StatStrip = ({ tone, children }: { tone: StripTone; children: ReactNode }) => (
  <div className={`${BOX} mb-3 grid grid-cols-2 md:mb-4 md:grid-cols-5 ${stripSurface(tone)}`}>
    {/* Each box spans three shared rows (name, number, line), so boxes in a row line up even when a name wraps. */}
    {children}
  </div>
);

/** After a stat box opens its tab, slide the page down to the tabs so you see the tab open (most useful on a phone). */
const scrollToSectionTabs = () => {
  if (typeof window === 'undefined') return;
  window.requestAnimationFrame(() => {
    const bar = document.querySelector<HTMLElement>('[data-section-tabs]');
    if (!bar) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    bar.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
};

/**
 * After a tap on a number/glance button: if the list it filters is mostly below the screen
 * (its top + 140px past the bottom), glide so `anchor` (the toolbar / find box) sits just under
 * the app header. If the list is already in view, the page stays put.
 */
export const revealListAfterTap = (getAnchor: () => HTMLElement | null, getList: () => HTMLElement | null) => {
  if (typeof window === 'undefined') return;
  window.requestAnimationFrame(() => {
    const anchor = getAnchor();
    const list = getList();
    if (!anchor || !list) return;
    if (list.getBoundingClientRect().top + 140 <= window.innerHeight) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    anchor.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
};

/** Glide so `getTarget()` sits at the top of the screen (minus its scroll-margin); instant with reduced motion. */
export const glideTo = (getTarget: () => HTMLElement | null) => {
  if (typeof window === 'undefined') return;
  window.requestAnimationFrame(() => {
    const target = getTarget();
    if (!target) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
};

export const StatCell = ({ icon, tone, value, label, sub, subTone = 'muted', extra, bar, onClick, testId, empty = false }: StatCellProps) => (
  <button
    type="button"
    onClick={() => {
      onClick();
      scrollToSectionTabs();
    }}
    data-testid={testId}
    className="relative row-span-3 grid min-w-0 grid-rows-subgrid bg-transparent px-3 py-2.5 text-start shadow-[1px_0_0_#CBD5E1,0_1px_0_#CBD5E1] transition last:col-span-2 hover:bg-white/50 rtl:shadow-[-1px_0_0_#CBD5E1,0_1px_0_#CBD5E1] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7] md:p-4 md:last:col-span-1"
  >
    {/* Name first, with a small line icon in the cell's colour (no tile). */}
    <span className="flex min-w-0 items-start gap-1.5 pe-4">
      <LineMark name={icon} tone={tone} size={16} className="mt-px" />
      <span className="text-[13px] font-semibold leading-snug text-slate-500">{label}</span>
    </span>
    <span className={`mb-1 mt-2 truncate whitespace-nowrap text-[22px] font-extrabold leading-tight tracking-[-0.01em] ${empty ? 'text-slate-400' : 'text-slate-900'}`}>
      {value}
    </span>
    <span className="flex min-w-0 flex-col">
      {sub ? <span className={`text-[13px] leading-snug ${SUB_TONE[subTone]}`}>{sub}</span> : null}
      {extra}
      {bar != null ? (
        <span className="mt-1.5 block h-[5px] overflow-hidden rounded-full bg-slate-100 md:mt-auto md:h-1.5">
          <i
            className="block h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#059669] transition-all duration-500"
            style={{ width: `${Math.max(0, Math.min(100, bar))}%` }}
          />
        </span>
      ) : null}
    </span>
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
  const choose = (id: T) => onChange(id);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState({ scrollable: false, atStart: true, atEnd: true, thumb: 0, offset: 0 });

  const isRtl = () => (rowRef.current ? getComputedStyle(rowRef.current).direction === 'rtl' : false);

  // Scroll position measured from the row's start edge (0 = first tab), the same in English and Arabic.
  // Clamped, so an iPhone bounce past either end never reads as "somewhere in the middle".
  const readPos = (row: HTMLDivElement) => {
    const max = Math.max(0, row.scrollWidth - row.clientWidth);
    const raw = getComputedStyle(row).direction === 'rtl' ? -row.scrollLeft : row.scrollLeft;
    return Math.min(max, Math.max(0, raw));
  };

  // The arrows glide the row with our own short animation and always stop inside the row's real range.
  // (Safari's own smooth scrollBy on a sideways row can overshoot, bounce and leave the tabs pushed off
  // to one side; a touch or wheel on the row stops the glide so a drag always wins.)
  const glideRef = useRef<number | null>(null);
  const glideTargetRef = useRef(0);
  const stopGlide = () => {
    if (glideRef.current != null) window.cancelAnimationFrame(glideRef.current);
    glideRef.current = null;
  };
  const glideTo = (target: number) => {
    const row = rowRef.current;
    if (!row) return;
    stopGlide();
    const rtl = getComputedStyle(row).direction === 'rtl';
    const max = Math.max(0, row.scrollWidth - row.clientWidth);
    const to = Math.min(max, Math.max(0, target));
    glideTargetRef.current = to;
    const from = readPos(row);
    const put = (pos: number) => {
      row.scrollLeft = rtl ? -pos : pos;
    };
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || Math.abs(to - from) < 1) {
      put(to);
      update();
      return;
    }
    const duration = 260;
    const startedAt = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      put(from + (to - from) * eased);
      if (t < 1) {
        glideRef.current = window.requestAnimationFrame(step);
      } else {
        glideRef.current = null;
        update();
      }
    };
    glideRef.current = window.requestAnimationFrame(step);
  };

  const update = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const max = row.scrollWidth - row.clientWidth;
    const scrollable = max > 2;
    const pos = readPos(row);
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
    row.addEventListener('touchstart', stopGlide, { passive: true });
    row.addEventListener('wheel', stopGlide, { passive: true });
    window.addEventListener('resize', update);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(row);
    return () => {
      stopGlide();
      row.removeEventListener('scroll', update);
      row.removeEventListener('touchstart', stopGlide);
      row.removeEventListener('wheel', stopGlide);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [update, tabs.length]);

  // Parnia's review #16: the counts arrive after the first paint and widen the tabs without changing the row's own
  // size, so the row is measured again whenever a name or count changes (arrows and edge fade then show at once).
  // Phone app only (the website keeps design-principles' behaviour).
  const appMode = useAppLook().app;
  const tabsKey = tabs.map((tab) => `${tab.label}:${tab.count ?? ''}`).join('|');
  useEffect(() => {
    if (appMode) update();
  }, [update, tabsKey, appMode]);

  // Keep the selected tab in view (it can be chosen from a stat box above).
  useEffect(() => {
    const row = rowRef.current;
    if (!row || row.scrollWidth <= row.clientWidth + 2) return;
    const tab = row.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tab) return;
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    if (tabBox.left >= rowBox.left + 44 && tabBox.right <= rowBox.right - 44) return;
    const delta = tabBox.left + tabBox.width / 2 - (rowBox.left + rowBox.width / 2);
    glideTo(readPos(row) + (isRtl() ? -delta : delta));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // One tap moves about two thirds of the row; it stops exactly at the first or last tab.
  const nudge = (towardsEnd: boolean) => {
    const row = rowRef.current;
    if (!row) return;
    // Quick repeated taps add up from where the row is heading, not from where it is mid-glide.
    const from = glideRef.current != null ? glideTargetRef.current : readPos(row);
    glideTo(from + (towardsEnd ? 1 : -1) * row.clientWidth * 0.7);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === active);
    const forward = (event.key === 'ArrowRight') !== isRtl();
    const nextIndex =
      event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (forward ? 1 : -1) + tabs.length) % tabs.length;
    choose(tabs[nextIndex].id);
    rowRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  };

  const showStart = state.scrollable && !state.atStart;
  const showEnd = state.scrollable && !state.atEnd;

  // The tabs fade out under the arrows (a mask on the tabs themselves), so a dark selected tab never smears into grey.
  const fadeStart = isRtlDocument() ? 'right' : 'left';
  const fadeEnd = isRtlDocument() ? 'left' : 'right';
  const mask = [
    showStart ? `linear-gradient(to ${fadeEnd}, transparent 0, transparent 44px, #000 64px)` : null,
    showEnd ? `linear-gradient(to ${fadeStart}, transparent 0, transparent 44px, #000 64px)` : null,
  ].filter(Boolean);
  const maskStyle = mask.length
    ? {
        WebkitMaskImage: mask.join(', '),
        maskImage: mask.join(', '),
        WebkitMaskComposite: mask.length > 1 ? 'source-in' : undefined,
        maskComposite: mask.length > 1 ? 'intersect' : undefined,
      }
    : undefined;

  return (
    <div data-section-tabs="" className={`relative scroll-mt-20 rounded-[14px] bg-slate-100 p-1 ${state.scrollable ? 'mb-6' : 'mb-3.5'}`}>
      <div
        ref={rowRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={maskStyle as CSSProperties | undefined}
        className="flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
              onClick={() => choose(tab.id)}
              className={`flex min-h-[42px] min-w-max flex-1 basis-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[11px] px-3.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] md:min-h-[48px] md:px-2 ${
                selected ? 'bg-slate-800 text-white shadow-[0_1px_2px_rgba(15,23,42,0.2)]' : 'text-slate-600 hover:bg-white/70'
              }`}
            >
              {tab.label}
              {tab.count != null ? (
                <em
                  className={`rounded-full px-[7px] py-px text-[13px] font-bold not-italic ${
                    selected ? 'bg-white/20 text-white' : 'bg-white text-slate-500'
                  }`}
                >
                  {formatCount(tab.count)}
                </em>
              ) : appMode && tab.count === null ? (
                // A count still loading (null) keeps its place with an empty pill, so the tabs do not widen when it arrives.
                <em aria-hidden="true" className="invisible rounded-full px-[7px] py-px text-[13px] font-bold not-italic">
                  {formatCount(0)}
                </em>
              ) : null}
            </button>
          );
        })}
      </div>
      {/* Round arrows on the side that has more tabs (only when the row scrolls). */}
      {showStart ? (
        <button
          type="button"
          onClick={() => nudge(false)}
          aria-label={earlierLabel}
          className="absolute start-[7px] top-1/2 grid h-8 w-8 touch-manipulation -translate-y-1/2 place-items-center rounded-full bg-white text-slate-800 shadow-[0_0_0_1px_rgba(15,23,42,0.07),0_4px_12px_-4px_rgba(15,23,42,0.32)]"
        >
          <ChevronRight className="h-4 w-4 rotate-180 rtl:rotate-0" />
        </button>
      ) : null}
      {showEnd ? (
        <button
          type="button"
          onClick={() => nudge(true)}
          aria-label={moreLabel}
          className="absolute end-[7px] top-1/2 grid h-8 w-8 touch-manipulation -translate-y-1/2 place-items-center rounded-full bg-white text-slate-800 shadow-[0_0_0_1px_rgba(15,23,42,0.07),0_4px_12px_-4px_rgba(15,23,42,0.32)]"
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
            className={`min-h-[40px] flex-1 whitespace-nowrap rounded-[11px] px-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] max-sm:px-1.5 ${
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

// ---------- Calm marks inside tabs (approved "A + B mix", 2026-12-02) ----------

/** Plain line icons used inside the tabs. None of them repeats a side-menu icon (no flask, pulse, pill or calendar). */
export type LineMarkName =
  | 'list'
  | 'trend'
  | 'history'
  | 'hourglass'
  | 'file'
  | 'bottle'
  | 'sun'
  | 'alarm'
  | 'check'
  | 'wallet'
  | 'clock'
  | 'clipboard'
  | 'checks'
  | 'warn'
  | 'refresh'
  | 'pin'
  | 'bell'
  | 'search'
  | 'inbox'
  | 'layers'
  | 'eye'
  | 'fileCheck'
  | 'flag'
  | 'image';

const LINE_PATHS: Record<LineMarkName, ReactNode> = {
  // Imaging & Scans (approved demo v9, 2026-12-04).
  layers: (
    <>
      <path d="m12 2 9 5-9 5-9-5z" />
      <path d="m3 12 9 5 9-5M3 17l9 5 9-5" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  fileCheck: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M9 15l2 2 4-4" />
    </>
  ),
  flag: <path d="M4 22V4a1 1 0 0 1 .6-.9C6 2.4 7.6 2 9 2c3 0 4 2 7 2 1.4 0 2.6-.3 3.4-.6a.5.5 0 0 1 .6.5V14a.6.6 0 0 1-.4.6c-.9.3-2.2.4-3.6.4-3 0-4-2-7-2-1.9 0-3.5.5-5 1" />,
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </>
  ),
  bell: <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />,
  search: <path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" />,
  inbox: <path d="M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />,
  checks: <path d="M18 6 7 17l-5-5M22 10l-7.5 7.5L13 16" />,
  warn: <path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3zM12 9v4M12 17h.01" />,
  refresh: <path d="M3 12a9 9 0 0 1 15.7-6L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.7 6L3 16M8 16H3v5" />,
  pin: (
    <>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </>
  ),
  list: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <circle cx="4.5" cy="6" r="1" />
      <circle cx="4.5" cy="12" r="1" />
      <circle cx="4.5" cy="18" r="1" />
    </>
  ),
  trend: (
    <>
      <path d="M3 17l6-6 4 4 8-8" />
      <path d="M15 7h6v6" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>
  ),
  hourglass: <path d="M6 2h12M6 22h12M7 2v4a5 5 0 0 0 10 0V2M7 22v-4a5 5 0 0 1 10 0v4" />,
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  bottle: (
    <>
      <rect x="6" y="2.5" width="12" height="4" rx="1" />
      <path d="M7.5 6.5h9V20a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 20zM7.5 11h9M7.5 16.5h9" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  alarm: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5M5 3 2 6M19 3l3 3" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  wallet: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M16 14h2" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 2.5h6v3H9zM9 11h6M9 15h4" />
    </>
  ),
};

/** Line colours: Lab results violet, Medications amber; green only for "taken", navy only for costs. */
const MARK_TONE = {
  violet: 'text-[#6D3FD8]',
  amber: 'text-[#B45309]',
  green: 'text-[#059669]',
  navy: 'text-[#1E3A8A]',
  /** Appointments teal, Messages sky and CeenAiX ocean, so every section's empty state uses its own colour (review 6A). */
  teal: 'text-[#0F766E]',
  sky: 'text-[#1E6FD9]',
  ocean: 'text-[#0A6A96]',
  /** Imaging & Scans bluish indigo. */
  indigo: 'text-[#3F4FD6]',
} as const;

export type LineMarkTone = keyof typeof MARK_TONE;

/** One small 20px line icon in the page colour, with no tile behind it. Used for headings inside tabs. */
export const LineMark = ({
  name,
  tone,
  size = 20,
  className = '',
}: {
  name: LineMarkName;
  tone: LineMarkTone;
  size?: number;
  className?: string;
}) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`shrink-0 ${MARK_TONE[tone]} ${className}`}
  >
    {LINE_PATHS[name]}
  </svg>
);

/**
 * The same empty-state look for use inside a box that is already white (a list card with its own search or filters):
 * line icon in the section colour, 16px bold title, one grey line, centred. No second box around it (review 6A).
 */
/** The drawn picture each section shows in its empty boxes (rezhina 12-11: big icons are the drawn pictures, in the app
 *  and on the website; small row icons stay outlines). */
const EMPTY_ART: Record<LineMarkTone, AppArtName> = {
  violet: 'labflask',
  amber: 'pill',
  green: 'heart',
  navy: 'shield',
  teal: 'cal',
  sky: 'chat',
  ocean: 'folder',
  indigo: 'scan',
};

export const EmptyInline = ({
  tone,
  art,
  title,
  body,
  action,
}: {
  /** kept for callers; the box now shows a drawn picture */
  icon?: LineMarkName;
  tone: LineMarkTone;
  art?: AppArtName;
  title: string;
  body: string;
  action?: ReactNode;
}) => (
  <div className="flex min-h-[200px] flex-col items-center justify-center px-4 py-[22px] text-center md:min-h-[230px] md:px-5 md:py-7">
    <span className="cx-home-art mb-2">
      <AppArt name={art ?? EMPTY_ART[tone]} size={56} />
    </span>
    <b className={ui.itemTitle}>{title}</b>
    <p className="mt-2 max-w-[560px] text-sm leading-normal text-slate-500 [text-wrap:balance]">{body}</p>
    {action ? <div className="mt-3">{action}</div> : null}
  </div>
);

/**
 * Calm empty tab: a plain white box, one small line icon in the page colour, a title and one sentence, centred.
 * Every empty tab has the same height (200px phone, 230px desktop) so the box doesn't jump when you switch tabs.
 */

export const EmptyBox = ({
  tone,
  art,
  title,
  body,
  action,
}: {
  /** kept for callers; the box now shows its section's drawn picture */
  icon?: LineMarkName;
  tone: LineMarkTone;
  /** a picture other than the section's own (e.g. My Health heart, Lab trends chart) */
  art?: AppArtName;
  title: string;
  body: string;
  action?: ReactNode;
}) => (
  <div
    className={`${BOX} mb-3 flex min-h-[200px] flex-col items-center justify-center px-4 py-[22px] text-center md:min-h-[230px] md:px-5 md:py-7`}
  >
    <span className="cx-home-art mb-2">
      <AppArt name={art ?? EMPTY_ART[tone]} size={56} />
    </span>
    <b className={ui.itemTitle}>{title}</b>
    <p className="mt-2 max-w-[560px] text-sm leading-normal text-slate-500 [text-wrap:balance]">{body}</p>
    {action ? <div className="mt-3">{action}</div> : null}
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
