import type { ReactNode } from 'react';

/**
 * Shared look for the patient redesign. TYPE + SIZE SCALE (rezhina 2026-12-02: keep it consistent everywhere):
 * page title 22 phone / 26 desktop, section title 17, card title 16, body 14, meta 13.
 * Button labels are body size (14px semibold) on every button; main buttons 44px tall, small buttons 40px.
 * Never enlarge a button label above body text. Cards radius 20 + padding 16, controls radius 14, gaps 10-12px. Ink (slate-800) marks selections,
 * logo ocean blue (#0E8FC2 to #0A6A96) is for buttons and links; teal is only the Appointments hue;
 * green/amber/red only for status.
 */
export const ui = {
  card: 'cx-card rounded-[20px] border border-slate-900/[0.04] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]',
  cardDashed: 'rounded-[20px] border-[1.5px] border-dashed border-slate-300 bg-[#FAFBFC] p-4',
  btnPrimary:
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-gradient-to-b from-[#0E8FC2] to-[#0A6A96] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_18px_-8px_rgba(10,106,150,0.7)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-300 disabled:shadow-none outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  btnSecondary:
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  btnGhost:
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] px-3 text-sm font-semibold text-[#0A6A96] transition hover:bg-[#EAF5FB] disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  btnDanger:
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] px-3 text-sm font-semibold text-[#B42318] transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  /** Solid red button for the final "Remove" / "Discard" in a confirm window. */
  btnDangerSolid:
    'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-[#D92D20] px-5 text-sm font-semibold text-white transition hover:bg-[#B42318] disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-red-200 focus-visible:ring-offset-1',
  /** Small white button with red text (Remove on a row). */
  btnSmallDanger:
    'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-[#F3C6C2] bg-white px-3.5 text-sm font-semibold text-[#B42318] transition hover:bg-[#FEF3F2] disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-red-200 focus-visible:ring-offset-1',
  /** Small inline buttons (same size as "Add reading"): 40px tall, 14px text. */
  btnSmallPrimary:
    'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] bg-gradient-to-b from-[#0E8FC2] to-[#0A6A96] px-3.5 text-sm font-semibold text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  btnSmallSecondary:
    'inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-[14px] border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] focus-visible:ring-offset-1',
  /** Chip / pill control, 40px tall. */
  chip: 'inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition',
  chipOn: 'border-slate-800 bg-slate-800 text-white',
  chipOff: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
  /**
   * ONE text-box look on every patient page (rezhina 2026-12-07, "padding and text boxes consistent all around"):
   * 48px tall, radius 14, grey-300 edge, 14px side padding, 16px regular text (16 also stops iPhone zooming in).
   * Search boxes add `inputSearch` (icon 14px in, text 40px in); drop-downs use `select` (chevron drawn by CSS,
   * see .field-chevron in index.css); long text uses `textarea`; the words above a box use `fieldLabel`.
   */
  input:
    'min-h-[48px] w-full min-w-0 rounded-[14px] border border-slate-300 bg-white px-3.5 text-base font-normal text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)] outline-none transition placeholder:text-slate-400 focus:border-[#0A6A96] focus:ring-[3px] focus:ring-[#D3ECF7]',
  /** Extra classes for a search box: put the icon at `searchIcon`. */
  inputSearch: '!ps-10',
  searchIcon: 'pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400',
  select:
    'field-chevron min-h-[48px] w-full min-w-0 cursor-pointer appearance-none rounded-[14px] border border-slate-300 bg-white pe-10 ps-3.5 text-base font-normal text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)] outline-none transition focus:border-[#0A6A96] focus:ring-[3px] focus:ring-[#D3ECF7]',
  textarea:
    'block min-h-[96px] w-full min-w-0 resize-none rounded-[14px] border border-slate-300 bg-white px-3.5 py-3 text-base font-normal text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)] outline-none transition placeholder:text-slate-400 focus:border-[#0A6A96] focus:ring-[3px] focus:ring-[#D3ECF7]',
  /** Words above a text box: 14 semibold, 6px above the box (use inside a `grid gap-1.5` / `flex flex-col gap-1.5` label). */
  fieldLabel: 'text-sm font-semibold text-slate-700',
  /** Phone 22px (just under the top-bar logo's weight), desktop 26px. */
  pageTitle: 'cx-page-title text-[22px] font-bold leading-tight tracking-[-0.02em] text-slate-900 lg:text-[26px]',
  /** Line under the page title: 4px below it, 14 phone / 15 desktop, same line height on every page (review 3A, 2026-12-04). */
  pageSubtitle: 'mt-1 text-sm text-slate-500 md:text-[15px]',
  /** Space from the title block to the first box: 16 phone / 18 desktop on every page (review 3A). */
  pageHeaderGap: 'mb-4 md:mb-[18px]',
  sectionTitle: 'text-[17px] font-bold text-slate-900',
  /** Title of a row, small card or empty state: 16 bold everywhere (rezhina 2026-12-03, full type-scale check). */
  itemTitle: 'text-base font-bold leading-snug text-slate-900',
  /** Same as itemTitle (kept so Insurance and Settings read the same token name). */
  rowTitle: 'text-base font-bold leading-snug text-slate-900',
  link: 'text-sm font-semibold text-[#0A6A96] hover:text-[#08587D]',
};

/** Swap the general logo-blue for the Appointments teal-green (rezhina 2026-12-01: each section keeps its own colour). */
const toAppointmentTeal = (cls: string) =>
  cls
    .replace('from-[#0E8FC2] to-[#0A6A96]', 'from-[#14B8A6] to-[#0F766E]')
    .replace('rgba(10,106,150,0.7)', 'rgba(13,148,136,0.7)')
    .replace('focus:ring-[#D3ECF7]', 'focus:ring-teal-100')
    .replace('focus-visible:ring-[#D3ECF7]', 'focus-visible:ring-teal-200')
    .replace('focus:border-[#0A6A96]', 'focus:border-teal-600')
    .replace('hover:text-[#08587D]', 'hover:text-teal-800')
    .replace('text-[#0A6A96]', 'text-teal-700')
    .replace('hover:bg-[#EAF5FB]', 'hover:bg-teal-50');

/** Same shapes as `ui`, in the Appointments teal-green. Use on Appointments, booking and appointment details. */
export const appointmentUi: typeof ui = Object.fromEntries(
  Object.entries(ui).map(([key, cls]) => [key, toAppointmentTeal(cls)]),
) as typeof ui;

/**
 * Swap only the main (filled) buttons to a section's own colour; links and focus rings stay logo blue.
 * Class names are written out in full so Tailwind can see them.
 */
const withMainButtons = (gradient: string, shadow: string): typeof ui => ({
  ...ui,
  btnPrimary: ui.btnPrimary
    .replace('from-[#0E8FC2] to-[#0A6A96]', gradient)
    .replace('shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_18px_-8px_rgba(10,106,150,0.7)]', shadow)
    .replace(' hover:brightness-105', ''),
  btnSmallPrimary: ui.btnSmallPrimary.replace('from-[#0E8FC2] to-[#0A6A96]', gradient).replace(' hover:brightness-105', ''),
});

/** Medications: deep amber main buttons (rezhina 2026-12-02, "for now"), darker than the warning amber. */
export const medicationsUi = withMainButtons(
  'from-[#C2650C] to-[#8E3F0B] hover:from-[#B45309] hover:to-[#7C3708]',
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_18px_-8px_rgba(142,63,11,0.7)]',
);

