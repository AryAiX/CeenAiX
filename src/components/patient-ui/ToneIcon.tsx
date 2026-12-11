import type { ReactNode } from 'react';
import { usePatientAppIcons } from '../../lib/app-look';

/**
 * Patient redesign (2026-12): one icon style for the dashboard and appointments.
 * A soft tinted square (one hue per section) holding an ink line icon with one small logo-blue detail
 * (teal only on the Appointments calendar).
 * Section hues: appointments teal, messages sky, lab results violet, medications amber,
 * blood pressure rose, insurance navy, AI and profile slate.
 */
export type ToneHue = 'teal' | 'sky' | 'violet' | 'slate' | 'amber' | 'rose' | 'green' | 'navy' | 'red';

export type ToneIconName =
  | 'calendar'
  | 'chat'
  | 'lab'
  | 'bot'
  | 'stethoscope'
  | 'id'
  | 'shield'
  | 'pulse'
  | 'heart'
  | 'tube'
  | 'pill'
  | 'bulb'
  | 'userAdd'
  | 'clipboard'
  | 'note'
  | 'pin'
  | 'video'
  | 'bell'
  | 'key'
  | 'trash'
  | 'lock'
  | 'plus'
  | 'bottle'
  | 'check'
  | 'trend'
  | 'refill'
  | 'wallet'
  | 'warn'
  | 'doc'
  | 'clock'
  | 'history'
  | 'alarm';

const INK = '#334155';
/** Small detail colour: logo ocean blue (teal is kept only for the Appointments calendar). */
const ACCENT = '#0078A8';
const APPOINTMENT_ACCENT = '#0D9488';
const TINT = '#CFE6F3';

