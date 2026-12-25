import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setInsurerCompanyLink, useAdminInsurerCompanyLinks, type InsurerCompanyLink } from '../../hooks/use-insurer-contact';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { adminActionErrorMessage } from './admin-errors';

/**
 * QA-640 (B-M04): the insurer name on a plan is free text. Here an admin confirms which insurer on
 * the platform it is, so patients with that plan see the contact details that insurer keeps. A
 * matching name is only a suggestion: nothing is chosen or linked until the admin does it.
 */
export const InsurerLinksSection = () => {
  const { t, i18n } = useTranslation();
  const { data, loading, error, refetch } = useAdminInsurerCompanyLinks();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (error) console.error('[admin] insurer links failed to load:', error);
  }, [error]);

  const companies = data?.companies ?? [];
  const insurers = data?.insurers ?? [];
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);

  const save = async (company: InsurerCompanyLink, organizationId: string | null) => {
    setBusyKey(company.key);
    setMessage(null);
    setSaveError(null);
    try {
      await setInsurerCompanyLink(company.name, organizationId);
      setChosen((current) => ({ ...current, [company.key]: '' }));
      setMessage(t(organizationId ? 'admin.portal.insurerLinks.linked' : 'admin.portal.insurerLinks.unlinked', { name: company.name }));
      refetch();
    } catch (caught) {
      setSaveError(adminActionErrorMessage(caught, t));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section aria-label={t('admin.portal.insurerLinks.title')} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t('admin.portal.insurerLinks.title')}</h2>
      <p className="mt-1 text-sm text-slate-500">{t('admin.portal.insurerLinks.subtitle')}</p>

      {error ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {t('admin.portal.insurerLinks.loadFailed')}
          <button type="button" onClick={refetch} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : null}
      {message ? (
        <div role="status" className="mt-4 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800">
          {message}
        </div>
      ) : null}
      {saveError ? (
        <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {saveError}
        </div>
      ) : null}

      {loading && !data ? <p className="mt-4 text-sm text-slate-500">{t('admin.portal.insurerLinks.loading')}</p> : null}
      {data && !error && companies.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">{t('admin.portal.insurerLinks.empty')}</p>
      ) : null}

      <ul className="mt-2 divide-y divide-slate-100">
        {companies.map((company) => {
          const choice = chosen[company.key] ?? '';
          const busy = busyKey !== null;
          return (
            <li key={company.key} data-testid="insurer-link" className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">
                  <bdi>{company.name}</bdi>
                </p>
                <p className="text-xs text-slate-500">
                  {t('admin.portal.insurerLinks.counts', { plans: digits(company.plans), patients: digits(company.patients) })}
                </p>
                {company.insurer ? (
                  <p className="mt-1 text-sm text-slate-700">
                    {t('admin.portal.insurerLinks.linkedTo')} <span className="font-semibold">{company.insurer.name}</span>
                    {company.confirmed_at ? (
                      <span className="text-xs text-slate-500">
                        {' '}
                        · {t('admin.portal.insurerLinks.confirmed', { date: formatClinicDate(company.confirmed_at, i18n.language) })}
                      </span>
                    ) : null}
                  </p>
                ) : null}
                {company.insurer ? (
                  <p
                    className={`mt-0.5 text-xs font-semibold ${
                      company.insurer.status === 'active' && company.insurer.has_details ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {t(
                      `admin.portal.insurerLinks.${
                        company.insurer.status !== 'active' ? 'notActive' : company.insurer.has_details ? 'hasDetails' : 'noDetails'
                      }`
                    )}
                  </p>
                ) : null}
                {company.suggestion ? (
                  <p className="mt-1 text-xs text-slate-600">
                    {t('admin.portal.insurerLinks.suggestion', { name: company.suggestion.name })}{' '}
                    <button
                      type="button"
                      onClick={() => setChosen((current) => ({ ...current, [company.key]: company.suggestion?.id ?? '' }))}
                      className="font-semibold text-teal-700 underline"
                    >
                      {t('admin.portal.insurerLinks.useSuggestion')}
                    </button>
                  </p>
                ) : null}
              </div>
              {company.insurer ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save(company, null)}
                  aria-label={t('admin.portal.insurerLinks.unlinkFor', { name: company.name })}
                  className="shrink-0 self-start rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60 lg:self-auto"
                >
                  {t('admin.portal.insurerLinks.unlink')}
                </button>
              ) : (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <select
                    aria-label={t('admin.portal.insurerLinks.chooseFor', { name: company.name })}
                    value={choice}
                    onChange={(event) => {
                      const value = event.target.value;
                      setChosen((current) => ({ ...current, [company.key]: value }));
                    }}
                    className="w-full min-w-0 max-w-xs rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 sm:w-64"
                  >
                    <option value="">{t('admin.portal.insurerLinks.choose')}</option>
                    {insurers.map((insurer) => (
                      <option key={insurer.id} value={insurer.id}>
                        {insurer.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !choice}
                    onClick={() => void save(company, choice)}
                    aria-label={t('admin.portal.insurerLinks.linkFor', { name: company.name })}
                    className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                  >
                    {t('admin.portal.insurerLinks.link')}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
