import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { grantAiDataConsent } from '../../lib/ai-consent';

interface AiDataConsentCardProps {
  onDecline?: () => void;
}

export const AiDataConsentCard = ({ onDecline }: AiDataConsentCardProps) => {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = t('ai.consent.dataItems', { returnObjects: true }) as string[];

  const handleAccept = async () => {
    setSaving(true);
    setError(null);
    try {
      await grantAiDataConsent();
    } catch {
      setError(t('ai.consent.saveError'));
      setSaving(false);
    }
  };

  return (
    <section
      data-testid="ai-data-consent"
      aria-labelledby="ai-data-consent-title"
      className="mx-auto max-w-2xl rounded-3xl border border-teal-500/30 bg-slate-900/90 p-6 text-white shadow-xl shadow-teal-500/10"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-900">
          <ShieldCheck className="h-5 w-5 text-teal-300" aria-hidden />
        </div>
        <h2 id="ai-data-consent-title" className="text-lg font-semibold">
          {t('ai.consent.title')}
        </h2>
      </div>
      <p className="mt-4 text-sm leading-relaxed text-white/80">{t('ai.consent.intro')}</p>

      <h3 className="mt-5 text-sm font-semibold text-teal-200">{t('ai.consent.whatTitle')}</h3>
      <ul className="mt-2 list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-white/75">
        {Array.isArray(items) ? items.map((item) => <li key={item}>{item}</li>) : null}
      </ul>

      <h3 className="mt-5 text-sm font-semibold text-teal-200">{t('ai.consent.whoTitle')}</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/75">{t('ai.consent.who')}</p>

      <h3 className="mt-5 text-sm font-semibold text-teal-200">{t('ai.consent.choiceTitle')}</h3>
      <p className="mt-2 text-sm leading-relaxed text-white/75">{t('ai.consent.choice')}</p>

      <p className="mt-4 text-xs text-white/50">
        <Link to="/privacy" target="_blank" className="text-teal-300 underline">
          {t('ai.consent.privacyLink')}
        </Link>
      </p>

      {error ? (
        <p role="alert" className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void handleAccept()}
          disabled={saving}
          className="rounded-full bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-teal-500/30 transition hover:bg-teal-500 disabled:opacity-60"
        >
          {saving ? t('ai.consent.saving') : t('ai.consent.accept')}
        </button>
        {onDecline ? (
          <button
            type="button"
            onClick={onDecline}
            disabled={saving}
            className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition hover:bg-white/10"
          >
            {t('ai.consent.decline')}
          </button>
        ) : null}
      </div>
    </section>
  );
};
