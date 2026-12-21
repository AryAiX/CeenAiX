import { isAppLook, isSiteLook } from './app-look';
import { isInsideMobileApp } from './save-file';

/**
 * QA-102: inside the phone app, the strip behind the clock and battery is drawn by the app, not by
 * this page, so it stayed bright white while a sheet, pop-up or the menu dimmed everything else.
 * While such an overlay is open, this tells the app the dimmed colour to paint that strip, and
 * tells it to go back to white when the overlay closes. Outside the app it does nothing.
 *
 * Overlays are found by the "sheet-backdrop" class (all pop-ups and sheets) or a data-dim-status-bar
 * attribute. The slide-out menu does not use it on purpose: its white panel looks best under a white strip.
 */

export const STATUS_BAR_MESSAGE_TYPE = 'ceenaix:status-bar';
/**
 * The strip under the page (behind the phone's home bar) is drawn by the app too, and was always white,
 * so it showed as a white band under dark screens such as Ask CeenAI. This message tells the app the
 * colour actually showing at the bottom edge of the page, so the strip continues the page instead.
 */
export const BOTTOM_BAR_MESSAGE_TYPE = 'ceenaix:bottom-bar';
/** The app fires this on the page after each load, so both strip colours are sent again even if it missed them. */
export const RESEND_BARS_EVENT = 'ceenaix:resend-bars';
const OVERLAY_SELECTOR = '.sheet-backdrop, [data-dim-status-bar]';

const toHex = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0');

/** The colour you see when a semi-transparent overlay sits on white, as #rrggbb; null for no visible overlay. */
export function overlayColorOnWhite(cssColor: string): string | null {
  const match = cssColor.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i);
  if (!match) return null;
  const [r, g, b] = [match[1], match[2], match[3]].map(Number);
  const rawAlpha = match[4];
  const alpha =
    rawAlpha === undefined ? 1 : rawAlpha.endsWith('%') ? Number(rawAlpha.slice(0, -1)) / 100 : Number(rawAlpha);
  if (!Number.isFinite(alpha) || alpha <= 0) return null;
  const blend = (channel: number) => 255 * (1 - alpha) + channel * alpha;
  return `#${toHex(blend(r))}${toHex(blend(g))}${toHex(blend(b))}`;
}

type Rgba = [number, number, number, number];

function parseCssColor(cssColor: string): Rgba | null {
  const match = cssColor.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/i);
  if (!match) return null;
  const rawAlpha = match[4];
  const alpha =
    rawAlpha === undefined ? 1 : rawAlpha.endsWith('%') ? Number(rawAlpha.slice(0, -1)) / 100 : Number(rawAlpha);
  if (!Number.isFinite(alpha)) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

/**
 * The colour you see when the given layers are stacked, top layer first (as document.elementsFromPoint
 * lists them), over a white page. Gradients count as their last colour stop, which is the part nearest
 * the bottom for the top-to-bottom gradients used here. Returns #rrggbb.
 */
export function stackedColorOnWhite(layers: string[]): string {
  let [r, g, b] = [0, 0, 0];
  let remaining = 1; // how much of what lies below still shows through
  for (const layer of layers) {
    const color = parseCssColor(layer);
    if (!color || color[3] <= 0) continue;
    const alpha = Math.min(1, color[3]);
    r += color[0] * alpha * remaining;
    g += color[1] * alpha * remaining;
    b += color[2] * alpha * remaining;
    remaining *= 1 - alpha;
    if (remaining <= 0.001) break;
  }
  r += 255 * remaining;
  g += 255 * remaining;
  b += 255 * remaining;
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** An element's paint at the bottom edge, top first: its gradient (last stop) over its background colour. */
function layerColors(element: Element): string[] {
  const style = getComputedStyle(element);
  if (style.visibility === 'hidden' || Number(style.opacity) === 0) return [];
  const layers: string[] = [];
  const image = style.backgroundImage;
  // Only a single top-to-bottom linear gradient tells us its bottom colour (its last stop); soft radial
  // glows and sideways gradients are skipped, leaving the element's own background colour.
  const singleGradient = image.startsWith('linear-gradient(') && image.split('gradient(').length === 2;
  if (singleGradient && /^linear-gradient\((rgb|to bottom,|180deg,)/.test(image)) {
    const stops = image.match(/rgba?\([^)]*\)/gi);
    if (stops?.length) layers.push(stops[stops.length - 1]);
  }
  layers.push(style.backgroundColor);
  return layers;
}

/**
 * An element's paint at the top edge, top first: the first stop of its top-to-bottom linear gradient (the
 * base layer, listed last; soft radial washes over it are skipped) over its background colour.
 */
function topLayerColors(element: Element): string[] {
  const style = getComputedStyle(element);
  if (style.visibility === 'hidden' || Number(style.opacity) === 0) return [];
  const layers: string[] = [];
  const image = style.backgroundImage;
  const start = image.lastIndexOf('linear-gradient(');
  if (start >= 0) {
    const gradient = image.slice(start + 'linear-gradient('.length);
    if (/^(rgb|to bottom,|180deg,)/.test(gradient)) {
      const firstStop = gradient.match(/rgba?\([^)]*\)/i);
      if (firstStop) layers.push(firstStop[0]);
    }
  }
  layers.push(style.backgroundColor);
  return layers;
}

