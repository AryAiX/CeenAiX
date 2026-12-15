import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminInsurerList } from '../../hooks';
import { formatLocaleCurrency, formatLocaleDigits } from '../../lib/i18n-ui';

const STATUS_TONE: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  suspended: 'bg-rose-50 text-rose-700 ring-rose-200',
  archived: 'bg-slate-100 text-slate-600 ring-slate-200',
};

/**
 * QA-508: real insurers (insurance organizations) with figures from the insurance portal's
 * tables: active members, claims today (Dubai day) and their value, pending claims and open
 * fraud alerts. The page showed seeded example insurers with made-up members, claims, API
 * health and revenue.
 */
export const InsurersSection = () => {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const list = useAdminInsurerList(debouncedSearch);
  const left = list.total - list.rows.length;
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const aed = (value: number) => formatLocaleCurrency(value, i18n.language);
  const waiting = list.loading && list.rows.length === 0;

  const tiles = [
    { label: t('admin.portal.insurers.tiles.insurers'), value: digits(list.totals.insurers) },
    { label: t('admin.portal.insurers.tiles.members'), value: digits(list.totals.active_members) },
    {
      label: t('admin.portal.insurers.tiles.claimsToday'),
      value: digits(list.totals.claims_today),
      caption: t('admin.portal.insurers.tiles.claimsTodayValue', { value: aed(list.totals.claims_today_aed) }),
    },
    { label: t('admin.portal.insurers.tiles.fraud'), value: digits(list.totals.open_fraud_alerts) },
  ];

  return (
    <section aria-label={t('admin.portal.insurers.title')} className="space-y-4">
      {list.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {t('admin.portal.insurers.loadFailed')}
          <button type="button" onClick={list.refetch} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{tile.label}</p>
              <p className="mt-2 font-['DM_Mono'] text-3xl font-bold text-slate-900">{waiting ? '…' : tile.value}</p>
              {tile.caption && !waiting ? <p className="mt-1 text-xs text-slate-500">{tile.caption}</p> : null}
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t('admin.portal.insurers.title')}</h2>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('admin.portal.insurers.searchLabel')}
            placeholder={t('admin.portal.insurers.searchPlaceholder')}
            className="w-full max-w-xs rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
        </div>
        <ul className="grid gap-4 lg:grid-cols-2">
          {list.rows.map((insurer) => (
            <li key={insurer.organization_id} className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-100">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-900">{insurer.name}</h3>
                  {insurer.city ? <p className="text-xs text-slate-500">{insurer.city}</p> : null}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${STATUS_TONE[insurer.status] ?? STATUS_TONE.archived}`}>
                  {t(`admin.portal.orgs.status.${insurer.status}`, { defaultValue: insurer.status })}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">{t('admin.portal.insurers.card.members')}</dt>
                  <dd className="font-semibold text-slate-900">{digits(insurer.active_members)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{t('admin.portal.insurers.card.claimsToday')}</dt>
                  <dd className="font-semibold text-slate-900">
                    {digits(insurer.claims_today)} · {aed(Number(insurer.claims_today_aed))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{t('admin.portal.insurers.card.pending')}</dt>
                  <dd className="font-semibold text-slate-900">{digits(insurer.claims_pending)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{t('admin.portal.insurers.card.fraud')}</dt>
                  <dd className={`font-semibold ${insurer.open_fraud_alerts > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                    {digits(insurer.open_fraud_alerts)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        {!list.loading && !list.error && list.rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {debouncedSearch.trim() ? t('admin.portal.insurers.noMatch') : t('admin.portal.insurers.empty')}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>
            {waiting
              ? t('admin.portal.insurers.loading')
              : list.error
                ? null
                : t('admin.portal.insurers.showing', { shown: list.rows.length, count: list.total })}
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
