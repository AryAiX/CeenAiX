import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2 } from 'lucide-react';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useAuth } from '../../lib/auth-context';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import {
  acceptClinicInvite,
  clinicJoinPath,
  clinicStaffErrorKey,
  previewClinicInvite,
  type ClinicInvitePreview,
} from '../../lib/clinic-staff';

const K = 'clinicJoin';

/**
 * QA-620 (B-C04): the page a clinic staff invite link opens. It shows the clinic and role, asks the
 * person to sign in (or create an account) with the invited email, and then joins them to the
 * clinic. The link works once and for 72 hours; the database checks everything.
 */
export default function ClinicJoin() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const { isAuthenticated, isLoading, user, refreshProfile, signOut } = useAuth();
  const [preview, setPreview] = useState<ClinicInvitePreview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setPreview({ state: 'invalid' });
      return;
    }
    let cancelled = false;
    previewClinicInvite(token)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((caught) => {
        console.error('[clinic] invite preview failed:', caught);
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const back = clinicJoinPath(token);
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptClinicInvite(token);
      await refreshProfile();
      navigate('/clinic/dashboard', { replace: true });
    } catch (caught) {
      console.error('[clinic] invite accept failed:', caught);
      setError(t(clinicStaffErrorKey(caught)));
      setBusy(false);
    }
  };

  const body = () => {
    if (loadFailed) return <p role="alert" className="text-sm text-red-700">{t(`${K}.loadFailed`)}</p>;
    if (!preview || isLoading) return <p className="text-sm text-slate-500">{t(`${K}.loading`)}</p>;
    if (preview.state === 'invalid') return <p role="alert" className="text-sm text-slate-700">{t(`${K}.invalid`)}</p>;
    if (preview.state !== 'valid') return <p role="alert" className="text-sm text-slate-700">{t(`${K}.${preview.state}`)}</p>;

    const role = t(`clinicTeam.roles.${preview.role}`);
    const clinic = preview.clinicName ?? t('clinic.facilityFallback');
    const signedInEmail = (user?.email ?? '').toLowerCase();
    return (
      <>
        <p className="text-base text-slate-800">{t(`${K}.invited`, { clinic, role })}</p>
        <p className="mt-2 text-sm text-slate-500">
          {t(`${K}.expires`, {
            date: formatClinicDate(preview.expiresAt, i18n.language),
            time: formatClinicTime(preview.expiresAt, i18n.language),
          })}
        </p>
        {!isAuthenticated ? (
          <>
            <p className="mt-4 text-sm text-slate-700">
              {t(`${K}.useEmail`)} <bdi className="font-semibold" dir="ltr">{preview.email}</bdi>
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                to={`/auth/login?email=${encodeURIComponent(preview.email)}&redirect=${encodeURIComponent(back)}`}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
              >
                {t(`${K}.signIn`)}
              </Link>
              <Link
                to={`/auth/register?role=patient&email=${encodeURIComponent(preview.email)}&redirect=${encodeURIComponent(back)}`}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t(`${K}.createAccount`)}
              </Link>
            </div>
            <p className="mt-3 text-xs text-slate-500">{t(`${K}.confirmHint`)}</p>
          </>
        ) : signedInEmail !== preview.email.toLowerCase() ? (
          <>
            <p role="alert" className="mt-4 text-sm text-amber-800">
              {t(`${K}.wrongAccount`)} <bdi className="font-semibold" dir="ltr">{preview.email}</bdi>
            </p>
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-4 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t(`${K}.signOut`)}
            </button>
          </>
        ) : (
          <>
            <p className="mt-4 text-sm text-slate-600">{t(`${K}.joinHint`)}</p>
            {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
            <button
              type="button"
              onClick={() => void join()}
              disabled={busy}
              className="mt-4 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              {busy ? t(`${K}.joining`) : t(`${K}.join`, { clinic })}
            </button>
          </>
        )}
      </>
    );
  };

  return (
    <main dir={i18n.dir()} className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-start shadow-sm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-600">
              <Building2 size={16} className="text-white" aria-hidden="true" />
            </span>
            <h1 className="text-lg font-bold text-slate-900">{t(`${K}.title`)}</h1>
          </div>
          <LanguageSwitcher dense variant="light" />
        </div>
        {body()}
      </div>
    </main>
  );
}
