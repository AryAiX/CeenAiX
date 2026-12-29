import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useAuth } from '../../lib/auth-context';
import { completeWhoopConnect, isPhoneBrowser, whoopAppReturnLink, whoopErrorCode, type WhoopErrorCode } from '../../lib/whoop';

type CallbackResult = { kind: 'handOff'; appLink: string } | { kind: 'error'; code: WhoopErrorCode };

/** On a phone, open the app at once; a computer has no app to open, so there the page only explains. */
const openAppOnPhone = (appLink: string) => {
  if (isPhoneBrowser()) window.location.assign(appLink);
};

/**
 * QA-592 (B-M09): WHOOP sends the patient back here (?code&state, or ?error). Signed in (the website, or
 * the app's portal): finish and go back to My Health. QA-647: finishing needs that sign-in. Signed out
 * (the phone browser the app opens WHOOP in), nothing is sent to the server: the page hands WHOOP's
 * answer to the app at ceenaix://whoop/callback, which opens this page again in its signed-in portal.
 */
export function WhoopCallback({ openApp = openAppOnPhone }: { openApp?: (appLink: string) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAuthenticated, isLoading } = useAuth();
  const [result, setResult] = useState<CallbackResult | null>(null);
  const [returnPath, setReturnPath] = useState('/patient/records');
  const started = useRef(false);

  useEffect(() => {
    if (started.current || isLoading) return;
    started.current = true;
    if (!isAuthenticated) {
      const appLink = whoopAppReturnLink(searchParams);
      setResult({ kind: 'handOff', appLink });
      openApp(appLink);
      return;
    }
    completeWhoopConnect(searchParams)
      .then(({ returnPath: path }) => {
        setReturnPath(path);
        navigate(path, { replace: true });
      })
      .catch((error: unknown) => {
        console.error('WHOOP connection could not be finished', error);
        setResult({ kind: 'error', code: whoopErrorCode(error) });
      });
  }, [isAuthenticated, isLoading, navigate, openApp, searchParams]);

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
        ) : result?.kind === 'handOff' ? (
          <>
            <Smartphone aria-hidden="true" className="mx-auto h-10 w-10 text-[#0A6A96]" />
            <h1 className="mt-2 text-lg font-bold text-slate-900">{t('patient.whoop.callback.handOffTitle')}</h1>
            <p className="mt-2 text-sm text-slate-600">{t('patient.whoop.callback.handOffBody')}</p>
            <a
              href={result.appLink}
              className="mt-4 inline-block rounded-xl bg-[#0A6A96] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#08587D]"
            >
              {t('patient.whoop.callback.openApp')}
            </a>
            <p className="mt-4 text-xs text-slate-500">{t('patient.whoop.callback.handOffWebsite')}</p>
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
