import type { ReactNode } from 'react';
import { STATUS_CLASS, initialsOf, shadeFor, ui, type StatusTone } from './ui';

// Small shared components of the patient redesign (moved out of ui.tsx so it holds only styles and
// helpers, QA-535).

export const StatusPill = ({ tone, children, dot = true }: { tone: StatusTone; children: ReactNode; dot?: boolean }) => (
  <span
    className={`cx-pill cx-pill-${tone} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[13px] font-semibold ${STATUS_CLASS[tone]}`}
  >
    {dot ? <i className="h-[7px] w-[7px] rounded-full bg-current" /> : null}
    {children}
  </span>
);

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
