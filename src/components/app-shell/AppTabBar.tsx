import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Calendar, LayoutGrid, Menu } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { APP_DIAL_SMALL } from './app-art-data';
import './app-look.css';

export const APP_MENU_PATH = '/patient/menu';

type TabId = 'home' | 'appointments' | 'ai' | 'menu';

const TAB_PATHS: Record<TabId, string> = {
  home: '/patient/dashboard',
  appointments: '/patient/appointments',
  ai: '/patient/ai-chat',
  menu: APP_MENU_PATH,
};

/** Which tab a page belongs to. Pages opened from Menu (Medications, Lab results, Settings...) keep Menu lit. */
export function appTabForPath(pathname: string): TabId | null {
  if (pathname === '/patient/dashboard') return 'home';
  if (pathname.startsWith('/patient/appointments')) return 'appointments';
  if (pathname.startsWith('/patient/ai-chat')) return 'ai';
  if (pathname.startsWith('/patient/notifications') || pathname.startsWith('/patient/profile')) return null;
  return 'menu';
}

const BAR_HEIGHT = 64;

/**
 * The bar's outline as one exact path: a pill whose end curves in around the round Menu button (the "socket"),
 * with softly rounded tips. One path draws the glass, its rim and its shadow, and clips the blur, so all four
 * always line up on every phone width.
 */
function barOutline(width: number, mirror: boolean): string {
  const h = BAR_HEIGHT;
  const r = h / 2;
  const corner = 14;
  const socket = 38;
  const tip = 5;
  const w = Math.max(width, 160);
  // centre of the corner arc and of the socket (the Menu button sits 28px past the bar's end)
  const ax = w - corner;
  const ay = corner;
  const sx = w + 28;
  const sy = r;
  // the small circle that rounds the tip: it touches the corner arc from inside and the socket from outside
  const ra = corner - tip;
  const rs = socket + tip;
  const d = Math.hypot(sx - ax, sy - ay);
  const along = (ra * ra - rs * rs + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, ra * ra - along * along));
  const ux = (sx - ax) / d;
  const uy = (sy - ay) / d;
  const fx = ax + along * ux + off * uy;
  const fy = ay + along * uy - off * ux;
  const tax = ax + ((fx - ax) * corner) / ra;
  const tay = ay + ((fy - ay) * corner) / ra;
  const tsx = sx + ((fx - sx) * socket) / rs;
  const tsy = sy + ((fy - sy) * socket) / rs;
  const x = (value: number) => (mirror ? w - value : value).toFixed(2);
  const y = (value: number) => value.toFixed(2);
  const cw = mirror ? 0 : 1;
  const ccw = mirror ? 1 : 0;
  return [
    `M${x(r)} 0`,
    `L${x(ax)} 0`,
    `A${corner} ${corner} 0 0 ${cw} ${x(tax)} ${y(tay)}`,
    `A${tip} ${tip} 0 0 ${cw} ${x(tsx)} ${y(tsy)}`,
    `A${socket} ${socket} 0 0 ${ccw} ${x(tsx)} ${y(h - tsy)}`,
    `A${tip} ${tip} 0 0 ${cw} ${x(tax)} ${y(h - tay)}`,
    `A${corner} ${corner} 0 0 ${cw} ${x(ax)} ${h}`,
    `L${x(r)} ${h}`,
    `A${r} ${r} 0 0 ${cw} ${x(r)} 0`,
    'Z',
  ].join('');
}

interface AppTabBarProps {
  dark?: boolean;
}

/**
 * The app's bottom navigation bar (rezhina's picks, Dec 2026): a frosted glass bar with Home, Appointments and
 * Ask CeenAI, and Menu on its own round button set into the end of the bar with the CeenAiX logo orbit line.
 * The open tab shows its name beside its icon inside a light blue highlight. Hold and slide moves the highlight
 * with the finger; letting go opens that tab. Pressing the tab you are already on does nothing.
 */
