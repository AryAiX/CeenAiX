import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAdminAiUsage } from '../../hooks';
import { formatLocaleDigits } from '../../lib/i18n-ui';

/**
 * QA-513: real AI chat figures (sessions, questions, replies and patients' helpful / not helpful
 * ratings). The page showed seeded example figures: uptime, response time, growth, satisfaction
 * stars, bookings, revenue, per-portal metrics, languages and topics.
 */
export const AiUsageSection = () => {
  const { t, i18n } = useTranslation();
  const usage = useAdminAiUsage();
  const d = usage.data;
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const waiting = usage.loading && !d;
  const rated = d ? d.helpful_30d + d.not_helpful_30d : 0;

  useEffect(() => {
    if (usage.error) console.error('[admin] AI usage failed to load:', usage.error);
  }, [usage.error]);

  if (usage.error && !d) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        {t('admin.portal.ai.usage.loadFailed')}
        <button type="button" onClick={() => void usage.refetch()} className="font-semibold underline">
          {t('admin.portal.doctors.list.retry')}
        </button>
      </div>
    );
  }

  const tiles = [
    { label: t('admin.portal.ai.usage.sessionsToday'), value: d?.sessions_today, caption: t('admin.portal.ai.usage.dubaiDay') },
    { label: t('admin.portal.ai.usage.sessions7d'), value: d?.sessions_7d },
    {
      label: t('admin.portal.ai.usage.sessions30d'),
      value: d?.sessions_30d,
      caption: d
        ? t('admin.portal.ai.usage.signedInGuests', { signedIn: digits(d.signed_in_30d), guests: digits(d.guest_30d) })
        : undefined,
    },
    { label: t('admin.portal.ai.usage.questions30d'), value: d?.questions_30d },
    { label: t('admin.portal.ai.usage.replies30d'), value: d?.replies_30d },
    {
      label: t('admin.portal.ai.usage.ratings30d'),
      value: d?.helpful_30d,
      valueText: d ? t('admin.portal.ai.usage.helpfulValue', { helpful: digits(d.helpful_30d), notHelpful: digits(d.not_helpful_30d) }) : undefined,
      caption:
        d && rated > 0
          ? t('admin.portal.ai.usage.helpfulShare', { percent: digits(Math.round((d.helpful_30d / rated) * 100)) })
          : t('admin.portal.ai.usage.noRatings'),
    },
  ];

  return (
    <section aria-label={t('admin.portal.ai.usage.label')} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{tile.label}</p>
          <p className="mt-2 font-['DM_Mono'] text-3xl font-bold text-slate-900">
            {waiting ? '…' : (tile.valueText ?? digits(tile.value ?? 0))}
          </p>
          {tile.caption && !waiting ? <p className="mt-1 text-xs text-slate-500">{tile.caption}</p> : null}
        </div>
      ))}
    </section>
  );
};
