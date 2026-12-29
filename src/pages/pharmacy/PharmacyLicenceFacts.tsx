import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PharmacyFacilityProfile } from '../../hooks/use-pharmacy-prescription-queue';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import { pharmacyLicenceState, type PharmacyLicenceState } from '../../lib/pharmacy-licence-state';

const STATE_CLASS: Record<PharmacyLicenceState, string> = {
  expired: 'border-rose-300 bg-rose-50 text-rose-800',
  unconfirmed: 'border-amber-300 bg-amber-50 text-amber-900',
  expiring: 'border-amber-300 bg-amber-50 text-amber-900',
  valid: 'border-emerald-300 bg-emerald-50 text-emerald-800',
};

/**
 * QA-638 (B-P09; Q4, Parnia 24 Dec 2026): the pharmacy's licence and connections as a super admin
 * confirmed them, with the source and the last check. The dashboard used to say "Compliant ✓",
 * which nobody had checked (QA-301).
 */
export const PharmacyLicenceFacts = ({ profile }: { profile: PharmacyFacilityProfile | null }) => {
  const { t, i18n } = useTranslation('common');
  const lang = i18n.language ?? 'en';
  const confirmedAt = profile?.regulatoryConfirmedAt ?? null;
  const validUntil = profile?.licenseValidUntil ?? null;
  const state = pharmacyLicenceState({ confirmedAt, validUntil }, clinicTodayKey());
  const connection = (on: boolean | undefined) => t(confirmedAt && on ? 'pharmacyRegulatory.connected' : 'pharmacyRegulatory.notConnected');

  const facts = [
    { key: 'number', value: profile?.licenseNumber?.trim() || t('pharmacyRegulatory.notRecorded'), ltr: Boolean(profile?.licenseNumber?.trim()) },
    { key: 'validUntil', value: validUntil ? formatClinicDate(validUntil, lang) : t('pharmacyRegulatory.notRecorded') },
    { key: 'dha', value: connection(profile?.dhaConnected) },
    { key: 'nabidh', value: connection(profile?.nabidhConnected) },
  ];

  return (
    <section
      aria-labelledby="pharmacy-licence-facts-title"
      className="mx-4 mt-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm sm:mx-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="pharmacy-licence-facts-title" className="text-[16px] font-bold text-slate-900">
            {t('pharmacyRegulatory.title')}
          </h2>
          <span data-testid="licence-state" className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${STATE_CLASS[state]}`}>
            {t(`pharmacyRegulatory.state.${state}`)}
          </span>
        </div>
        <Link to="/pharmacy/profile" className="text-[13px] font-medium text-emerald-700 hover:underline">
          {t('pharmacyRegulatory.openProfile')}
        </Link>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.key}>
            <dt className="text-xs text-slate-500">{t(`pharmacyRegulatory.${fact.key}`)}</dt>
            <dd className="mt-0.5 text-sm font-semibold text-slate-900">{fact.ltr ? <bdi dir="ltr">{fact.value}</bdi> : fact.value}</dd>
          </div>
        ))}
      </dl>
      {state !== 'valid' ? <p className="mt-3 text-sm text-slate-700">{t(`pharmacyRegulatory.help.${state}`)}</p> : null}
      <p className="mt-3 text-xs text-slate-500">
        {t('pharmacyRegulatory.source')}{' '}
        {t('pharmacyRegulatory.lastChecked', {
          date: confirmedAt ? formatClinicDate(confirmedAt, lang) : t('pharmacyRegulatory.never'),
        })}
      </p>
    </section>
  );
};
