// Helpers shared by the patient section pages (moved out of SectionParts.tsx so that file exports
// only components, QA-535).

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

/** Removes emojis and decorative symbols that older copy carried (the redesign uses line icons only). */
export const plain = (text: string) =>
  text
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{23E9}-\u{23FA}\u{231A}\u{231B}\u{2705}]/gu, '')
    .replace(/\u{FE0F}/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