export function AppTabBar({ dark = false }: AppTabBarProps) {
  const { t, i18n } = useTranslation('common');
  const navigate = useNavigate();
  const location = useLocation();
  const active = appTabForPath(location.pathname);
  // The press handlers finish a moment after the page has changed, so they read the open tab from here, never from
  // the value they were created with (that stale value once put the highlight back on the tab just left).
  const activeRef = useRef(active);
  activeRef.current = active;
  /** True only on the tab's own first page: there a repeat press does nothing. Deeper pages go back to it. */
  const onTabRoot = active !== null && location.pathname === TAB_PATHS[active];
  const onTabRootRef = useRef(onTabRoot);
  onTabRootRef.current = onTabRoot;

  const wrapRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [navWidth, setNavWidth] = useState(0);
  const isRtl = i18n.dir() === 'rtl';
  const outline = useMemo(() => (navWidth > 0 ? barOutline(navWidth, isRtl) : ''), [navWidth, isRtl]);
  const lensRef = useRef<HTMLElement>(null);
  const lastLens = useRef<{ x: number; w: number } | null>(null);
  const drag = useRef<{
    id: number;
    x0: number;
    moved: boolean;
    same: boolean;
    hot: HTMLElement | null;
    lens: { x: number; w: number } | null;
  } | null>(null);
  /** Where each tab sat last time, so the icons slide to their new places when a name opens or closes. */
  const lastTabX = useRef<number[] | null>(null);

  const placeLens = useCallback(() => {
    const nav = navRef.current;
    const lens = lensRef.current;
    if (!nav || !lens) return;
    const on = nav.querySelector<HTMLElement>('.cxb-tab.on');
    if (!on) {
      lens.style.opacity = '0';
      lastLens.current = null;
      return;
    }
    const to = { x: on.offsetLeft, w: on.offsetWidth };
    const from = lastLens.current;
    if (from && (from.x !== to.x || from.w !== to.w)) {
      lens.style.transition = 'none';
      lens.style.left = `${from.x}px`;
      lens.style.width = `${from.w}px`;
      void lens.offsetWidth;
      lens.style.transition = '';
      nav.classList.add('moving');
      window.setTimeout(() => nav.classList.remove('moving'), 260);
    } else if (!from) {
      lens.style.transition = 'none';
    }
    lens.style.left = `${to.x}px`;
    lens.style.width = `${to.w}px`;
    if (!from) {
      // first showing (or coming from Menu): it fades in at its place instead of flying in from a corner
      void lens.offsetWidth;
      lens.style.transition = '';
    }
    lens.style.opacity = '1';
    lastLens.current = to;
  }, []);

  /**
   * One motion for every change of tab: the name opens, the other icons slide to their new places and the highlight
   * glides to the open tab, all together and on the same curve. (Before, the icons jumped and the highlight first
   * closed round the icon and then grew again with the name.)
   */
  const settle = useCallback(
    (withLens = true) => {
      const nav = navRef.current;
      if (!nav) return;
      const tabs = Array.from(nav.querySelectorAll<HTMLElement>('.cxb-tab'));
      const now = tabs.map((el) => el.offsetLeft);
      const before = lastTabX.current;
      const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (before && before.length === now.length && !calm) {
        tabs.forEach((el, i) => {
          const delta = before[i] - now[i];
          if (!delta) return;
          el.style.transition = 'none';
          el.style.transform = `translateX(${delta}px)`;
        });
        void nav.offsetWidth;
        tabs.forEach((el) => {
          if (!el.style.transform) return;
          el.style.transition = 'transform 0.4s cubic-bezier(0.25, 1, 0.35, 1), color 0.15s';
          el.style.transform = '';
        });
      }
      lastTabX.current = now;
      if (withLens) placeLens();
    },
    [placeLens]
  );

  /** Shows `target` as the open tab right away (its name and the highlight), before the page itself has changed. */
  const showOn = (target: TabId | null, withLens = true) => {
    wrapRef.current?.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => {
      el.classList.toggle('on', target !== null && el.dataset.tab === target);
    });
    settle(withLens);
  };

  useLayoutEffect(() => {
    settle();
  }, [settle, active, i18n.language]);

  useEffect(() => {
    const onResize = () => {
      lastLens.current = null;
      lastTabX.current = null;
      placeLens();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [placeLens]);

  // The outline is drawn for the bar's real width, so it is measured (and measured again when the phone turns).
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return undefined;
    const measure = () => setNavWidth(nav.offsetWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);

  const tabAt = (x: number): HTMLElement | null => {
    const wrap = wrapRef.current;
    if (!wrap) return null;
    const solo = wrap.querySelector<HTMLElement>('.cxb-solo');
    if (solo) {
      const r = solo.getBoundingClientRect();
      if (x >= r.left - 4 && x <= r.right + 4) return solo;
    }
    let best: HTMLElement | null = null;
    let bestDistance = Infinity;
    wrap.querySelectorAll<HTMLElement>('.cxb-tab').forEach((tab) => {
      const r = tab.getBoundingClientRect();
      const distance = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = tab;
      }
    });
    return best;
  };

  /** The finger has started to slide: the names close and the highlight (icon size) follows the finger. */
  const enterDrag = () => {
    const current = drag.current;
    if (!current) return;
    current.same = false;
    current.moved = true;
    showOn(null, false);
    navRef.current?.classList.add('drag');
  };

  const dragMove = (x: number) => {
    const wrap = wrapRef.current;
    const nav = navRef.current;
    const lens = lensRef.current;
    const current = drag.current;
    if (!wrap || !nav || !lens || !current) return;
    const hot = tabAt(x);
    wrap.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => el.classList.toggle('hot', el === hot));
    current.hot = hot;
    if (hot && hot.classList.contains('cxb-tab')) {
      const navRect = nav.getBoundingClientRect();
      const w = hot.offsetWidth;
      const left = Math.max(4, Math.min(navRect.width - w - 6, x - navRect.left - w / 2));
      lens.style.opacity = '1';
      lens.style.width = `${w}px`;
      lens.style.left = `${left}px`;
      current.lens = { x: left, w };
    } else {
      lens.style.opacity = '0';
      current.lens = null;
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const pressed = (event.target as HTMLElement).closest<HTMLElement>('[data-tab]') ?? tabAt(event.clientX);
    drag.current = { id: event.pointerId, x0: event.clientX, moved: false, same: false, hot: pressed, lens: null };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* older browsers: the bar still works by tapping */
    }
    if (!pressed) return;
    if (pressed.dataset.tab === active && onTabRoot) {
      drag.current.same = true;
      return;
    }
    // A press opens the pressed tab in the bar at once, in one motion; letting go opens its page.
    pressed.classList.add('hot');
    showOn(pressed.dataset.tab as TabId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    if (!current.moved) {
      if (Math.abs(event.clientX - current.x0) <= (current.same ? 8 : 6)) return;
      enterDrag();
    }
    dragMove(event.clientX);
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    drag.current = null;
    if (current.same) return;
    navRef.current?.classList.remove('drag');
    wrapRef.current?.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => el.classList.remove('hot'));
    // after a slide the highlight glides on from where the finger left it
    if (current.moved) lastLens.current = current.lens;
    const target = event.type === 'pointercancel' ? undefined : (current.hot?.dataset.tab as TabId | undefined);
    if (!target || (target === activeRef.current && onTabRootRef.current)) {
      showOn(activeRef.current);
      return;
    }
    if (current.moved) showOn(target);
    navigate(TAB_PATHS[target]);
    // If the page did not change after all (for example a "leave this page?" window), the bar goes back to the truth.
    window.setTimeout(() => {
      if (!drag.current && activeRef.current !== target) showOn(activeRef.current);
    }, 600);
  };

  // Keyboard and screen readers: the buttons work as plain buttons.
  const onKeyActivate = (tab: TabId) => (event: React.MouseEvent) => {
    if (event.detail !== 0) return;
    if (tab === active && onTabRoot) return;
    navigate(TAB_PATHS[tab]);
  };

  const labels: Record<TabId, string> = {
    home: t('header.home'),
    appointments: t('nav.appointments'),
    ai: t('patient.aiChat.heroBrand'),
    menu: t('nav.menu'),
  };
  const style = dark ? 'A' : 'B';
  const tab = (id: Exclude<TabId, 'menu'>, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      data-tab={id}
      data-testid={`app-tab-${id}`}
      aria-label={labels[id]}
      aria-current={active === id ? 'page' : undefined}
      onClick={onKeyActivate(id)}
      className={`cxb-tab ${active === id ? 'on' : ''}`}
    >
      {icon}
      <span className="cxb-label">{labels[id]}</span>
    </button>
  );

  return (
    <div
      ref={wrapRef}
      className="cxb-wrap"
      data-testid="app-tab-bar"
      data-hide-chatbot
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      {outline ? (
        <>
          <i className="cxb-blur" style={{ width: navWidth, clipPath: `path('${outline}')`, WebkitClipPath: `path('${outline}')` }} />
          <svg className={`cxb-skin ${style}`} width={navWidth} height={BAR_HEIGHT} viewBox={`0 0 ${navWidth} ${BAR_HEIGHT}`} aria-hidden="true">
            <defs>
              <linearGradient id="cxbFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="cxb-fill-a" />
                <stop offset="1" className="cxb-fill-b" />
              </linearGradient>
              <filter id="cxbSoft" filterUnits="userSpaceOnUse" x={-60} y={-40} width={navWidth + 120} height={BAR_HEIGHT + 130}>
                <feGaussianBlur stdDeviation="11" />
              </filter>
              <filter id="cxbTight" filterUnits="userSpaceOnUse" x={-20} y={-20} width={navWidth + 40} height={BAR_HEIGHT + 50}>
                <feGaussianBlur stdDeviation="1.4" />
              </filter>
              <mask id="cxbOutside" maskUnits="userSpaceOnUse" x={-60} y={-40} width={navWidth + 120} height={BAR_HEIGHT + 130}>
                <rect x={-60} y={-40} width={navWidth + 120} height={BAR_HEIGHT + 130} fill="#fff" />
                <path d={outline} fill="#000" />
              </mask>
              <clipPath id="cxbInside">
                <path d={outline} />
              </clipPath>
            </defs>
            <g mask="url(#cxbOutside)">
              <path d={outline} className="cxb-shade-far" filter="url(#cxbSoft)" transform="translate(0 9)" />
              <path d={outline} className="cxb-shade-near" filter="url(#cxbTight)" transform="translate(0 1.5)" />
            </g>
            <path d={outline} fill="url(#cxbFill)" />
            <g clipPath="url(#cxbInside)">
              <path d={outline} className="cxb-rim-low" fill="none" strokeWidth="5" transform="translate(0 -1.5)" />
              <path d={outline} className="cxb-rim-in" fill="none" strokeWidth="2.6" />
            </g>
            <path d={outline} className="cxb-rim-out" fill="none" strokeWidth="1" />
          </svg>
        </>
      ) : null}
      <nav ref={navRef} className={`cxb-nav ${style}`} aria-label={t('nav.menu')}>
        <i ref={lensRef} className="cxb-lens" />
        {tab('home', <LayoutGrid size={22} strokeWidth={2} aria-hidden="true" />)}
        {tab('appointments', <Calendar size={22} strokeWidth={2} aria-hidden="true" />)}
        {tab('ai', <span className="cxb-dial" aria-hidden="true" dangerouslySetInnerHTML={{ __html: APP_DIAL_SMALL }} />)}
      </nav>
      <button
        type="button"
        data-tab="menu"
        data-testid="app-tab-menu"
        aria-label={labels.menu}
        aria-current={active === 'menu' ? 'page' : undefined}
        onClick={onKeyActivate('menu')}
        className={`cxb-solo ${style} ${active === 'menu' ? 'on' : ''}`}
      >
        <Menu size={24} strokeWidth={2.1} aria-hidden="true" />
        <svg className="cxb-orbit" viewBox="0 0 80 80" aria-hidden="true">
          <defs>
            <linearGradient id="cxbOrbit" gradientUnits="userSpaceOnUse" x1="0" y1="8" x2="0" y2="67">
              {/* the line fades in softly at its far end instead of stopping with a hard edge */}
              <stop offset="0" stopColor={dark ? '#2F8FC4' : '#0A3558'} stopOpacity="0" />
              <stop offset=".3" stopColor={dark ? '#2F8FC4' : '#0A3558'} />
              <stop offset=".62" stopColor="#0078A8" />
              <stop offset="1" stopColor="#00B4CC" />
            </linearGradient>
          </defs>
          <path d="M26.5 8.3A34.5 34.5 0 0 0 20.2 66.8" fill="none" stroke="url(#cxbOrbit)" strokeWidth="2" />
          <circle cx="20.2" cy="66.8" r="3.1" fill="#00B4CC" />
          <circle cx="20.2" cy="66.8" r="5.8" fill="none" stroke="#00B4CC" strokeWidth="1" opacity=".4" />
        </svg>
      </button>
    </div>
  );
}