const PATHS: Record<ToneIconName, ReactNode> = {
  // Medications and Lab results (2026-12): none of these repeat a side-menu icon.
  bottle: (
    <>
      <rect x="5.5" y="3" width="13" height="4.5" rx="1.4" fill="#fff" stroke={INK} />
      <path d="M7 7.5h10V19a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z" fill="#fff" stroke={INK} />
      <path d="M7 11.5h10M7 16.5h10" fill="none" stroke={INK} />
      <circle cx="12" cy="14" r="1.3" fill={ACCENT} />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="8.5" fill="#fff" stroke={INK} />
      <path d="M8.3 12.2l2.5 2.5 4.9-5" fill="none" stroke={ACCENT} strokeWidth="2.2" />
    </>
  ),
  trend: (
    <>
      <path d="M3.5 17.5l5.5-5.5 4 4 7.5-7.5" fill="none" stroke={INK} />
      <path d="M15 8.5h5.5V14" fill="none" stroke={INK} />
      <circle cx="9" cy="12" r="1.7" fill={ACCENT} />
    </>
  ),
  refill: (
    <>
      <path d="M19.5 10.5A7.7 7.7 0 0 0 5.6 7.2L4 9" fill="none" stroke={INK} />
      <path d="M4 4.5V9h4.5" fill="none" stroke={INK} />
      <path d="M4.5 13.5a7.7 7.7 0 0 0 13.9 3.3L20 15" fill="none" stroke={INK} />
      <path d="M20 19.5V15h-4.5" fill="none" stroke={INK} />
      <circle cx="12" cy="12" r="2" fill={ACCENT} />
    </>
  ),
  wallet: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.8" fill="#fff" stroke={INK} />
      <path d="M3 9.5h18" stroke={INK} />
      <rect x="13.5" y="13" width="4.5" height="2.6" rx="1.2" fill={ACCENT} />
    </>
  ),
  warn: (
    <>
      <path d="M12 3.8l9 15.6H3z" fill="#fff" stroke={INK} />
      <path d="M12 9.5v4.2" stroke={INK} />
      <circle cx="12" cy="16.6" r="1.3" fill={ACCENT} />
    </>
  ),
  doc: (
    <>
      <path d="M6 3h8l4.5 4.5V20a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4.5A1.5 1.5 0 0 1 6 3z" fill="#fff" stroke={INK} />
      <path d="M14 3v4.5h4.5" fill="none" stroke={INK} />
      <path d="M8 12h7M8 15.5h5" stroke={INK} />
      <circle cx="16" cy="17.5" r="1.4" fill={ACCENT} />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" fill="#fff" stroke={INK} />
      <path d="M12 7.5V12l3 2" fill="none" stroke={INK} />
      <circle cx="12" cy="12" r="1.5" fill={ACCENT} />
    </>
  ),
  history: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" fill="#fff" stroke={INK} />
      <path d="M8 9h8M8 12.5h8M8 16h5" stroke={INK} />
      <circle cx="16.5" cy="16" r="1.4" fill={ACCENT} />
    </>
  ),
  alarm: (
    <>
      <circle cx="12" cy="13" r="7.5" fill="#fff" stroke={INK} />
      <path d="M12 9.5V13l2.5 1.5" fill="none" stroke={INK} />
      <path d="M4.5 5.5 7 3M19.5 5.5 17 3" fill="none" stroke={INK} />
      <circle cx="12" cy="13" r="1.3" fill={ACCENT} />
    </>
  ),
  plus: (
    <>
      <circle cx="12" cy="12" r="8.5" fill="#fff" stroke={INK} />
      <path d="M12 8v8M8 12h8" stroke={INK} />
      <circle cx="18.2" cy="5.8" r="2" fill={ACCENT} />
    </>
  ),
  bell: (
    <>
      <path d="M6 9.5a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15.5 6 9.5z" fill="#fff" stroke={INK} />
      <path d="M10 20a2.2 2.2 0 0 0 4 0" fill="none" stroke={INK} />
      <circle cx="17.6" cy="5.4" r="2.3" fill={ACCENT} />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4.5" fill="#fff" stroke={INK} />
      <path d="M11.3 11.7 20 3M16.5 6.5l2.5 2.5" fill="none" stroke={INK} />
      <circle cx="8" cy="15" r="1.5" fill={ACCENT} />
    </>
  ),
  trash: (
    <>
      <path d="M5 7h14l-1.2 12.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z" fill="#fff" stroke="#B42318" />
      <path d="M3.5 7h17M9.5 7V4.5h5V7" fill="none" stroke="#B42318" />
      <path d="M10 11v6M14 11v6" stroke="#B42318" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" fill="#fff" stroke={INK} />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke={INK} />
      <circle cx="12" cy="15.6" r="1.7" fill={ACCENT} />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" fill="#fff" stroke={INK} />
      <path d="M3 10h18" stroke={INK} />
      <path d="M8 3v4M16 3v4" stroke={INK} />
      <rect x="12.5" y="13" width="4.5" height="4.5" rx="1.2" fill={APPOINTMENT_ACCENT} />
    </>
  ),
  chat: (
    <>
      <path
        d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17H6.5A2.5 2.5 0 0 1 4 14.5z"
        fill="#fff"
        stroke={INK}
      />
      <circle cx="9" cy="10.5" r="1.1" fill={ACCENT} />
      <circle cx="12" cy="10.5" r="1.1" fill={ACCENT} />
      <circle cx="15" cy="10.5" r="1.1" fill={ACCENT} />
    </>
  ),
  lab: (
    <>
      <path d="M7.5 14h9l2.3 4.2A2 2 0 0 1 17 21H7a2 2 0 0 1-1.8-2.8z" fill={TINT} />
      <path
        d="M9 3h6M10 3v6.5L4.9 18.2A2 2 0 0 0 6.7 21h10.6a2 2 0 0 0 1.8-2.8L14 9.5V3"
        fill="none"
        stroke={INK}
      />
      <circle cx="10.5" cy="17.5" r="1.1" fill={ACCENT} />
      <circle cx="13.8" cy="15.8" r=".8" fill={ACCENT} />
    </>
  ),
  bot: (
    <>
      <rect x="4" y="8" width="16" height="11" rx="3" fill="#fff" stroke={INK} />
      <path d="M12 4v4M2 13v2M22 13v2" stroke={INK} />
      <circle cx="12" cy="3.5" r="1.2" fill={ACCENT} />
      <rect x="8" y="12" width="2.4" height="2.4" rx=".8" fill={ACCENT} />
      <rect x="13.6" y="12" width="2.4" height="2.4" rx=".8" fill={ACCENT} />
    </>
  ),
  stethoscope: (
    <>
      <path d="M4.5 3H6v5a4 4 0 0 0 8 0V3h1.5" fill="none" stroke={INK} />
      <path d="M10 12v2.5a4.5 4.5 0 0 0 9 0V13" fill="none" stroke={INK} />
      <circle cx="19" cy="11" r="2.3" fill={ACCENT} stroke={INK} />
    </>
  ),
  id: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" fill="#fff" stroke={INK} />
      <circle cx="8.5" cy="10.5" r="2" fill={ACCENT} />
      <path d="M5.8 16a2.9 2.9 0 0 1 5.4 0" fill="none" stroke={ACCENT} />
      <path d="M14 10h4M14 14h3" stroke={INK} />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l7 2.8v5.6c0 4.4-2.9 7.9-7 9.6-4.1-1.7-7-5.2-7-9.6V5.8z" fill="#fff" stroke={INK} />
      <path d="M8.8 12.2l2.2 2.2 4.2-4.4" fill="none" stroke={ACCENT} strokeWidth="2" />
    </>
  ),
  pulse: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" fill="#fff" stroke={INK} />
      <path d="M5.5 12.5h3l1.7-3.5 3 7 1.8-3.5h3.5" fill="none" stroke={INK} />
      <circle cx="18.5" cy="12.5" r="1.5" fill={ACCENT} />
    </>
  ),
  heart: (
    <>
      <path
        d="M12 20.5S3.5 15.6 3.5 9.3A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 8.5 2.1c0 6.3-8.5 11.2-8.5 11.2z"
        fill="#fff"
        stroke={INK}
      />
      <path d="M6.8 12h2.6l1.3-2.2 2.2 4.4 1.3-2.2h3" fill="none" stroke={ACCENT} strokeWidth="1.6" />
    </>
  ),
  tube: (
    <>
      <path d="M8.5 3h7" stroke={INK} />
      <path d="M9.8 3v14.2a2.2 2.2 0 0 0 4.4 0V3" fill="#fff" stroke={INK} />
      <path d="M10.6 12h2.8v5.2a1.4 1.4 0 0 1-2.8 0z" fill={ACCENT} />
      <path d="M14.2 7.5h-1.8" stroke={INK} />
    </>
  ),
  pill: (
    <g transform="rotate(-40 12 12)">
      <rect x="2.5" y="8.3" width="19" height="7.4" rx="3.7" fill="#fff" stroke={INK} />
      <path d="M12 8.3h5.8a3.7 3.7 0 0 1 0 7.4H12z" fill={ACCENT} stroke={INK} />
    </g>
  ),
  bulb: (
    <>
      <path
        d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1v.6h5v-.6c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3z"
        fill="#fff"
        stroke={INK}
      />
      <path d="M9.8 19h4.4M10.6 21.5h2.8" stroke={INK} />
      <path d="M10.2 10.6l1.8 1.8 1.8-1.8" fill="none" stroke={ACCENT} strokeWidth="1.8" />
    </>
  ),
  userAdd: (
    <>
      <circle cx="9.5" cy="8.5" r="3.5" fill="#fff" stroke={INK} />
      <path d="M3.5 20a6 6 0 0 1 12 0" fill="none" stroke={INK} />
      <path d="M18.5 9v6M15.5 12h6" stroke={ACCENT} strokeWidth="2" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4.5" width="14" height="17" rx="2.5" fill="#fff" stroke={INK} />
      <rect x="9" y="3" width="6" height="3.5" rx="1.2" fill="#fff" stroke={INK} />
      <path d="M8.5 11h7M8.5 14.5h5" stroke={INK} />
      <path d="M8.5 18l1.4 1.4 2.6-2.6" fill="none" stroke={ACCENT} strokeWidth="1.8" />
    </>
  ),
  note: (
    <>
      <path d="M6 3h8l4 4v14H6z" fill="#fff" stroke={INK} />
      <path d="M14 3v4h4" fill="none" stroke={INK} />
      <path d="M9 12h6M9 16h4" stroke={INK} />
      <circle cx="16" cy="16" r="1.2" fill={ACCENT} />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z" fill="#fff" stroke={INK} />
      <circle cx="12" cy="10" r="2.5" fill={ACCENT} />
    </>
  ),
  video: (
    <>
      <rect x="3" y="7" width="12" height="10" rx="2.5" fill="#fff" stroke={INK} />
      <path d="M15 11l6-3v8l-6-3" fill="none" stroke={INK} />
      <circle cx="7" cy="10.5" r="1.1" fill={ACCENT} />
    </>
  ),
};

