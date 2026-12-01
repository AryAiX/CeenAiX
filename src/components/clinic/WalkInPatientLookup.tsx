import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import { Check, CreditCard, KeyRound, Search, UserPlus } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import {
  consentApprovalUrl,
  formatEmiratesId,
  lookupPatientByEmiratesId,
  normalizeEmiratesId,
  registerWalkInPatient,
  requestRecordConsent,
  walkInErrorKey,
  type RecordConsentRequest,
  type WalkInLookupResult,
  type WalkInMatch,
} from '../../lib/clinic-walk-in';

const inputClass =
  'w-full h-10 px-3 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500';

/** Masked date of birth: the year only (QA-192). */
export const MaskedBirthDate = ({ year }: { year: number | null }) => {
  const { t, i18n } = useTranslation();
  return (
    <span dir="ltr">
      {year
        ? t('clinic.walkIn.maskedDob', {
            year: String(year)
              .split('')
              .map((digit) => formatLocaleDigits(Number(digit), i18n.language))
              .join(''),
          })
        : t('clinic.walkIn.dobUnknown')}
    </span>
  );
};

/**
 * QA-192: clinic asks the patient to open their records. The patient approves in the CeenAiX app
 * (notification) or by scanning / typing the code shown here.
 */
export const RecordConsentPanel = ({ patient }: { patient: WalkInMatch }) => {
  const { t } = useTranslation();
  const [request, setRequest] = useState<RecordConsentRequest | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!request?.receptionCode) {
      setQr(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(consentApprovalUrl(window.location.origin, request.receptionCode), { margin: 1, width: 160 })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [request?.receptionCode]);

  if (patient.hasRecordConsent || request?.status === 'approved') {
    return (
      <p className="text-xs text-emerald-700 flex items-center gap-1">
        <Check size={13} aria-hidden="true" /> {t('clinic.walkIn.consentApproved')}
      </p>
    );
  }

  const ask = async () => {
    setBusy(true);
    setError(false);
    try {
      setRequest(await requestRecordConsent(supabase, patient.patientId));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="record-consent-panel">
      <p className="text-xs text-slate-500">{t('clinic.walkIn.consentNeeded')}</p>
      {request?.receptionCode ? (
        <div className="flex items-center gap-3 rounded-lg border border-teal-100 bg-white p-2">
          {qr ? <img src={qr} alt={t('clinic.walkIn.qrAlt')} className="h-24 w-24" /> : <div aria-hidden="true" className="h-24 w-24 rounded bg-slate-100 animate-pulse" />}
          <div className="text-xs text-slate-600 space-y-1">
            <p>{t('clinic.walkIn.consentSent')}</p>
            <p>
              {t('clinic.walkIn.consentCode')}{' '}
              <span className="font-mono font-bold text-slate-900 tracking-widest" dir="ltr" data-testid="reception-code">
                {request.receptionCode}
              </span>
            </p>
            <p className="text-slate-400">{t('clinic.walkIn.consentCodeExpiry')}</p>
          </div>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => void ask()}
        disabled={busy}
        className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-60"
      >
        <KeyRound size={13} aria-hidden="true" />
        {request ? t('clinic.walkIn.consentNewCode') : t('clinic.walkIn.consentRequest')}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-red-600">
          {t('clinic.walkIn.consentFailed')}
        </p>
      ) : null}
    </div>
  );
};

/**
 * QA-192 / CLN-03, CLN-04: find a walk-in patient by full Emirates ID, or register a provisional
 * patient when nobody has that ID.
 */
