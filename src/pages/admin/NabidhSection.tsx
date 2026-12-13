import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminNabidhList } from '../../hooks';
import type { AdminNabidhRow } from '../../hooks';
import { clinicDateKey, clinicTodayKey, formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days from today (Dubai) to a YYYY-MM-DD date; negative when it has passed. */
const daysUntil = (dateKey: string) =>
  Math.round((Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${clinicTodayKey()}T00:00:00Z`)) / DAY_MS);

/**
 * QA-519: real NABIDH records for every clinic (submissions and settings) and lab (events):
 * waiting, blocked, failed, sent today, credentials expiry. No patient details or error texts.
 * The page showed seeded service checks ("NABIDH Gateway degraded, eight bundles pending retry").
 */
export const NabidhSection = () => {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const list = useAdminNabidhList(debouncedSearch);
  const left = list.total - list.rows.length;
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const waiting = list.loading && list.rows.length === 0;
  const when = (value: string) => `${formatClinicDate(value, i18n.language)} · ${formatClinicTime(value, i18n.language)}`;

  const expiry = (row: AdminNabidhRow) => {
    if (row.kind !== 'clinic' || !row.credentials_expiry) return null;
    const key = clinicDateKey(row.credentials_expiry);
    const days = daysUntil(row.credentials_expiry);
    const tone = days < 0 ? 'text-rose-700' : days <= 30 ? 'text-amber-700' : 'text-slate-700';
    const label = days < 0 ? 'expired' : days <= 30 ? 'expiresSoon' : 'expires';
    return (
      <p className={`text-xs font-semibold ${tone}`}>
        {t(`admin.portal.nabidh.card.${label}`, { date: formatClinicDate(key, i18n.language) })}
      </p>
    );
  };

  const figures = (row: AdminNabidhRow) =>
    row.kind === 'clinic'
      ? [
          { key: 'waiting', value: row.queued },
          { key: 'blocked', value: row.blocked, alert: row.blocked > 0 },
          { key: 'failed', value: row.failed, alert: row.failed > 0 },
          { key: 'sentToday', value: row.sent_today },
          { key: 'accepted', value: row.accepted },
        ]
      : [
          { key: 'waiting', value: row.pending },
          { key: 'failed', value: row.failed, alert: row.failed > 0 },
          { key: 'sentToday', value: row.sent_today },
        ];

  const tiles = [
    {
      label: t('admin.portal.nabidh.tiles.clinicsSending'),
      value: t('admin.portal.nabidh.tiles.ofClinics', {
        enabled: digits(list.totals.clinics_enabled),
        clinics: digits(list.totals.clinics),
      }),
    },
    { label: t('admin.portal.nabidh.tiles.waiting'), value: digits(list.totals.queued + list.totals.pending) },
    { label: t('admin.portal.nabidh.tiles.blocked'), value: digits(list.totals.blocked) },
    { label: t('admin.portal.nabidh.tiles.failed'), value: digits(list.totals.failed) },
    { label: t('admin.portal.nabidh.tiles.sentToday'), value: digits(list.totals.sent_today) },
  ];

  return (
    <section aria-label={t('admin.portal.nabidh.title')} className="space-y-4">
      {list.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {t('admin.portal.nabidh.loadFailed')}
          <button type="button" onClick={list.refetch} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{tile.label}</p>
              <p className="mt-2 font-['DM_Mono'] text-2xl font-bold text-slate-900">{waiting ? '…' : tile.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t('admin.portal.nabidh.listTitle')}</h2>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.nabidh.searchLabel')}
            placeholder={t('admin.portal.nabidh.searchPlaceholder')}
            className="w-full max-w-xs rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
        </div>
        <ul className="grid gap-4 lg:grid-cols-2">
          {list.rows.map((row) => (
            <li key={`${row.kind}-${row.id}`} className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-100">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-900">{row.name}</h3>
                  <p className="text-xs text-slate-500">{t(`admin.portal.nabidh.kind.${row.kind}`)}</p>
                </div>
                {row.kind === 'clinic' ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${
                      row.enabled ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'
                    }`}
                  >
                    {t(row.enabled ? 'admin.portal.nabidh.card.sendingOn' : 'admin.portal.nabidh.card.sendingOff')}
                  </span>
                ) : null}
              </div>
              <div className="mt-1">{expiry(row)}</div>
              <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                {figures(row).map((figure) => (
                  <div key={figure.key}>
                    <dt className="text-xs text-slate-500">{t(`admin.portal.nabidh.card.${figure.key}`)}</dt>
                    <dd className={`font-semibold ${figure.alert ? 'text-rose-700' : 'text-slate-900'}`}>{digits(figure.value)}</dd>
                  </div>
                ))}
              </dl>
              {row.last_failed_at ? (
                <p className="mt-2 text-xs text-slate-500">{t('admin.portal.nabidh.card.lastFailed', { when: when(row.last_failed_at) })}</p>
              ) : null}
            </li>
          ))}
        </ul>
        {!list.loading && !list.error && list.rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {debouncedSearch.trim() ? t('admin.portal.nabidh.noMatch') : t('admin.portal.nabidh.empty')}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>
            {waiting
              ? t('admin.portal.nabidh.loading')
              : list.error
                ? null
                : t('admin.portal.nabidh.showing', { shown: list.rows.length, count: list.total })}
          </span>
          {left > 0 ? (
            <button
              type="button"
              onClick={list.loadMore}
              disabled={list.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.loadingMore
                ? t('admin.portal.doctors.list.loadingMore')
                : t('admin.portal.doctors.list.showMore', { count: left })}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
};
