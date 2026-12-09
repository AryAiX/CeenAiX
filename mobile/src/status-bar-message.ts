/**
 * QA-102: while a sheet, pop-up or the menu is open, the portal sends the dimmed colour the strip behind
 * the clock should have ({ type: 'ceenaix:status-bar', color: '#rrggbb' }), and color: null when it closes.
 * Only a plain #rrggbb colour is accepted.
 */
export const STATUS_BAR_MESSAGE_TYPE = 'ceenaix:status-bar';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** undefined = not a status-bar message; null = go back to the normal colour; otherwise the colour to use. */
export function parseStatusBarMessage(data: string): string | null | undefined {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof message !== 'object' || message === null) return undefined;
  const { type, color } = message as Record<string, unknown>;
  if (type !== STATUS_BAR_MESSAGE_TYPE) return undefined;
  if (color === null) return null;
  return typeof color === 'string' && HEX_COLOR.test(color) ? color : undefined;
}

/**
 * The portal also sends the colour showing at the bottom edge of the page ({ type: 'ceenaix:bottom-bar',
 * color: '#rrggbb' }), so the strip behind the phone's home bar continues the page instead of staying white.
 */
export const BOTTOM_BAR_MESSAGE_TYPE = 'ceenaix:bottom-bar';

/** undefined = not a bottom-bar message (or an unreadable colour); otherwise the colour to use. */
export function parseBottomBarMessage(data: string): string | undefined {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof message !== 'object' || message === null) return undefined;
  const { type, color } = message as Record<string, unknown>;
  if (type !== BOTTOM_BAR_MESSAGE_TYPE) return undefined;
  return typeof color === 'string' && HEX_COLOR.test(color) ? color : undefined;
}

/** True for a dark #rrggbb strip colour (such as the app's dark mode), so the clock and battery are drawn light on it. */
export function isDarkStrip(color: string): boolean {
  if (!HEX_COLOR.test(color)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}