/**
 * Medications lighter golden amber (rezhina 2026-12-07, option I): Mark taken (Dashboard + Today's Schedule) and
 * Add Medication. Other Medications buttons keep the deep amber above until she decides.
 */
export const medicationsGoldUi = withMainButtons(
  'from-[#D99A2E] to-[#B98020] hover:from-[#CF9028] hover:to-[#AE771C]',
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_18px_-8px_rgba(185,128,32,0.7)]',
);

/** Lab results: deep violet main buttons (rezhina 2026-12-02). */
export const labResultsUi = withMainButtons(
  'from-[#7C4DE6] to-[#4C2A9E] hover:from-[#6E3FD8] hover:to-[#40238A]',
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_18px_-8px_rgba(76,42,158,0.75)]',
);

/** Insurance: navy main buttons (Download Insurance Card), approved demo 2026-12-03. */
export const insuranceUi = withMainButtons(
  'from-[#2A5190] to-[#1E3A5F] hover:from-[#24487F] hover:to-[#18304F]',
  'shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_8px_16px_-8px_rgba(30,58,95,0.7)]',
);

export type StatusTone = 'green' | 'grey' | 'red' | 'amber' | 'teal' | 'violet' | 'blue';

const STATUS_CLASS: Record<StatusTone, string> = {
  green: 'bg-[#ECFDF5] text-[#047857]',
  grey: 'bg-slate-100 text-slate-700',
  red: 'bg-[#FEF3F2] text-[#B42318]',
  amber: 'bg-amber-50 text-amber-800',
  teal: 'bg-[#E6FBF7] text-teal-700',
  violet: 'bg-[#F3EEFE] text-[#5B33B6]',
  blue: 'bg-[#E6F3FA] text-[#0A6A96]',
};

