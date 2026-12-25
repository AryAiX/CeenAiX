import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { saveInsurerContactDetails, useInsurerContactDetails, type OwnInsurerContact } from '../../hooks/use-insurer-contact';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import {
  INSURER_CONTACT_LIMITS,
  insurerContactProblems,
  type InsurerContactForm,
  type InsurerContactProblem,
} from '../../lib/insurer-contact';
import { insuranceActionErrorMessage } from './insurance-errors';

const formFrom = (contact: OwnInsurerContact): InsurerContactForm => ({
  phone: contact.phone ?? '',
  email: contact.email ?? '',
  website: contact.website ?? '',
  hours: contact.hours ?? '',
});

const FIELDS = [
  { id: 'phone', type: 'tel', ltr: true },
  { id: 'email', type: 'email', ltr: true },
  { id: 'website', type: 'text', ltr: true },
  { id: 'hours', type: 'text', ltr: false },
] as const;

/**
 * QA-640 (B-M04): the insurer keeps the contact details its patients see. Patients see them only
 * once a CeenAiX admin has confirmed which plans belong to this insurer; the card says if that is so.
 */
export const ContactDetailsCard = ({ organizationId }: { organizationId: string }) => {
  const { t, i18n } = useTranslation();
  const { data, loading, error, refetch } = useInsurerContactDetails(organizationId);
  const [saved, setSaved] = useState<OwnInsurerContact | null>(null);
  const [form, setForm] = useState<InsurerContactForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (error) console.error('[insurance] contact details failed to load:', error);
  }, [error]);
  useEffect(() => {
    if (!data) return;
    setSaved(data);
    setForm(formFrom(data));
  }, [data]);

  const problems = form ? insurerContactProblems(form) : [];
  const before = saved ? formFrom(saved) : null;
  const changed = Boolean(form && before && FIELDS.some(({ id }) => form[id].trim() !== before[id]));
  const reachable = Boolean(saved?.phone || saved?.email || saved?.website);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || busy || !changed || problems.length > 0) return;
    setBusy(true);
    setMessage(null);
    setSaveError(null);
    try {
      const next = await saveInsurerContactDetails(organizationId, form);
      setSaved(next);
      setForm(formFrom(next));
      setMessage(t('insurance.contactDetails.saved'));
    } catch (caught) {
      setSaveError(insuranceActionErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={t('insurance.contactDetails.title')} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-5 py-4">
        <h3 className="text-[15px] font-bold text-slate-900">{t('insurance.contactDetails.title')}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{t('insurance.contactDetails.subtitle')}</p>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 px-5 py-4 text-sm text-rose-700">
          {t('insurance.contactDetails.loadFailed')}
          <button type="button" onClick={refetch} className="font-bold underline">
            {t('insurance.contactDetails.retry')}
          </button>
        </div>
      ) : !form || !saved ? (
        <p className="px-5 py-4 text-sm text-slate-500">{loading ? t('insurance.contactDetails.loading') : null}</p>
      ) : (
        <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4 px-5 py-4">
          <p
            data-testid="contact-visibility"
            className={`rounded-xl px-3 py-2 text-xs font-semibold ring-1 ${
              reachable && saved.linked ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'
            }`}
          >
            {t(`insurance.contactDetails.${!reachable ? 'visibleEmpty' : saved.linked ? 'visibleYes' : 'visibleNotLinked'}`)}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.map((field) => {
              const invalid = problems.includes(field.id as InsurerContactProblem);
              return (
                <div key={field.id}>
                  <label className="block text-xs font-semibold text-slate-600">
                    {t(`insurance.contactDetails.${field.id}`)}
                    <input
                      type={field.type}
                      dir={field.ltr ? 'ltr' : 'auto'}
                      value={form[field.id]}
                      maxLength={INSURER_CONTACT_LIMITS[field.id]}
                      aria-invalid={invalid}
                      aria-describedby={`insurer-contact-${field.id}-help`}
                      onChange={(event) => {
                        const value = event.target.value;
                        setMessage(null);
                        setForm((current) => (current ? { ...current, [field.id]: value } : current));
                      }}
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-start text-sm font-normal text-slate-900 outline-none focus:border-blue-400 ${
                        invalid ? 'border-rose-400' : 'border-slate-200'
                      }`}
                    />
                  </label>
                  <p id={`insurer-contact-${field.id}-help`} className={`mt-1 text-[11px] ${invalid ? 'text-rose-700' : 'text-slate-500'}`}>
                    {t(`insurance.contactDetails.${invalid ? 'invalid' : 'help'}.${field.id}`)}
                  </p>
                </div>
              );
            })}
          </div>
          {saveError ? (
            <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {saveError}
            </div>
          ) : null}
          {message ? (
            <div role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {message}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy || !changed || problems.length > 0}
              className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-bold text-white hover:bg-[#162c48] disabled:opacity-50"
            >
              {t(busy ? 'insurance.contactDetails.saving' : 'insurance.contactDetails.save')}
            </button>
            {saved.updated_at ? (
              <span className="text-xs text-slate-500">
                {t('insurance.contactDetails.updated', { date: formatClinicDate(saved.updated_at, i18n.language) })}
              </span>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
};
