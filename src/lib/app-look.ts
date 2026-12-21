import { useSyncExternalStore } from 'react';
import { isInsideMobileApp } from './save-file';

/**
 * Two looks on one branch (rezhina, 14 Dec 2026):
 * - Inside the phone app (the Expo shell): the dedicated app design (bottom navigation bar, Menu page, page name on
 *   top), from the app-design branch.
 * - The website, on computers AND in a phone's browser: the design-principles look. The patient website wears the
 *   app's styles (colours, depth, outline icons, dark mode, colour-blind safe colours) on its own layout: top bar
 *   and side menu stay, no bottom bar.
 * Code that differs between the two checks `useAppLook().app` (true only inside the phone app).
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

/**
 * True when the dedicated app layout shows: only inside the phone app. A phone's browser gets the website.
 * (The preview build can also switch it on with ceenaix.appLook = 1 to show the app look in a browser.)
 */
export function isAppLook(): boolean {
  if (typeof window === 'undefined') return false;
  return isInsideMobileApp() || read(FORCE_KEY);
}

/**
 * True on the patient website: it wears the app's styles on its own layout. Always on (rezhina 12-10); the preview
 * build can turn it off with ceenaix.siteLook = 0 to show the website as it was. Only the patient portal uses it:
 * the shell switches it on while a patient page is showing (see setPatientPortal).
 */
const siteWanted = (): boolean => {
  try {
    return window.localStorage.getItem(SITE_KEY) !== '0';
  } catch {
    return true;
  }
};
let patientPortal = false;
export function isSiteLook(): boolean {
  if (typeof window === 'undefined') return false;
  return !isAppLook() && patientPortal && siteWanted();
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
  const site = isSiteLook();
  const look = app || site;
  state = { app, site, look, dark: look && read(DARK_KEY), colourBlind: look && read(COLOUR_BLIND_KEY) };
  apply();
  listeners.forEach((listener) => listener());
}

/** The shell calls this when a patient page shows (true) or another portal or a public page shows (false). */
export function setPatientPortal(on: boolean): void {
  if (patientPortal === on) return;
  patientPortal = on;
  startAppLook();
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
