import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, KeyRound, ShieldCheck } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { decideRecordConsent, usePatientRecordConsents, type PatientRecordConsent, type RecordConsentDecision } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { dateTimeFormatWithNumerals, resolveLocale } from '../../lib/i18n-ui';

/**
 * QA-192: a clinic needs the patient's consent to open their records. The patient approves or
 * declines here (from the notification), approves with the code shown at reception (scanned QR
 * opens this page with ?code=), and can withdraw an approval at any time.
 */
export function PatientClinicAccess() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const { data, loading, error, refetch } = usePatientRecordConsents(user?.id);
  const [code, setCode] = useState(searchParams.get('code') ?? '');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const formatDate = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(
          resolveLocale(i18n.language),
          dateTimeFormatWithNumerals(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })
        )
      : '—';

  const run = async (key: string, input: { consentId?: string; decision: RecordConsentDecision; receptionCode?: string }) => {
    setBusyId(key);
    setMessage(null);
    try {
      const status = await decideRecordConsent(input);
      setMessage({ kind: 'ok', text: t(`patient.clinicAccess.done.${status}`) });
      if (input.receptionCode) setCode('');
      refetch();
    } catch (err) {
      const codeError = (err as { code?: string } | null)?.code === 'P0002' && input.receptionCode;
      setMessage({ kind: 'error', text: codeError ? t('patient.clinicAccess.codeInvalid') : t('patient.clinicAccess.failed') });
    } finally {
      setBusyId(null);
    }
  };

  const consents = data ?? [];
  const pending = consents.filter((c) => c.status === 'pending');
  const approved = consents.filter((c) => c.status === 'approved' && (!c.expiresAt || new Date(c.expiresAt) > new Date()));
  const past = consents.filter((c) => !pending.includes(c) && !approved.includes(c));

  const card = (consent: PatientRecordConsent, actions: React.ReactNode, detail: string) => (
    <li key={consent.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-50">
          <Building2 className="h-5 w-5 text-cyan-700" aria-hidden="true" />
        </div>
        <div>
          <p className="font-semibold text-gray-900">{consent.clinicName || t('patient.clinicAccess.unknownClinic')}</p>
          <p className="text-sm text-gray-500">{detail}</p>
        </div>
      </div>
      <div className="flex gap-2">{actions}</div>
    </li>
  );

  return (
    <div className="animate-fadeIn space-y-5">
      <div className="rounded-2xl border border-gray-200 bg-white p-6">
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-6 w-6 text-cyan-700" aria-hidden="true" />
          <h1 className="text-xl font-bold text-gray-900">{t('patient.clinicAccess.title')}</h1>
        </div>
        <p className="mt-2 text-sm text-gray-600">{t('patient.clinicAccess.subtitle')}</p>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-6">
        <h2 className="flex items-center gap-2 font-semibold text-gray-900">
          <KeyRound className="h-4 w-4" aria-hidden="true" /> {t('patient.clinicAccess.codeTitle')}
        </h2>
        <p className="mt-1 text-sm text-gray-600">{t('patient.clinicAccess.codeHint')}</p>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) void run('code', { decision: 'approve', receptionCode: code.trim() });
          }}
        >
          <label className="sr-only" htmlFor="clinic-access-code">
            {t('patient.clinicAccess.codeLabel')}
          </label>
          <input
            id="clinic-access-code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={12}
            dir="ltr"
            autoComplete="off"
            className="h-10 w-40 rounded-lg border border-gray-200 px-3 font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
          <button
            type="submit"
            disabled={!code.trim() || busyId === 'code'}
            className="h-10 rounded-lg bg-cyan-700 px-4 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
          >
            {t('patient.clinicAccess.approveCode')}
          </button>
        </form>
      </div>

      {message ? (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-sm ${message.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}
        >
          {message.text}
        </div>
      ) : null}

      {loading && !data ? (
        <div className="space-y-3">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {t('patient.clinicAccess.loadFailed')}
        </div>
      ) : (
        <>
          <section aria-labelledby="clinic-access-pending" className="space-y-3">
            <h2 id="clinic-access-pending" className="font-semibold text-gray-900">{t('patient.clinicAccess.pending')}</h2>
            {pending.length === 0 ? (
              <p className="text-sm text-gray-500">{t('patient.clinicAccess.nonePending')}</p>
            ) : (
              <ul className="space-y-2">
                {pending.map((c) =>
                  card(
                    c,
                    <>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void run(c.id, { consentId: c.id, decision: 'approve' })}
                        className="rounded-lg bg-cyan-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60"
                      >
                        {t('patient.clinicAccess.approve')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => void run(c.id, { consentId: c.id, decision: 'decline' })}
                        className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                      >
                        {t('patient.clinicAccess.decline')}
                      </button>
                    </>,
                    t('patient.clinicAccess.requestedOn', { date: formatDate(c.requestedAt) })
                  )
                )}
              </ul>
            )}
          </section>

          <section aria-labelledby="clinic-access-approved" className="space-y-3">
            <h2 id="clinic-access-approved" className="font-semibold text-gray-900">{t('patient.clinicAccess.approved')}</h2>
            {approved.length === 0 ? (
              <p className="text-sm text-gray-500">{t('patient.clinicAccess.noneApproved')}</p>
            ) : (
              <ul className="space-y-2">
                {approved.map((c) =>
                  card(
                    c,
                    <button
                      type="button"
                      disabled={busyId === c.id}
                      onClick={() => void run(c.id, { consentId: c.id, decision: 'revoke' })}
                      className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                    >
                      {t('patient.clinicAccess.revoke')}
                    </button>,
                    t('patient.clinicAccess.validUntil', { date: formatDate(c.expiresAt) })
                  )
                )}
              </ul>
            )}
          </section>

          {past.length > 0 ? (
            <section aria-labelledby="clinic-access-past" className="space-y-3">
              <h2 id="clinic-access-past" className="font-semibold text-gray-900">{t('patient.clinicAccess.past')}</h2>
              <ul className="space-y-2">
                {past.map((c) => card(c, null, t(`patient.clinicAccess.status.${c.status}`, { date: formatDate(c.decidedAt ?? c.requestedAt) })))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
