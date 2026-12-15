import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Building2, Link2, Plus, RefreshCcw, Stethoscope, UserPlus } from 'lucide-react';
import { DhaLicenceReviewPanel } from '../../components/admin/DhaLicenceReview';
import {
  fetchAdminClinicDoctors,
  linkDoctorToClinic,
  onboardClinic,
  setClinicStatus,
  useAdminClinicList,
  useAdminUnlinkedDoctorList,
} from '../../hooks';
import type { AdminClinicListRow, AdminUnlinkedDoctorListRow } from '../../hooks';
import { AdminSearchPicker } from './AdminSearchPicker';
import { adminActionErrorMessage } from './admin-errors';
import { ReasonDialog } from './ReasonDialog';
import { formatLocaleCurrency, formatLocaleDigits } from '../../lib/i18n-ui';
import type { AdminClinicDoctorRecord, AdminClinicRecord } from '../../types';

/** QA-497: emails, phone and licence numbers read left to right on the Arabic page too. */
const LTR_FIELDS = new Set(['phone', 'email', 'license_number', 'admin_email']);

/** Keeps an email left to right inside an Arabic drop-down option (options can't take dir). */
const ltr = (value: string) => `\u2066${value}\u2069`;

const emptyForm = {
  name_en: '',
  name_ar: '',
  address: '',
  city: 'Dubai',
  phone: '',
  email: '',
  license_number: '',
  admin_name: '',
  admin_email: '',
};

/**
 * QA-496: the Clinics page body. It is shown inside the admin frame (AdminClinics in Portal.tsx),
 * not the old frame with its own menu, and it holds the clinic licence panel (moved from Doctors).
 */