/** Gradient tint plus a faint hue-coloured shadow under the square (no gloss band). */
const HUE_CLASS: Record<ToneHue, string> = {
  teal: 'bg-[linear-gradient(150deg,#F0FDFA_0%,#CCFBF1_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(15,118,110,.38)]',
  sky: 'bg-[linear-gradient(150deg,#F1F7FE_0%,#C0DBF8_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(30,111,217,.34)]',
  violet: 'bg-[linear-gradient(150deg,#F6F2FE_0%,#D5C8F8_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(110,63,216,.32)]',
  slate: 'bg-[linear-gradient(150deg,#F4F6F8_0%,#D0D8E2_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(63,81,103,.32)]',
  amber: 'bg-[linear-gradient(150deg,#FFF8EE_0%,#F8D9A8_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(194,106,6,.30)]',
  rose: 'bg-[linear-gradient(150deg,#FFF5F7_0%,#F8CED8_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(217,45,81,.26)]',
  green: 'bg-[linear-gradient(150deg,#F0FDF7_0%,#A7F3D0_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(5,150,105,.28)]',
  navy: 'bg-[linear-gradient(150deg,#F1F8FC_0%,#BCDDF0_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(0,120,168,.34)]',
  red: 'bg-[linear-gradient(150deg,#FFF5F4_0%,#FAD4CF_100%)] shadow-[inset_0_1.5px_0_rgba(255,255,255,.95),inset_0_0_0_1px_rgba(15,23,42,.04),0_8px_14px_-7px_rgba(180,35,24,.22)]',
};

