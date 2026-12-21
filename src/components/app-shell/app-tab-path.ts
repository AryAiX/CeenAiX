// Which bottom-bar tab a patient page belongs to (moved out of AppTabBar.tsx so that file exports
// only components, QA-535).

export type TabId = 'home' | 'appointments' | 'ai' | 'menu';

/**
 * Which tab a page belongs to, so one tab is always lit (Parnia's review #15). Pages opened from Menu (Medications,
 * Lab results, Settings...) keep Menu lit. Notifications and Profile open from the top row of any page, so they keep
 * the tab you came from lit (Home when opened straight away).
 */
let lastRootTab: TabId = 'home';
export function appTabForPath(pathname: string): TabId {
  let tab: TabId;
  if (pathname === '/patient/dashboard') tab = 'home';
  else if (pathname.startsWith('/patient/appointments')) tab = 'appointments';
  else if (pathname.startsWith('/patient/ai-chat')) tab = 'ai';
  else if (pathname.startsWith('/patient/notifications') || pathname.startsWith('/patient/profile')) return lastRootTab;
  else tab = 'menu';
  lastRootTab = tab;
  return tab;
}
