import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2 } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useAuth } from '../../lib/auth-context';
import { completeWhoopConnect, whoopErrorCode, type WhoopErrorCode } from '../../lib/whoop';

/**
 * QA-592 (B-M09): WHOOP sends the patient back here (?code&state, or ?error). Public route: in the phone
 * app this page opens in the in-app browser, which has no CeenAiX sign-in; the one-time state tells the
 * server whose connection it is (QA-591). Signed in (website): go back to My Health. Not signed in
 * (phone app): say it worked and to return to the app, which checks the connection again on return.
 */
export function WhoopCallback() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAuthenticated, isLoading } = useAuth();
  const [result, setResult] = useState<{ kind: 'done' } | { kind: 'error'; code: WhoopErrorCode } | null>(null);
  const [returnPath, setReturnPath] = useState('/patient/records');
  const started = useRef(false);

  useEffect(() => {
    if (started.current || isLoading) return;
    started.current = true;
    completeWhoopConnect(searchParams)
      .then(({ returnPath: path }) => {
        setReturnPath(path);
        if (isAuthenticated) navigate(path, { replace: true });
        else setResult({ kind: 'done' });
      })
      .catch((error: unknown) => {
        console.error('WHOOP connection could not be finished', error);
        setResult({ kind: 'error', code: whoopErrorCode(error) });
      });
  }, [isAuthenticated, isLoading, navigate, searchParams]);

  const errorText = (code: WhoopErrorCode) => {
    if (code === 'cancelled') return t('patient.whoop.errors.cancelled');
    if (code === 'invalid_state') return t('patient.whoop.errors.invalid_state');
    if (code === 'reconnect_needed') return t('patient.whoop.errors.codeRefused');
    if (code === 'not_available' || code === 'not_configured') return t('patient.whoop.errors.not_available');
    return t('patient.whoop.errors.generic');
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-[20px] border border-slate-200 bg-white p-6 text-center">
        {result?.kind === 'error' ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">{t('patient.whoop.callback.failedTitle')}</h1>
            <p role="alert" className="mt-2 text-sm text-slate-600">
              {errorText(result.code)}
            </p>
            <p className="mt-3 text-sm text-slate-600">{t('patient.whoop.callback.tryFromApp')}</p>
            {isAuthenticated ? (
              <Link to={returnPath} className="mt-4 inline-block text-sm font-semibold text-[#0A6A96] hover:text-[#08587D]">
                {t('patient.whoop.callback.backToMyHealth')}
              </Link>
            ) : null}
          </>
        ) : result?.kind === 'done' ? (
          <>
            <CheckCircle2 aria-hidden="true" className="mx-auto h-10 w-10 text-emerald-600" />
            <h1 className="mt-2 text-lg font-bold text-slate-900">{t('patient.whoop.callback.doneTitle')}</h1>
            <p className="mt-2 text-sm text-slate-600">{t('patient.whoop.callback.doneBody')}</p>
          </>
        ) : (
          <div className="space-y-3" aria-label={t('patient.whoop.callback.completing')}>
            <p className="text-sm font-semibold text-slate-700">{t('patient.whoop.callback.completing')}</p>
            <Skeleton className="mx-auto h-4 w-48" />
            <Skeleton className="mx-auto h-4 w-32" />
          </div>
        )}
      </div>
      <LanguageSwitcher />
    </div>
  );
}
