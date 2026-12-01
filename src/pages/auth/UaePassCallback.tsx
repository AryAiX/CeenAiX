import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../components/Skeleton';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { completeUaePass, uaePassErrorKey } from '../../lib/uae-pass';

/** CLN-02: UAE Pass sends the browser back here with ?code&state (or ?error). */
export function UaePassCallback() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refreshProfile } = useAuth();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    completeUaePass(supabase, searchParams)
      .then(async (result) => {
        if (result.mode === 'link') {
          await refreshProfile();
          navigate(result.returnTo || '/', { replace: true });
        } else {
          navigate(result.returnTo ? `/auth/login?redirect=${encodeURIComponent(result.returnTo)}` : '/auth/login', {
            replace: true,
          });
        }
      })
      .catch((error: unknown) => setErrorKey(uaePassErrorKey(error)));
  }, [navigate, refreshProfile, searchParams]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center">
        {errorKey ? (
          <>
            <h1 className="text-lg font-bold text-slate-900">{t('auth.uaePass.failedTitle')}</h1>
            <p role="alert" className="mt-2 text-sm text-slate-600">
              {t(`auth.uaePass.errors.${errorKey}`)}
            </p>
            <Link to="/auth/login" className="mt-4 inline-block text-sm font-semibold text-teal-700 hover:text-teal-800">
              {t('auth.uaePass.backToLogin')}
            </Link>
          </>
        ) : (
          <div className="space-y-3" aria-label={t('auth.uaePass.completing')}>
            <p className="text-sm font-semibold text-slate-700">{t('auth.uaePass.completing')}</p>
            <Skeleton className="mx-auto h-4 w-48" />
            <Skeleton className="mx-auto h-4 w-32" />
          </div>
        )}
      </div>
    </div>
  );
}
