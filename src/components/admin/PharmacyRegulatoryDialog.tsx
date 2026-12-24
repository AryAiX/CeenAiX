import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import {
  loadPharmacyRegulatory,
  pharmacyRegulatoryErrorKey,
  savePharmacyRegulatory,
} from '../../lib/pharmacy-regulatory';

interface Props {
  organizationId: string;
  pharmacyName: string;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * QA-623 / B-P06: the super admin confirms a pharmacy's licence number and expiry, and whether it
 * is connected to DHA and NABIDH, with evidence of the check. Saved through
 * admin_set_pharmacy_regulatory (audited; the pharmacy is told). The pharmacy can't change these.
 */
export function PharmacyRegulatoryDialog({ organizationId, pharmacyName, onClose, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseValidUntil, setLicenseValidUntil] = useState('');
  const [dhaConnected, setDhaConnected] = useState(false);
  const [nabidhConnected, setNabidhConnected] = useState(false);
  const [evidence, setEvidence] = useState('');
  const [confirmedAt, setConfirmedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const savingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !savingRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadPharmacyRegulatory(organizationId)
      .then((details) => {
        if (cancelled) return;
        setLicenseNumber(details.licenseNumber);
        setLicenseValidUntil(details.licenseValidUntil);
        setDhaConnected(details.dhaConnected);
        setNabidhConnected(details.nabidhConnected);
        setEvidence('');
        setConfirmedAt(details.confirmedAt);
      })
      .catch(() => {
        if (!cancelled) setErrorKey('loadFailed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorKey(null);
    if (!licenseNumber.trim() || !licenseValidUntil || !evidence.trim()) {
      setErrorKey('missing');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await savePharmacyRegulatory({ organizationId, licenseNumber, licenseValidUntil, dhaConnected, nabidhConnected, evidence });
      onSaved();
    } catch (err) {
      setErrorKey(pharmacyRegulatoryErrorKey(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="pharmacy-licence-title"
        onSubmit={(event) => void submit(event)}
        className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="pharmacy-licence-title" className="text-lg font-bold text-slate-900">
              {t('adminPharmacyLicence.title')}
            </h3>
            <p className="text-sm text-slate-500">{pharmacyName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('adminPharmacyLicence.close')}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500" role="status">
            {t('adminPharmacyLicence.loading')}
          </p>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              {confirmedAt
                ? t('adminPharmacyLicence.lastConfirmed', { date: formatClinicDate(confirmedAt, i18n.language) })
                : t('adminPharmacyLicence.neverConfirmed')}
            </p>

            <label className="block text-sm font-semibold text-slate-700">
              {t('adminPharmacyLicence.number')} *
              <input
                value={licenseNumber}
                onChange={(event) => setLicenseNumber(event.target.value)}
                maxLength={64}
                dir="ltr"
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
              />
            </label>

            <label className="block text-sm font-semibold text-slate-700">
              {t('adminPharmacyLicence.validUntil')} *
              <input
                type="date"
                value={licenseValidUntil}
                onChange={(event) => setLicenseValidUntil(event.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
              />
            </label>

            <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3">
              <legend className="px-1 text-sm font-semibold text-slate-700">{t('adminPharmacyLicence.connections')}</legend>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={dhaConnected} onChange={(event) => setDhaConnected(event.target.checked)} />
                {t('adminPharmacyLicence.dhaConnected')}
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={nabidhConnected} onChange={(event) => setNabidhConnected(event.target.checked)} />
                {t('adminPharmacyLicence.nabidhConnected')}
              </label>
            </fieldset>

            <label className="block text-sm font-semibold text-slate-700">
              {t('adminPharmacyLicence.evidence')} *
              <textarea
                value={evidence}
                onChange={(event) => setEvidence(event.target.value)}
                rows={3}
                maxLength={1000}
                placeholder={t('adminPharmacyLicence.evidencePlaceholder')}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </label>
          </>
        )}

        {errorKey ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {t(`adminPharmacyLicence.errors.${errorKey}`)}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
            {t('adminPharmacyLicence.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving || loading}
            className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            {saving ? t('adminPharmacyLicence.saving') : t('adminPharmacyLicence.save')}
          </button>
        </div>
      </form>
    </div>
  );
}