function colorAt(x: number, y: number, edge: 'top' | 'bottom' = 'bottom'): string {
  const layers = document.elementsFromPoint(x, y).flatMap(edge === 'top' ? topLayerColors : layerColors);
  layers.push(getComputedStyle(document.documentElement).backgroundColor);
  return stackedColorOnWhite(layers);
}

/**
 * The colour to paint under the page, as #rrggbb. It is read at the far left and right of the bottom
 * edge, because that is the page background: cards that scroll under the bottom edge are inset from the
 * sides, so reading the middle would give a white card on a grey page. When the two sides differ (a
 * side menu over a dimmed page), the colour across most of the bottom edge wins.
 */
function currentBottomColor(): string {
  if (typeof document.elementsFromPoint !== 'function') return '#ffffff';
  const y = Math.max(0, window.innerHeight - 1);
  const width = window.innerWidth;
  const left = colorAt(1, y);
  const right = colorAt(Math.max(1, width - 2), y);
  if (left === right) return left;
  const counts = new Map<string, number>();
  for (let i = 0; i < 9; i += 1) {
    const color = colorAt(Math.round(((i + 0.5) / 9) * width), y);
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * App look: the page's top row is tinted (light blue, or navy in dark mode), so the strip behind the clock takes
 * the colour at the very top of the page, read at its left and right edges, with any open sheet's dimming on it.
 */
function currentTopColor(): string {
  if (typeof document.elementsFromPoint !== 'function') return '#ffffff';
  const left = colorAt(1, 0, 'top');
  const right = colorAt(Math.max(1, window.innerWidth - 2), 0, 'top');
  return left === right ? left : colorAt(Math.round(window.innerWidth / 2), 0, 'top');
}

function currentOverlayColor(): string | null {
  const overlays = [...document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)].filter(
    (element) => element.getClientRects().length > 0
  );
  const top = overlays[overlays.length - 1];
  return top ? overlayColorOnWhite(getComputedStyle(top).backgroundColor) : null;
}

/** Starts watching once; returns a function that stops it. */
export function startAppStatusBarSync(): () => void {
  if (!isInsideMobileApp() || typeof MutationObserver === 'undefined') return () => undefined;

  let lastSent: string | null = null;
  let lastBottom: string | null = null;
  let scheduled = false;

  const sync = () => {
    scheduled = false;
    const color = isAppLook() || isSiteLook() ? currentTopColor() : currentOverlayColor();
    if (color !== lastSent) {
      lastSent = color;
      window.ReactNativeWebView?.postMessage(JSON.stringify({ type: STATUS_BAR_MESSAGE_TYPE, color }));
    }
    const bottom = currentBottomColor();
    if (bottom !== lastBottom) {
      lastBottom = bottom;
      window.ReactNativeWebView?.postMessage(JSON.stringify({ type: BOTTOM_BAR_MESSAGE_TYPE, color: bottom }));
    }
  };

  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(sync);
  };

  const resend = () => {
    lastSent = null;
    lastBottom = null;
    scheduled = false;
    sync();
  };

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
  // Dark mode and language are switched on the <html> element itself, outside <body>.
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'dir'] });
  // Scrolling and turning the phone change what sits at the bottom edge; animations settle after a moment.
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule);
  document.addEventListener('transitionend', schedule, true);
  document.addEventListener('animationend', schedule, true);
  window.addEventListener(RESEND_BARS_EVENT, resend);
  window.addEventListener('pageshow', resend);
  schedule();
  return () => {
    observer.disconnect();
    window.removeEventListener('scroll', schedule, { capture: true });
    window.removeEventListener('resize', schedule);
    document.removeEventListener('transitionend', schedule, true);
    document.removeEventListener('animationend', schedule, true);
    window.removeEventListener(RESEND_BARS_EVENT, resend);
    window.removeEventListener('pageshow', resend);
  };
}