export const ClinicsView = () => {
  const { t, i18n } = useTranslation('common');
  const isArabic = i18n.language.startsWith('ar');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  // QA-497: 50 clinics at a time, searched on the server (the page loaded every clinic).
  const list = useAdminClinicList(debouncedSearch);
  const { rows: clinics, loading, error, refetch } = list;
  const left = list.total - clinics.length;
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);

  const [showOnboard, setShowOnboard] = useState(false);
  const [showMigrate, setShowMigrate] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedClinicId, setSelectedClinicId] = useState<string | null>(null);
  const [selectedClinicName, setSelectedClinicName] = useState<string | null>(null);
  const [clinicDoctors, setClinicDoctors] = useState<AdminClinicDoctorRecord[]>([]);
  const [doctorsError, setDoctorsError] = useState(false);
  const [doctorsReloadKey, setDoctorsReloadKey] = useState(0);
  const [doctorsLoading, setDoctorsLoading] = useState(false);
  const [migrateDoctor, setMigrateDoctor] = useState<AdminUnlinkedDoctorListRow | null>(null);
  const [migrateClinic, setMigrateClinic] = useState<AdminClinicListRow | null>(null);
  const [migrateReason, setMigrateReason] = useState('');
  const [migrateError, setMigrateError] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<AdminClinicRecord | null>(null);

  useEffect(() => {
    if (!selectedClinicId) {
      setClinicDoctors([]);
      return;
    }
    // QA-495: a failed load shows a plain message with Try again (it was not handled).
    let cancelled = false;
    setDoctorsLoading(true);
    setDoctorsError(false);
    void fetchAdminClinicDoctors(selectedClinicId)
      .then((rows) => {
        if (!cancelled) setClinicDoctors(rows);
      })
      .catch((caught: unknown) => {
        console.error('[admin] clinic doctors failed to load:', caught);
        if (!cancelled) {
          setClinicDoctors([]);
          setDoctorsError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setDoctorsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClinicId, doctorsReloadKey]);

  const selectedClinic = clinics.find((c) => c.facility_id === selectedClinicId) ?? null;
  const selectClinic = (id: string, name: string) => {
    setSelectedClinicId(id);
    setSelectedClinicName(name);
  };

  const handleOnboard = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await onboardClinic(form);
      setMessage(
        result.admin_linked
          ? t('admin.clinics.onboardSuccessLinked')
          : t('admin.clinics.onboardSuccess'),
      );
      setShowOnboard(false);
      setForm(emptyForm);
      refetch();
      selectClinic(result.facility_id, form.name_en);
    } catch (err) {
      // QA-493: plain messages (e.g. the admin email belongs to a non-clinic account).
      setMessage(adminActionErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  // QA-494: suspend / reactivate needs a confirmation and a reason (audited by the database).
  const confirmStatus = async (clinic: AdminClinicRecord, reason: string) => {
    await setClinicStatus(clinic.facility_id, !clinic.is_active, reason);
    setMessage(clinic.is_active ? t('admin.clinics.suspendedSuccess') : t('admin.clinics.reactivatedSuccess'));
    refetch();
  };

  const handleMigrate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!migrateClinic || !migrateDoctor || !migrateReason.trim()) return;
    const migrateClinicId = migrateClinic.facility_id;
    setSubmitting(true);
    setMessage(null);
    setMigrateError(null);
    try {
      await linkDoctorToClinic(migrateClinicId, migrateDoctor.doctor_user_id, migrateReason);
      setMessage(t('admin.clinics.migrateSuccess'));
      setShowMigrate(false);
      setMigrateDoctor(null);
      setMigrateReason('');
      refetch();
      if (selectedClinicId === migrateClinicId) {
        setDoctorsReloadKey((key) => key + 1);
      }
    } catch (err) {
      // QA-494: the message shows in the form, plain and translated.
      setMigrateError(adminActionErrorMessage(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const displayName = (clinic: AdminClinicRecord) =>
    isArabic ? clinic.name_ar ?? clinic.name_en ?? clinic.name : clinic.name_en ?? clinic.name;

  return (
    <div className="space-y-5">
      <div className="mb-5">
        <h1 className="font-['Plus_Jakarta_Sans'] text-3xl font-bold text-slate-900">{t('admin.clinics.title')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('admin.clinics.subtitle')}</p>
      </div>
      {error ? (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
        >
          {t('admin.clinics.loadFailed')}
          <button type="button" onClick={refetch} className="ms-2 font-semibold underline">
            {t('clinic.actions.retry')}
          </button>
        </div>
      ) : null}

      {message ? (
        <div className="mb-6 rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">
          {message}
        </div>
      ) : null}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('admin.portal.clinics.list.searchLabel')}
          placeholder={t('admin.clinics.search')}
          className="w-full max-w-md rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
        />
        <button
          type="button"
          onClick={() => {
            // QA-497: start from the clinic that is open in the doctors panel, if any.
            if (selectedClinic) setMigrateClinic(selectedClinic);
            setShowMigrate(true);
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700"
        >
          <Link2 className="h-4 w-4" />
          {t('admin.clinics.migrateDoctor')}
        </button>
        <button
          type="button"
          onClick={() => setShowOnboard(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          {t('admin.clinics.onboardClinic')}
        </button>
        <button
          type="button"
          onClick={refetch}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600"
        >
          <RefreshCcw className="h-4 w-4" />
          {t('clinic.actions.retry')}
        </button>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <section className="space-y-4">
          {loading && clinics.length === 0 ? (
            <p className="text-sm text-slate-500">{t('admin.clinics.loading')}</p>
          ) : error ? null : clinics.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-sm text-slate-500">
              {debouncedSearch.trim() ? t('admin.portal.clinics.list.noMatch') : t('admin.clinics.empty')}
            </div>
          ) : (
            clinics.map((clinic) => (
              <article
                key={clinic.facility_id}
                className={`rounded-2xl border bg-white p-5 shadow-sm transition ${
                  selectedClinicId === clinic.facility_id
                    ? 'border-teal-300 ring-2 ring-teal-100'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-900">{displayName(clinic)}</h3>
                      <p className="text-sm text-slate-500">
                        {[clinic.city, clinic.organization_name].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      clinic.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {clinic.is_active ? t('admin.clinics.active') : t('admin.clinics.suspended')}
                  </span>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                  <div>
                    <dt className="text-xs uppercase text-slate-400">{t('admin.clinics.doctors')}</dt>
                    <dd className="font-mono font-semibold text-slate-900">{digits(clinic.doctor_count)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase text-slate-400">{t('admin.clinics.admins')}</dt>
                    <dd className="font-mono font-semibold text-slate-900">{digits(clinic.admin_count)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase text-slate-400">{t('admin.clinics.pendingInvites')}</dt>
                    <dd className="font-mono font-semibold text-slate-900">{digits(clinic.pending_invitations)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase text-slate-400">{t('admin.clinics.license')}</dt>
                    <dd dir="ltr" className="truncate text-start font-mono text-slate-700">
                      {clinic.license_number ?? '—'}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => selectClinic(clinic.facility_id, displayName(clinic))}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700"
                  >
                    {t('admin.clinics.viewDoctors')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMessage(null);
                      setStatusTarget(clinic);
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700"
                  >
                    {clinic.is_active ? t('admin.clinics.suspend') : t('admin.clinics.reactivate')}
                  </button>
                </div>
              </article>
            ))
          )}
          {clinics.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
              <span>{t('admin.portal.clinics.list.showing', { shown: clinics.length, count: list.total })}</span>
              {left > 0 ? (
                <button
                  type="button"
                  onClick={list.loadMore}
                  disabled={list.loadingMore}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {list.loadingMore
                    ? t('admin.portal.doctors.list.loadingMore')
                    : t('admin.portal.doctors.list.showMore', { count: left })}
                </button>
              ) : null}
            </div>
          ) : null}
        </section>

        <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <Stethoscope className="h-5 w-5 text-teal-600" />
            <h2 className="font-bold text-slate-900">
              {selectedClinic ? displayName(selectedClinic) : selectedClinicName ?? t('admin.clinics.doctorsPanel')}
            </h2>
          </div>
          {!selectedClinic ? (
            <p className="mt-3 text-sm text-slate-500">{t('admin.clinics.selectClinic')}</p>
          ) : doctorsLoading ? (
            <p className="mt-3 text-sm text-slate-500">{t('admin.clinics.loadingDoctors')}</p>
          ) : doctorsError ? (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-rose-700">
              {t('admin.portal.clinics.doctorsLoadFailed')}
              <button
                type="button"
                onClick={() => setDoctorsReloadKey((key) => key + 1)}
                className="font-semibold underline"
              >
                {t('admin.portal.doctors.list.retry')}
              </button>
            </div>
          ) : clinicDoctors.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">{t('admin.clinics.noDoctors')}</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {clinicDoctors.map((doctor) => (
                <li key={doctor.staff_id} className="py-3 text-sm">
                  <p className="font-semibold text-slate-900">{doctor.full_name}</p>
                  <p className="text-slate-500">
                    {doctor.specialization ?? (doctor.email ? <span dir="ltr">{doctor.email}</span> : '—')}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {t(`admin.portal.clinics.linkStatus.${doctor.invitation_status}`, {
                      defaultValue: t('admin.portal.clinics.linkStatus.other'),
                    })}
                    {doctor.consultation_fee != null
                      ? ` · ${formatLocaleCurrency(Number(doctor.consultation_fee), i18n.language)}`
                      : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <DhaLicenceReviewPanel />

      {showOnboard ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={(e) => void handleOnboard(e)}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-teal-600" />
              <h3 className="text-lg font-bold text-slate-900">{t('admin.clinics.onboardClinic')}</h3>
            </div>
            <p className="mt-2 text-sm text-slate-500">{t('admin.clinics.onboardHint')}</p>
            <p className="mt-1 text-xs text-slate-500">{t('admin.portal.clinics.adminEmailHint')}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['name_en', t('admin.clinics.fieldNameEn'), true],
                  ['name_ar', t('admin.clinics.fieldNameAr'), false],
                  ['address', t('admin.clinics.fieldAddress'), false],
                  ['city', t('admin.clinics.fieldCity'), false],
                  ['phone', t('admin.clinics.fieldPhone'), false],
                  ['email', t('admin.clinics.fieldEmail'), false],
                  ['license_number', t('admin.clinics.fieldLicense'), false],
                  ['admin_name', t('admin.clinics.fieldAdminName'), false],
                  ['admin_email', t('admin.clinics.fieldAdminEmail'), false],
                ] as const
              ).map(([key, label, required]) => (
                <label key={key} className="block text-sm">
                  <span className="font-medium text-slate-700">{label}</span>
                  <input
                    required={required}
                    dir={LTR_FIELDS.has(key) ? 'ltr' : undefined}
                    type={key === 'email' || key === 'admin_email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                    value={form[key]}
                    onChange={(e) => setForm((current) => ({ ...current, [key]: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </label>
              ))}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setShowOnboard(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600">
                {t('clinic.actions.cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {submitting ? t('clinic.actions.saving') : t('admin.clinics.createClinic')}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {showMigrate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={(e) => void handleMigrate(e)}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">{t('admin.clinics.migrateDoctor')}</h3>
            <p className="mt-2 text-sm text-slate-500">{t('admin.clinics.migrateHint')}</p>
            <div className="mt-4">
              <AdminSearchPicker<AdminClinicListRow>
                label={t('admin.portal.clinics.picker.clinicLabel')}
                searchLabel={t('admin.portal.clinics.picker.searchClinics')}
                searchPlaceholder={t('admin.portal.clinics.picker.searchClinicsPlaceholder')}
                chooseLabel={t('admin.clinics.chooseClinic')}
                useList={useAdminClinicList}
                rowKey="facility_id"
                optionLabel={displayName}
                value={migrateClinic}
                onChange={setMigrateClinic}
              />
            </div>
            <div className="mt-3">
              <AdminSearchPicker<AdminUnlinkedDoctorListRow>
                label={t('admin.clinics.unlinkedDoctor')}
                searchLabel={t('admin.portal.clinics.picker.searchDoctors')}
                searchPlaceholder={t('admin.portal.clinics.picker.searchDoctorsPlaceholder')}
                chooseLabel={t('admin.clinics.chooseDoctor')}
                useList={useAdminUnlinkedDoctorList}
                rowKey="doctor_user_id"
                optionLabel={(doctor) => (doctor.email ? `${doctor.full_name} (${ltr(doctor.email)})` : doctor.full_name)}
                value={migrateDoctor}
                onChange={setMigrateDoctor}
              />
            </div>
            <label className="mt-3 block text-sm">
              <span className="font-medium text-slate-700">{t('admin.portal.users.change.reason')}</span>
              <textarea
                required
                rows={2}
                maxLength={500}
                value={migrateReason}
                onChange={(e) => setMigrateReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </label>
            <p className="mt-1 text-xs text-slate-400">{t('admin.portal.users.change.reasonHint')}</p>
            {migrateError ? (
              <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {migrateError}
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowMigrate(false);
                  setMigrateError(null);
                }}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600"
              >
                {t('clinic.actions.cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {submitting ? t('clinic.actions.saving') : t('admin.clinics.linkDoctor')}
              </button>
            </div>
          </form>
        </div>
      ) : null}
      {statusTarget ? (
        <ReasonDialog
          title={t(statusTarget.is_active ? 'admin.portal.clinics.suspendTitle' : 'admin.portal.clinics.reactivateTitle', {
            name: displayName(statusTarget),
          })}
          body={t(statusTarget.is_active ? 'admin.portal.clinics.suspendBody' : 'admin.portal.clinics.reactivateBody')}
          confirmLabel={statusTarget.is_active ? t('admin.clinics.suspend') : t('admin.clinics.reactivate')}
          destructive={statusTarget.is_active}
          onConfirm={(reason) => confirmStatus(statusTarget, reason)}
          onClose={() => setStatusTarget(null)}
        />
      ) : null}
    </div>
  );
};