export type ToneSize = 28 | 32 | 36 | 40 | 44 | 48 | 52 | 56;

const SIZE_CLASS: Record<ToneSize, { box: string; svg: number }> = {
  28: { box: 'h-7 w-7 rounded-lg', svg: 16 },
  32: { box: 'h-8 w-8 rounded-[10px]', svg: 18 },
  36: { box: 'h-9 w-9 rounded-[11px]', svg: 20 },
  40: { box: 'h-10 w-10 rounded-xl', svg: 23 },
  44: { box: 'h-11 w-11 rounded-[14px]', svg: 25 },
  48: { box: 'h-12 w-12 rounded-[15px]', svg: 27 },
  52: { box: 'h-[52px] w-[52px] rounded-2xl', svg: 30 },
  56: { box: 'h-14 w-14 rounded-[18px]', svg: 32 },
};

/** Line colour of the plain (no box) icons: the section's own colour. */
const HUE_PLAIN: Record<ToneHue, string> = {
  teal: 'text-[#0F766E]',
  sky: 'text-[#1E6FD9]',
  violet: 'text-[#6E3FD8]',
  slate: 'text-[#3F5167]',
  amber: 'text-[#C26A06]',
  rose: 'text-[#D92D51]',
  green: 'text-[#059669]',
  navy: 'text-[#0078A8]',
  red: 'text-[#B42318]',
};

export const ToneIcon = ({
  name,
  hue,
  size = 48,
  flat = false,
  plain = false,
  className = '',
}: {
  name: ToneIconName;
  hue: ToneHue;
  size?: ToneSize;
  /** Calm variant for list rows (Notifications, Profile): no drop shadow, hairline edge only, radius 12. */
  flat?: boolean;
  /**
   * Phone app look (2026-12): no box at all, only the line icon drawn in the section colour.
   * The recolouring of the lines lives in app-look.css (.cx-tone-plain).
   */
  plain?: boolean;
  className?: string;
}) => {
  const { box, svg } = SIZE_CLASS[size];
  // In the phone app every one of these icons is a plain outline (her rule 12-09: one icon style everywhere).
  const appIcons = usePatientAppIcons();
  if (plain || appIcons) {
    const side = size >= 52 ? 36 : size >= 44 ? 28 : size >= 40 ? 24 : 20;
    return (
      <span
        aria-hidden="true"
        data-hue={hue}
        className={`cx-tone-plain grid shrink-0 place-items-center ${HUE_PLAIN[hue]} ${className}`}
        style={{ width: side, height: side }}
      >
        <svg width={side} height={side} viewBox="0 0 24 24" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          {PATHS[name]}
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center ${box} ${HUE_CLASS[hue]} ${
        flat ? `${size === 32 ? '' : '!rounded-xl '}!shadow-[inset_0_0_0_1px_rgba(15,23,42,.05)]` : ''
      } ${className}`}
    >
      <svg
        width={svg}
        height={svg}
        viewBox="0 0 24 24"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="drop-shadow-[0_1px_1px_rgba(15,23,42,0.10)]"
      >
        {PATHS[name]}
      </svg>
    </span>
  );
};

/** Flat soft square with a lucide line icon in the hue colour, for list rows and small labels. */
export const HUE_FLAT: Record<ToneHue, string> = {
  teal: 'bg-[#E6FBF7] text-[#0F766E]',
  sky: 'bg-[#E8F3FD] text-[#1E6FD9]',
  violet: 'bg-[#F1ECFD] text-[#6E3FD8]',
  slate: 'bg-[#EEF1F5] text-[#3F5167]',
  amber: 'bg-[#FEF4E6] text-[#C26A06]',
  rose: 'bg-[#FDECEF] text-[#D92D51]',
  green: 'bg-[#ECFDF5] text-[#059669]',
  navy: 'bg-[#E8F4FA] text-[#0078A8]',
  red: 'bg-[#FEF3F2] text-[#B42318]',
};
