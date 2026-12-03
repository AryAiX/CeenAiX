interface BotFaceProps {
  className?: string;
}

/**
 * The CeenAiX AI bot: a clear outline face with green ears (rezhina's pick, Messages + AI demo, 3 Dec 2026).
 * Drawn in currentColor so it works on the logo-blue circle, the navy answer tile and the floating button.
 */
export const BotFace = ({ className = 'h-6 w-6' }: BotFaceProps) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <rect x="1.2" y="9.3" width="3.6" height="6.4" rx="1.6" fill="#10B981" strokeWidth={1.6} />
    <rect x="19.2" y="9.3" width="3.6" height="6.4" rx="1.6" fill="#10B981" strokeWidth={1.6} />
    <rect x="4.5" y="6" width="15" height="13" rx="5.5" />
    <path d="M12 6V3.5" />
    <circle cx="12" cy="2.6" r="1.2" fill="currentColor" stroke="none" />
    <path d="M9 11.5h.01M15 11.5h.01" strokeWidth={3} />
    <path d="M9.6 15c1.3 1 3.5 1 4.8 0" />
  </svg>
);
