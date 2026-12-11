import { useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { isInsideMobileApp } from './save-file';

/**
 * App look (rezhina, Dec 2026): the dedicated iPhone app design (bottom navigation bar, Menu page, page name on
 * top, dark mode, colour-blind safe colours). It shows ONLY inside the phone app shell; the website, on phones
 * and desktops, stays exactly as it is.
 */
const FORCE_KEY = 'ceenaix.appLook';
/** Website look: the app's styles (colours, depth, outline icons, dark mode, colour-blind safe colours) on the
 *  website's own layout. No bottom bar, no Menu page, the side menu stays. */
const SITE_KEY = 'ceenaix.siteLook';
const DARK_KEY = 'ceenaix.app.darkMode';
const COLOUR_BLIND_KEY = 'ceenaix.app.colourBlindSafe';

const read = (key: string): boolean => {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};

/** True inside the phone app. (The preview build can also switch it on to show the app look in a browser.) */
export function isAppLook(): boolean {
  if (typeof window === 'undefined') return false;
  return isInsideMobileApp() || read(FORCE_KEY);
}

/** True on the website when it wears the app's styles (its own layout stays). Never true inside the phone app. */
export function isSiteLook(): boolean {
  if (typeof window === 'undefined') return false;
  return !isAppLook() && read(SITE_KEY);
}

export interface AppLookState {
  /** inside the phone app: bottom bar, Menu page, page name on top */
  app: boolean;
  /** the website wearing the app's styles */
  site: boolean;
  /** app or site: everything the two share (icons, depth, dark mode, colour-blind safe colours) */
  look: boolean;
  dark: boolean;
  colourBlind: boolean;
}

let state: AppLookState = { app: false, site: false, look: false, dark: false, colourBlind: false };
const listeners = new Set<() => void>();

function apply(): void {
  const root = document.documentElement;
  root.classList.toggle('cx-app', state.app);
  root.classList.toggle('cx-site', state.site);
  root.classList.toggle('cx-look', state.look);
  root.classList.toggle('cx-dark', state.look && state.dark);
  root.classList.toggle('cx-cb', state.look && state.colourBlind);
}

/** Reads the saved choices and marks the page. Call once at start-up. */
export function startAppLook(): void {
  if (typeof window === 'undefined') return;
  const app = isAppLook();
  const site = !app && read(SITE_KEY);
  const look = app || site;
  state = { app, site, look, dark: look && read(DARK_KEY), colourBlind: look && read(COLOUR_BLIND_KEY) };
  apply();
  listeners.forEach((listener) => listener());
}

function save(key: string, on: boolean, next: AppLookState): void {
  try {
    window.localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* the choice still applies until the app closes */
  }
  state = next;
  apply();
  listeners.forEach((listener) => listener());
}

/** Dark mode: remembered on this phone only, never saved to the account. Light is the default. */
export const setAppDarkMode = (on: boolean) => save(DARK_KEY, on, { ...state, dark: on });
/** Colour-blind safe colours: status colours only (green to blue with a tick, amber to orange with a clock). */
export const setAppColourBlindSafe = (on: boolean) => save(COLOUR_BLIND_KEY, on, { ...state, colourBlind: on });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const getSnapshot = () => state;

export function useAppLook(): AppLookState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Unread messages count, shared by the shell (which loads it) with the Menu page and the bar. */
let unreadMessages = 0;
const unreadListeners = new Set<() => void>();
export function setAppUnreadMessages(count: number): void {
  if (count === unreadMessages) return;
  unreadMessages = count;
  unreadListeners.forEach((listener) => listener());
}
export function useAppUnreadMessages(): number {
  return useSyncExternalStore(
    (listener) => {
      unreadListeners.add(listener);
      return () => unreadListeners.delete(listener);
    },
    () => unreadMessages,
    () => unreadMessages,
  );
}

/**
 * One icon style for patients (rezhina 12-11): the patient pages use the app's plain outline icons, its drawn
 * pictures and its AI dial on the website too (phone and computer). Other portals keep their own icons.
 */
export function usePatientAppIcons(): boolean {
  const look = useAppLook();
  const { pathname } = useLocation();
  return look.look || pathname.startsWith('/patient');
}