export const StatusPill = ({ tone, children, dot = true }: { tone: StatusTone; children: ReactNode; dot?: boolean }) => (
  <span
    className={`cx-pill cx-pill-${tone} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[13px] font-semibold ${STATUS_CLASS[tone]}`}
  >
    {dot ? <i className="h-[7px] w-[7px] rounded-full bg-current" /> : null}
    {children}
  </span>
);

const AVATAR_SHADES = [
  'from-[#14B8A6] to-[#0F766E]',
  'from-[#334155] to-[#1E293B]',
  'from-[#2DD4BF] to-[#134E4A]',
  'from-[#7A8DA3] to-[#3F5167]',
  'from-[#14B8A6] to-[#115E59]',
  'from-[#3B6B70] to-[#134E4A]',
];

export const initialsOf = (name: string) =>
  name
    .replace(/^(dr\.?|د\.)\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || '?';

const shadeFor = (seed: string) => {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  return AVATAR_SHADES[Math.abs(hash) % AVATAR_SHADES.length];
};

/** Initials avatar in ink / teal / slate shades (no photos in the data yet). */
export const InitialsAvatar = ({
  name,
  seed,
  size = 48,
  muted = false,
}: {
  name: string;
  seed?: string;
  size?: 40 | 44 | 48 | 60;
  muted?: boolean;
}) => {
  const box = size === 60 ? 'h-[60px] w-[60px] rounded-2xl text-lg' : size === 40 ? 'h-10 w-10 rounded-xl text-sm' : size === 44 ? 'h-11 w-11 rounded-[13px] text-[15px]' : 'h-12 w-12 rounded-[14px] text-base';
  return (
    <div
      aria-hidden="true"
      className={`grid shrink-0 place-items-center bg-gradient-to-br font-bold text-white shadow-[inset_0_-6px_12px_rgba(0,0,0,0.12),0_4px_10px_-4px_rgba(15,23,42,0.35)] ${box} ${
        muted ? 'from-slate-300 to-slate-400' : shadeFor(seed ?? name)
      }`}
    >
      {initialsOf(name)}
    </div>
  );
};

export const SectionHeader = ({ title, action }: { title: ReactNode; action?: ReactNode }) => (
  <div className="mb-3 mt-6 flex items-baseline justify-between gap-3">
    <h2 className={ui.sectionTitle}>{title}</h2>
    {action}
  </div>
);
