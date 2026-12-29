import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '../../hooks/use-query';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { supabase } from '../../lib/supabase';

interface PublishedCard {
  model: string;
  processing: 'regional' | 'data_zone' | 'global';
  abuse_monitoring: 'standard' | 'modified';
  other_provider: 'none' | 'openai';
  confirmed_by: string;
  confirmed_at: string;
}

/** null = not published yet, which is not a failure. An unreadable answer is one. */
const fetchModelCard = async (): Promise<PublishedCard | null> => {
  const { data, error } = await supabase.rpc('admin_ai_model_card');
  if (error) throw error;
  const card = data as ({ published?: boolean } & PublishedCard) | null;
  if (typeof card?.published !== 'boolean') throw new Error('No model card answer.');
  return card.published ? card : null;
};

const M = 'admin.portal.ai.modelCard';

/**
 * QA-645 (Q7, B-A03): which AI model CeenAiX uses, for what, and what Microsoft does with the data.
 * The model, region, monitoring and other provider are never written in the app (QA-514 removed
 * made-up ones): they come from the row that Tooraj confirms, and nothing shows before that.
 */
export const AiModelCard = () => {
  const { t, i18n } = useTranslation();
  const { data: card, error, refetch } = useQuery(fetchModelCard, []);

  useEffect(() => {
    if (error) console.error('[admin] AI model card failed to load:', error);
  }, [error]);

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        {t(`${M}.loadFailed`)}
        <button type="button" onClick={() => void refetch()} className="font-semibold underline">
          {t('admin.portal.doctors.list.retry')}
        </button>
      </div>
    );
  }
  if (!card) return null;

  const facts = [
    ['model', <bdi key="model">{card.model}</bdi>],
    ['speech', t(`${M}.speechValue`)],
    ['processing', t(`${M}.processingValue.${card.processing}`)],
    ['keeping', t(`${M}.keepingValue.${card.abuse_monitoring}`)],
    ['training', t(`${M}.trainingValue`)],
    ['otherProvider', t(`${M}.otherProviderValue.${card.other_provider}`)],
  ] as const;

  return (
    <section aria-labelledby="ai-model-card-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 id="ai-model-card-title" className="text-lg font-bold text-slate-900">
        {t(`${M}.title`)}
      </h2>
      <dl className="mt-4 grid gap-x-8 gap-y-4 md:grid-cols-2">
        {facts.map(([key, value]) => (
          <div key={key}>
            <dt className="text-sm font-semibold text-slate-900">{t(`${M}.${key}`)}</dt>
            <dd className="mt-0.5 text-sm text-slate-600">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 grid gap-x-8 gap-y-4 border-t border-slate-100 pt-4 md:grid-cols-2">
        {(['uses', 'limits'] as const).map((list) => (
          <div key={list}>
            <h3 className="text-sm font-semibold text-slate-900">{t(`${M}.${list}Title`)}</h3>
            <ul className="mt-1 list-disc space-y-1 ps-5 text-sm text-slate-600">
              {(t(`${M}.${list}`, { returnObjects: true }) as string[]).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        {t(`${M}.confirmed`, { date: formatClinicDate(card.confirmed_at, i18n.language) })} <bdi>{card.confirmed_by}</bdi>
      </p>
    </section>
  );
};
