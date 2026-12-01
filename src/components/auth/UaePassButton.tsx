import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Fingerprint } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { isUaePassEnabled, startUaePass, uaePassErrorKey, type UaePassMode } from '../../lib/uae-pass';

interface UaePassButtonProps {
  mode: UaePassMode;
  returnTo: string;
  className?: string;
}

/** CLN-02: "Sign in with UAE Pass" / "Link UAE Pass". Renders nothing until UAE Pass is enabled. */
export function UaePassButton({ mode, returnTo, className = '' }: UaePassButtonProps) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  if (!isUaePassEnabled()) return null;

  const start = async () => {
    setBusy(true);
    setErrorKey(null);
    try {
      await startUaePass(supabase, mode, { locale: i18n.language.startsWith('ar') ? 'ar' : 'en', returnTo });
    } catch (error) {
      setErrorKey(uaePassErrorKey(error));
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => void start()}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-900 bg-white py-3 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
      >
        <Fingerprint className="h-4 w-4" aria-hidden="true" />
        {busy ? t('auth.uaePass.redirecting') : mode === 'login' ? t('auth.uaePass.signIn') : t('auth.uaePass.link')}
      </button>
      {errorKey ? (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {t(`auth.uaePass.errors.${errorKey}`)}
        </p>
      ) : null}
    </div>
  );
}
