import { useEffect, useMemo, useRef, useState } from 'react';
import type { AdminSystemHealthPayload, ServiceHealthSnapshot } from '../../types';

/**
 * QA-628 (backlog B-A06; Q10, Parnia 24 Dec 2026): the platform monitor checks every service each
 * 5 minutes. A service without a check in the last 15 minutes is "Unknown", never green.
 */
export const SERVICE_CHECK_FRESH_MS = 15 * 60 * 1000;
const CLOCK_TICK_MS = 60 * 1000;
const RELOAD_MS = 5 * 60 * 1000;

/**
 * The monitor's own checks, `elapsedMs` after the page loaded them. The age comes from the
 * database's clock plus the time passed here, so a wrong clock on this computer changes nothing.
 * Rows without `monitored` are the old seeded examples (QA-518) and are left out.
 */
export const currentServiceHealth = (
  payload: AdminSystemHealthPayload | null,
  elapsedMs: number
): AdminSystemHealthPayload | null => {
  if (!payload) return null;
  const loadedAt = Date.parse(payload.generatedAt);
  const current = (rows: ServiceHealthSnapshot[] | undefined): ServiceHealthSnapshot[] =>
    (rows ?? [])
      .filter((row) => row.monitored === true)
      .map((row) => {
        const age = row.observed_at ? loadedAt - Date.parse(row.observed_at) + elapsedMs : Number.NaN;
        if (age <= SERVICE_CHECK_FRESH_MS) return row;
        return {
          ...row,
          status: 'unknown',
          latency_ms: null,
          reason_code: row.observed_at ? 'no_recent_check' : 'never_checked',
        };
      });
  return {
    ...payload,
    services: current(payload.services),
    integrations: current(payload.integrations),
    aiServices: current(payload.aiServices),
  };
};

/** Keeps an open page honest: checks age while it stays open, and new ones load every 5 minutes. */
export const useCurrentServiceHealth = (
  payload: AdminSystemHealthPayload | null,
  reload: () => void
): AdminSystemHealthPayload | null => {
  const [now, setNow] = useState(() => Date.now());
  const received = useRef({ payload, at: now });
  if (received.current.payload !== payload) received.current = { payload, at: Date.now() };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    const loader = window.setInterval(() => reloadRef.current(), RELOAD_MS);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(loader);
    };
  }, []);

  const elapsed = Math.max(0, now - received.current.at);
  return useMemo(() => currentServiceHealth(payload, elapsed), [payload, elapsed]);
};

export const allServices = (health: AdminSystemHealthPayload | null): ServiceHealthSnapshot[] => [
  ...(health?.services ?? []),
  ...(health?.aiServices ?? []),
  ...(health?.integrations ?? []),
];

/** Slow or down. "Unknown" and "Not set up" are not a warning. */
export const troubledCount = (rows: ServiceHealthSnapshot[]) =>
  rows.filter((row) => row.status === 'down' || row.status === 'degraded').length;

export const isNotSetUp = (row: ServiceHealthSnapshot) => row.reason_code === 'not_configured';

/** No service has a check from the last 15 minutes: the monitor itself is not running. */
export const monitorIsSilent = (rows: ServiceHealthSnapshot[]) =>
  rows.length > 0 &&
  rows.every((row) => row.reason_code === 'never_checked' || row.reason_code === 'no_recent_check');

export const PORTALS = ['patient', 'doctor', 'clinic', 'pharmacy', 'lab', 'insurance'] as const;
export type PortalKey = (typeof PORTALS)[number];
export type PortalState = 'working' | 'partly' | 'slow' | 'down' | 'unknown';

/** Every portal is one web app and needs these three to open at all. */
const PORTAL_ESSENTIALS = ['web_app', 'database', 'sign_in'];
/** What else a portal uses; a problem there affects a part of it. */
const PORTAL_PARTS: Record<PortalKey, string[]> = {
  patient: ['file_storage', 'live_updates', 'ai_assistant', 'video_visits'],
  doctor: ['file_storage', 'ai_assistant', 'ai_speech', 'video_visits'],
  clinic: ['nabidh'],
  pharmacy: ['file_storage', 'live_updates'],
  lab: [],
  insurance: [],
};

/**
 * QA-629 (backlog B-A08): a portal's status worked out from the monitor's checks. It is "working"
 * only when every service it needs was checked in the last 15 minutes and answered; a part that is
 * not set up in this environment doesn't count against it.
 */
export const portalStatus = (
  portal: PortalKey,
  services: ServiceHealthSnapshot[]
): { state: PortalState; affected: ServiceHealthSnapshot[] } => {
  const find = (key: string) => services.find((row) => row.service_key === key);
  const essentials = PORTAL_ESSENTIALS.map(find);
  const present = essentials.filter((row): row is ServiceHealthSnapshot => row !== undefined);
  const notHealthy = present.filter((row) => row.status !== 'healthy');

  if (present.some((row) => row.status === 'down')) {
    return { state: 'down', affected: present.filter((row) => row.status === 'down') };
  }
  if (present.length < essentials.length || present.some((row) => row.status === 'unknown')) {
    return { state: 'unknown', affected: present.filter((row) => row.status === 'unknown') };
  }
  const parts = PORTAL_PARTS[portal]
    .map(find)
    .filter((row): row is ServiceHealthSnapshot => row !== undefined && row.status !== 'healthy' && !isNotSetUp(row));
  if (parts.some((row) => row.status !== 'degraded')) return { state: 'partly', affected: [...notHealthy, ...parts] };
  if (notHealthy.length > 0 || parts.length > 0) return { state: 'slow', affected: [...notHealthy, ...parts] };
  return { state: 'working', affected: [] };
};
