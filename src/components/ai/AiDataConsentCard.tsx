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
      // Ask CeenAI (rezhina, demo v21): today's dark look with the soft teal glow; light mode uses the `ailt:` styles.
      // The text is kept word for word.
      className="mx-auto max-w-[720px] rounded-[20px] border border-teal-500/30 bg-[#0F172A] p-5 text-white shadow-[0_20px_25px_-5px_rgba(0,150,190,0.12),0_8px_10px_-6px_rgba(20,184,166,0.1)] ailt:border-teal-500/[0.35] ailt:bg-white ailt:text-slate-900 ailt:shadow-[0_20px_25px_-5px_rgba(0,150,190,0.10),0_8px_10px_-6px_rgba(20,184,166,0.10)]"
    >
      <h2 id="ai-data-consent-title" className="flex items-center gap-2.5 text-[17px] font-bold leading-snug">
        <ShieldCheck className="h-[22px] w-[22px] shrink-0 text-[#5EEAD4] ailt:text-[#0D9488]" aria-hidden />
        {t('ai.consent.title')}
      </h2>
      <p className="mt-2 text-sm leading-[1.55] text-white/[0.78] ailt:text-slate-800">{t('ai.consent.intro')}</p>

      <h3 className="mt-4 text-sm font-bold text-teal-200 ailt:text-[#0F766E]">{t('ai.consent.whatTitle')}</h3>
      <ul className="mt-1 list-disc space-y-1 ps-5 text-sm leading-[1.55] text-white/[0.78] ailt:text-slate-800">
        {Array.isArray(items) ? items.map((item) => <li key={item}>{item}</li>) : null}
      </ul>

      <h3 className="mt-4 text-sm font-bold text-teal-200 ailt:text-[#0F766E]">{t('ai.consent.whoTitle')}</h3>
      <p className="mt-1 text-sm leading-[1.55] text-white/[0.78] ailt:text-slate-800">{t('ai.consent.who')}</p>

      <h3 className="mt-4 text-sm font-bold text-teal-200 ailt:text-[#0F766E]">{t('ai.consent.choiceTitle')}</h3>
      <p className="mt-1 text-sm leading-[1.55] text-white/[0.78] ailt:text-slate-800">{t('ai.consent.choice')}</p>

      <p className="mt-2">
        <Link to="/privacy" target="_blank" className="text-sm font-semibold text-[#5EEAD4] underline ailt:text-[#0F766E]">
          {t('ai.consent.privacyLink')}
        </Link>
      </p>

      {error ? (
        <p role="alert" className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-200 ailt:text-red-700">
          {error}
        </p>
      ) : null}

      {/* The two buttons stay in view at the bottom while the patient reads (review item 20). */}
      <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 flex gap-2.5 rounded-b-[20px] border-t border-white/10 bg-[#0F172A] px-5 py-3 ailt:border-slate-200 ailt:bg-white">
        <button
          type="button"
          onClick={() => void handleAccept()}
          disabled={saving}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[14px] bg-[#0D9488] px-3 py-1 text-sm sm:px-[18px] font-semibold leading-tight text-white shadow-[0_1px_2px_rgba(20,184,166,0.3),0_8px_18px_-10px_rgba(20,184,166,0.6)] transition hover:bg-[#14B8A6] disabled:opacity-60 sm:flex-none ailt:hover:bg-[#0F766E]"
        >
          {saving ? t('ai.consent.saving') : t('ai.consent.accept')}
        </button>
        {onDecline ? (
          <button
            type="button"
            onClick={onDecline}
            disabled={saving}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[14px] border border-white/15 bg-white/5 px-4 text-sm font-semibold whitespace-nowrap text-white/85 transition hover:bg-white/10 sm:flex-none ailt:border-slate-300 ailt:bg-white ailt:text-slate-900 ailt:hover:bg-slate-50"
          >
            {t('ai.consent.decline')}
          </button>
        ) : null}
      </div>
    </section>
  );
};
