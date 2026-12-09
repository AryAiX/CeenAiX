import React from 'react';
import { ChevronRight, HelpCircle, LogOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import { AppArt } from '../../components/app-shell/AppArt';
import type { AppArtName } from '../../components/app-shell/app-art-data';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { StatusPill } from '../../components/patient-ui/ui';
import { APP_LOGOUT_REQUEST_EVENT } from '../../components/PortalShell';
import { isAppLook, setAppColourBlindSafe, setAppDarkMode, useAppLook, useAppUnreadMessages } from '../../lib/app-look';
import { useAuth } from '../../lib/auth-context';
import { formatLocaleDigits } from '../../lib/i18n-ui';

interface MenuTile {
  id: string;
  label: string;
  href: string;
  art: AppArtName;
  badge?: number;
}

/**
 * App look only: the Menu page behind the bar's Menu button. Every section of the side menu is here as a picture
 * tile, except Dashboard, Appointments and AI Assistant, which are in the bar itself. Profile, language and log
 * out are here too, so nothing from the side menu is lost. Each tile opens the full page, exactly as the side
 * menu does on the website.
 */
export const PatientAppMenu: React.FC = () => {
  const { t, i18n } = useTranslation('common');
  const [cbInfoOpen, setCbInfoOpen] = React.useState(false);
  // First screen of the Menu (her notes 12-09): Profile, the eight big options and the Language row fill the
  // screen exactly, with the Language row one card gap above the bar. Dark mode, Colour-blind safe colours and
  // Log out follow below. Sizes are measured, because phones differ.
  const firstRef = React.useRef<HTMLDivElement | null>(null);
  const gridRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const first = firstRef.current;
    const grid = gridRef.current;
    const main = first?.closest('main');
    const wrap = first?.closest('.cx-app-content');
    if (!first || !grid || !main || !wrap || typeof ResizeObserver === 'undefined') return undefined;
    const fit = () => {
      const style = window.getComputedStyle(wrap);
      const room = Math.floor(main.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
      const wanted = `${Math.max(0, room)}px`;
      if (first.style.minHeight !== wanted) first.style.minHeight = wanted;
      const row = (grid.clientHeight - 3 * 12) / 4;
      const art = `${Math.floor(Math.max(48, Math.min(row - 50, 92)))}px`;
      if (grid.style.getPropertyValue('--cx-tile-art') !== art) grid.style.setProperty('--cx-tile-art', art);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(main);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const unreadMessages = useAppUnreadMessages();
  const appLook = useAppLook();

  // On the website there is no Menu page: the side menu does this job.
  if (!isAppLook()) return <Navigate to="/patient/dashboard" replace />;

  const name = profile?.full_name?.trim() || profile?.first_name?.trim() || user?.email?.split('@')[0] || '';
  const tiles: MenuTile[] = [
    { id: 'my-health', label: t('nav.myHealth'), href: '/patient/records', art: 'heart' },
    { id: 'medications', label: t('nav.medications'), href: '/patient/prescriptions', art: 'pill' },
    { id: 'lab-results', label: t('nav.labResults'), href: '/patient/lab-results', art: 'labflask' },
    { id: 'imaging', label: t('nav.imagingScans'), href: '/patient/imaging', art: 'scan' },
    { id: 'documents', label: t('nav.documents'), href: '/patient/documents', art: 'folder' },
    { id: 'messages', label: t('nav.messages'), href: '/patient/messages', art: 'chat', badge: unreadMessages },
    { id: 'insurance', label: t('nav.insurance'), href: '/patient/insurance', art: 'shield' },
    { id: 'settings', label: t('nav.settings'), href: '/patient/settings', art: 'gear' },
  ];

  return (
    <div data-testid="app-menu-page">
      <div ref={firstRef} className="cx-menu-first flex flex-col">
      <h1 className="sr-only">{t('nav.menu')}</h1>
      <button
        type="button"
        onClick={() => navigate('/patient/profile')}
        data-testid="app-menu-profile"
        className="cx-menu-card flex min-h-[68px] w-full items-center gap-3.5 rounded-[20px] bg-white px-4 py-2.5 text-start"
      >
        {/* the same round blue initial as beside the greeting on Home */}
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[linear-gradient(145deg,#00B4CC,#005B8E)] text-lg font-bold text-white shadow-[0_0_0_2px_#fff,0_0_0_3.5px_#CDE7F1,0_6px_12px_-6px_rgba(0,120,168,0.55)]">
          {(name.trim()[0] ?? '?').toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <b className="block truncate text-base font-bold leading-snug text-slate-900">{name}</b>
          <span className="block text-[13px] text-slate-500">{t('nav.profile')}</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 rtl:rotate-180" aria-hidden="true" />
      </button>

      <nav ref={gridRef} aria-label={t('nav.menu')} className="cx-menu-grid mt-3 grid grid-cols-2 gap-3">
        {tiles.map((tile) => (
          <button
            key={tile.id}
            type="button"
            onClick={() => navigate(tile.href)}
            data-testid={`app-menu-${tile.id}`}
            className="cx-menu-tile relative flex flex-col items-center justify-center gap-1.5 rounded-[20px] bg-white px-1.5 py-2.5 text-center"
          >
            {/* One box only: the picture stands straight on the tile, above the name (her note 12-09: no box inside a box). */}
            <span className="cx-menu-well grid h-[var(--cx-tile-art,64px)] w-[var(--cx-tile-art,64px)] shrink-0 place-items-center">
              <AppArt name={tile.art} size={64} />
            </span>
            <span className="block min-w-0 text-base font-semibold leading-5 text-slate-900">{tile.label}</span>
            {tile.badge && tile.badge > 0 ? (
              <span className="absolute end-2.5 top-2.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1.5 text-xs font-bold text-white shadow-[0_0_0_2px_#fff]">
                {formatLocaleDigits(tile.badge, i18n.language)}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      <div className="cx-menu-card mt-3 flex min-h-[50px] items-center justify-between gap-3 rounded-[20px] bg-white px-4">
        <span className="text-sm font-semibold text-slate-800">{t('nav.language')}</span>
        <LanguageSwitcher size="menu" />
      </div>
      </div>

      <div className="cx-menu-card cx-menu-settings mt-3 rounded-[20px] bg-white px-4">
        {/* Dark mode is one tap away here; the same switch is also in Settings > Language & accessibility. */}
        <div className="flex min-h-[48px] items-center justify-between gap-3">
          <span className="text-sm font-semibold text-slate-800">{t('patient.settings.darkMode')}</span>
          <button
            type="button"
            role="switch"
            aria-checked={appLook.dark}
            aria-label={t('patient.settings.darkMode')}
            data-testid="app-menu-dark-switch"
            onClick={() => setAppDarkMode(!appLook.dark)}
            className={`relative h-7 w-12 shrink-0 rounded-full transition ${appLook.dark ? 'bg-[#0A6A96]' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${appLook.dark ? 'start-6' : 'start-1'}`} />
          </button>
        </div>
        {/* Colour-blind safe colours sits with Dark mode, so both look settings are found in one place. */}
        {/* Colour-blind safe colours sits with Dark mode. The question button opens a small box that says what the
            setting does, with a sample of the three status colours. */}
        <div className="relative flex min-h-[48px] items-center justify-between gap-3 border-t border-slate-100">
          <span className="flex min-w-0 items-center gap-0.5">
            <span className="text-sm font-semibold text-slate-800">{t('patient.settings.colourBlindSafe')}</span>
            <button
              type="button"
              aria-label={t('home.landing.features.learnMore')}
              aria-expanded={cbInfoOpen}
              data-testid="app-menu-cb-info"
              onClick={() => setCbInfoOpen((open) => !open)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-500 active:bg-slate-900/5"
            >
              <HelpCircle className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={appLook.colourBlind}
            aria-label={t('patient.settings.colourBlindSafe')}
            data-testid="app-menu-cb-switch"
            onClick={() => setAppColourBlindSafe(!appLook.colourBlind)}
            className={`relative h-7 w-12 shrink-0 rounded-full transition ${appLook.colourBlind ? 'bg-[#0A6A96]' : 'bg-slate-300'}`}
          >
            <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition ${appLook.colourBlind ? 'start-6' : 'start-1'}`} />
          </button>
          {cbInfoOpen ? (
            <>
              <button
                type="button"
                aria-label={t('shared.close')}
                tabIndex={-1}
                onClick={() => setCbInfoOpen(false)}
                className="fixed inset-0 z-40 cursor-default"
              />
              <div
                role="dialog"
                aria-label={t('patient.settings.colourBlindSafe')}
                data-testid="app-menu-cb-popup"
                className="cx-menu-pop absolute inset-x-0 bottom-[calc(100%-4px)] z-50 rounded-[16px] border border-slate-200 bg-white p-3.5 shadow-[0_2px_4px_rgba(15,23,42,0.06),0_16px_32px_-12px_rgba(15,23,42,0.35)]"
              >
                <p className="text-sm leading-snug text-slate-600">{t('patient.settings.colourBlindSafeBody')}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5" aria-hidden="true">
                  <StatusPill tone="green">{t('shared.appointmentStatus.confirmed')}</StatusPill>
                  <StatusPill tone="amber">{t('shared.labOrderItemStatus.pending')}</StatusPill>
                  <StatusPill tone="red">{t('shared.appointmentStatus.cancelled')}</StatusPill>
                </div>
              </div>
            </>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(APP_LOGOUT_REQUEST_EVENT))}
          data-testid="app-menu-logout"
          className="flex min-h-[48px] w-full items-center gap-3 border-t border-slate-100 text-start text-sm font-semibold text-slate-800"
        >
          <LogOut className="h-5 w-5 shrink-0 text-slate-500 rtl:rotate-180" aria-hidden="true" />
          <span>{t('nav.logOut')}</span>
        </button>
      </div>
    </div>
  );
};