export const WalkInPatientLookup = ({
  selected,
  onSelect,
}: {
  selected: WalkInMatch | null;
  onSelect: (patient: WalkInMatch | null) => void;
}) => {
  const { t } = useTranslation();
  const [emiratesId, setEmiratesId] = useState('');
  const [result, setResult] = useState<WalkInLookupResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [form, setForm] = useState({ fullName: '', dateOfBirth: '', phone: '' });
  const [registerError, setRegisterError] = useState<string | null>(null);

  const lookUp = async () => {
    onSelect(null);
    setResult(null);
    setLookupFailed(false);
    setRegisterError(null);
    const normalized = normalizeEmiratesId(emiratesId);
    if (!normalized) {
      setResult({ outcome: 'invalid' });
      return;
    }
    setSearching(true);
    try {
      const found = await lookupPatientByEmiratesId(supabase, normalized);
      setResult(found);
      if (found.outcome === 'matched') onSelect(found.patient);
    } catch {
      setLookupFailed(true);
    } finally {
      setSearching(false);
    }
  };

  const register = async () => {
    if (!form.fullName.trim()) {
      setRegisterError('nameRequired');
      return;
    }
    setRegistering(true);
    setRegisterError(null);
    try {
      const patient = await registerWalkInPatient(supabase, { ...form, emiratesId: normalizeEmiratesId(emiratesId) ?? emiratesId });
      setResult({ outcome: 'matched', patient });
      onSelect(patient);
    } catch (err) {
      setRegisterError(walkInErrorKey(err));
    } finally {
      setRegistering(false);
    }
  };

  return (
    <div className="space-y-2">
      <label htmlFor="clinic-walk-in-eid" className="block text-xs font-semibold text-slate-600">
        {t('clinic.walkIn.emiratesId')}
      </label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <CreditCard size={15} aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            id="clinic-walk-in-eid"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            value={emiratesId}
            onChange={(e) => {
              setEmiratesId(formatEmiratesId(e.target.value));
              setResult(null);
              onSelect(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void lookUp();
              }
            }}
            placeholder="784-XXXX-XXXXXXX-X"
            aria-describedby="clinic-walk-in-eid-hint"
            className={`${inputClass} ps-9 font-mono`}
          />
        </div>
        <button
          type="button"
          onClick={() => void lookUp()}
          disabled={searching}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-teal-600 px-3 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
        >
          <Search size={15} aria-hidden="true" />
          {searching ? t('clinic.walkIn.searching') : t('clinic.walkIn.lookUp')}
        </button>
      </div>
      <p id="clinic-walk-in-eid-hint" className="text-xs text-slate-400">
        {t('clinic.walkIn.hint')}
      </p>

      {lookupFailed ? (
        <p role="alert" className="text-xs text-red-600">
          {t('clinic.walkIn.lookupFailed')}
        </p>
      ) : null}
      {result && result.outcome !== 'matched' && result.outcome !== 'no_match' ? (
        <p role="alert" className="text-xs text-amber-700">
          {t(`clinic.walkIn.outcome.${result.outcome}`)}
        </p>
      ) : null}

      {result?.outcome === 'matched' && selected ? (
        <div className="rounded-lg border border-teal-100 bg-teal-50 px-3 py-2 space-y-2" data-testid="walk-in-match">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-800">{selected.fullName}</div>
              <div className="text-xs text-slate-500">
                {t('clinic.walkIn.dob')} <MaskedBirthDate year={selected.birthYear} />
              </div>
            </div>
            {selected.isProvisional ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                {t('clinic.walkIn.provisional')}
              </span>
            ) : !selected.emiratesIdVerified ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                {t('clinic.walkIn.unverified')}
              </span>
            ) : null}
          </div>
          {selected.isProvisional ? <p className="text-xs text-amber-700">{t('clinic.walkIn.provisionalHint')}</p> : null}
          <RecordConsentPanel patient={selected} />
        </div>
      ) : null}

      {result?.outcome === 'no_match' ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2" data-testid="walk-in-register">
          <p className="text-xs text-slate-600">{t('clinic.walkIn.noMatch')}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2 block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.walkIn.fullName')}</span>
              <input
                type="text"
                maxLength={120}
                value={form.fullName}
                onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.walkIn.dateOfBirth')}</span>
              <input
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm((f) => ({ ...f, dateOfBirth: e.target.value }))}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-600 mb-1">{t('clinic.walkIn.phone')}</span>
              <input
                type="tel"
                dir="ltr"
                maxLength={30}
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                className={inputClass}
              />
            </label>
          </div>
          {registerError ? (
            <p role="alert" className="text-xs text-red-600">
              {t(`clinic.walkIn.errors.${registerError}`)}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void register()}
            disabled={registering}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 disabled:opacity-60"
          >
            <UserPlus size={13} aria-hidden="true" />
            {registering ? t('clinic.walkIn.registering') : t('clinic.walkIn.register')}
          </button>
        </div>
      ) : null}
    </div>
  );
};
