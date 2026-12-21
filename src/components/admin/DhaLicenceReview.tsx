import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, X } from 'lucide-react';
import {
  recordDhaLicenceDecision,
  toDhaLicenceRow,
  useAdminClinicLicenceList,
  type DhaLicenceRow,
  type DhaLicenceSubjectType,
} from '../../hooks/use-admin-dha-licences';
import { useIsPhone } from '../../hooks/use-is-phone';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { DHA_LICENCE_STATUSES } from '../../lib/dha-licence';
import type { DhaLicenceStatus } from '../../types/database';

const STATUS_TONE: Record<DhaLicenceStatus, string> = {
  pending: 'bg-slate-100 text-slate-700',
  active: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-amber-50 text-amber-800',
  suspended: 'bg-rose-50 text-rose-700',
  rejected: 'bg-rose-50 text-rose-700',
};

export interface DhaLicenceTarget {
  subjectType: DhaLicenceSubjectType;
  subjectId: string;
  displayName: string;
  status?: DhaLicenceStatus;
  licenseNumber?: string | null;
  licenseExpiry?: string | null;
  evidence?: string | null;
}

interface DecisionFormProps {
  target: DhaLicenceTarget;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * QA-482: plain, translated messages for the database's reasons. The raw error goes to the
 * console only (the form showed the database's English text, or "[object Object]").
 */
const LICENCE_REASONS: Array<{ match: string; key: string }> = [
  { match: 'Only a super admin can record', key: 'admin.portal.licence.errors.noPermission' },
  { match: 'needs the licence number', key: 'admin.portal.licence.errors.needsNumber' },
  { match: 'expiry date that has not passed', key: 'admin.portal.licence.errors.needsFutureExpiry' },
  { match: 'needs evidence of the check', key: 'admin.portal.licence.errors.needsEvidence' },
  { match: 'Doctor profile not found', key: 'admin.portal.licence.errors.doctorNotFound' },
  { match: 'Clinic not found', key: 'admin.portal.licence.errors.clinicNotFound' },
];

const rawErrorText = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message ?? '');
  return String(error ?? '');
};

const licenceDecisionErrorKey = (error: unknown): string => {
  const raw = rawErrorText(error);
  console.error('[admin] licence decision failed:', raw);
  return LICENCE_REASONS.find((reason) => raw.includes(reason.match))?.key ?? 'admin.portal.licence.errors.saveFailed';
};

export function DhaLicenceDecisionForm({ target, onClose, onSaved }: DecisionFormProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DhaLicenceStatus>(target.status ?? 'pending');
  const [licenseNumber, setLicenseNumber] = useState(target.licenseNumber ?? '');
  const [licenseExpiry, setLicenseExpiry] = useState(target.licenseExpiry?.slice(0, 10) ?? '');
  const [evidence, setEvidence] = useState(target.evidence ?? '');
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

  const needsDetails = status === 'active';
  const required = needsDetails ? ' *' : '';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorKey(null);
    if (needsDetails && (!licenseNumber.trim() || !licenseExpiry || !evidence.trim())) {
      setErrorKey('admin.portal.licence.errors.activeNeedsDetails');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await recordDhaLicenceDecision({
        subjectType: target.subjectType,
        subjectId: target.subjectId,
        status,
        licenseNumber,
        licenseExpiry,
        evidence,
      });
      onSaved();
    } catch (err) {
      setErrorKey(licenceDecisionErrorKey(err));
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
        aria-labelledby="dha-decision-title"
        onSubmit={(event) => void submit(event)}
        className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 text-start shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="dha-decision-title" className="text-lg font-bold text-slate-900">
              {t('admin.portal.licence.title')}
            </h3>
            <p className="text-sm text-slate-500">{target.displayName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('admin.portal.licence.close')}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="block text-sm font-semibold text-slate-700">
          {t('admin.portal.licence.status')}
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as DhaLicenceStatus)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
          >
            {DHA_LICENCE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`admin.portal.licence.statuses.${value}`)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          {t('admin.portal.licence.number')}
          {required}
          <input
            value={licenseNumber}
            onChange={(event) => setLicenseNumber(event.target.value)}
            dir="ltr"
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
          />
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          {t('admin.portal.licence.expiry')}
          {required}
          <input
            type="date"
            value={licenseExpiry}
            onChange={(event) => setLicenseExpiry(event.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
          />
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          {t('admin.portal.licence.evidence')}
          {required}
          <textarea
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
            rows={3}
            placeholder={t('admin.portal.licence.evidencePlaceholder')}
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </label>

        {errorKey ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {t(errorKey)}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
            {t('admin.portal.licence.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            {saving ? t('admin.portal.licence.saving') : t('admin.portal.licence.save')}
          </button>
        </div>
      </form>
    </div>
  );
}


/**
 * QA-238: super admin review of real clinic DHA licences.
 * QA-481: clinics only. The doctor tab repeated the Doctors list (QA-476), which has its own
 * search, paging and licence tabs.
 */
export function DhaLicenceReviewPanel() {
  const { t, i18n } = useTranslation();
  const isPhone = useIsPhone();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  // QA-576: clinic licences only, 50 at a time, searched on the server.
  const list = useAdminClinicLicenceList(debouncedSearch);
  const { loading, error, refetch } = list;
  const [target, setTarget] = useState<DhaLicenceTarget | null>(null);

  const rows = list.rows.map(toDhaLicenceRow);
  const left = Math.max(list.total - rows.length, 0);
  const searching = debouncedSearch.trim() !== '';
  // QA-483: translated, Dubai dates in the page language, a plain error, phone cards.
  const date = (value: string | null) => (value ? formatClinicDate(value, i18n.language) : '—');
  const checked = (row: DhaLicenceRow) =>
    row.verifiedAt
      ? t('admin.portal.doctors.table.checkedByValue', { name: row.verifiedByName ?? '—', date: date(row.verifiedAt) })
      : '—';
  const statusPill = (row: DhaLicenceRow) => (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[row.status]}`}>
      {t(`admin.portal.licence.statuses.${row.status}`)}
    </span>
  );
  const recordButton = (row: DhaLicenceRow) => (
    <button
      type="button"
      onClick={() => open(row)}
      aria-label={t('admin.portal.clinicLicences.recordFor', { name: row.displayName || '—' })}
      className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
    >
      {t('admin.portal.clinicLicences.record')}
    </button>
  );

  const open = (row: DhaLicenceRow) =>
    setTarget({
      subjectType: row.subjectType,
      subjectId: row.subjectId,
      displayName: row.displayName,
      status: row.status,
      licenseNumber: row.licenseNumber,
      licenseExpiry: row.licenseExpiry,
      evidence: row.evidence,
    });

  return (
    <section
      data-testid="dha-licence-review"
      aria-labelledby="clinic-licences-title"
      className="space-y-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-teal-600" />
          <h2 id="clinic-licences-title" className="font-bold text-slate-900">
            {t('admin.portal.clinicLicences.title')}
          </h2>
        </div>
      </div>
      <p className="text-xs text-slate-500">{t('admin.portal.clinicLicences.note')}</p>
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={t('admin.portal.clinicLicences.searchLabel')}
        placeholder={t('admin.portal.clinicLicences.searchPlaceholder')}
        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500 sm:max-w-sm"
      />

      {loading ? (
        <div className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-10 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-700">
          {t('admin.portal.clinicLicences.loadFailed')}
          <button type="button" onClick={() => refetch()} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : rows.length === 0 ? (
        searching ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-500">
            <span>{t('admin.portal.clinics.list.noMatch')}</span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDebouncedSearch('');
              }}
              className="font-semibold text-teal-700 underline"
            >
              {t('admin.portal.doctors.list.reset')}
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-500">{t('admin.portal.clinicLicences.empty')}</p>
        )
      ) : isPhone ? (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={`${row.subjectType}-${row.subjectId}`} className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold text-slate-800">{row.displayName || '—'}</p>
                {statusPill(row)}
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-slate-500">{t('admin.portal.clinicLicences.licence')}</dt>
                <dd className="text-end font-mono text-slate-700" dir="ltr">
                  {row.licenseNumber ?? '—'}
                </dd>
                <dt className="text-slate-500">{t('admin.portal.clinicLicences.expiry')}</dt>
                <dd className="text-end text-slate-700">{date(row.licenseExpiry)}</dd>
                <dt className="text-slate-500">{t('admin.portal.clinicLicences.checked')}</dt>
                <dd className="text-end text-slate-700">{checked(row)}</dd>
                <dt className="text-slate-500">{t('admin.portal.clinicLicences.badge')}</dt>
                <dd className="text-end text-slate-700">
                  {t(row.badgeVisible ? 'admin.portal.clinicLicences.shown' : 'admin.portal.clinicLicences.hidden')}
                </dd>
              </dl>
              <div className="mt-3 flex justify-end">{recordButton(row)}</div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-start text-xs uppercase text-slate-400 rtl:tracking-normal">
              <tr>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.name')}</th>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.status')}</th>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.licence')}</th>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.expiry')}</th>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.checked')}</th>
                <th className="px-2 py-2 text-start">{t('admin.portal.clinicLicences.badge')}</th>
                <th className="px-2 py-2 text-end">
                  <span className="sr-only">{t('admin.portal.doctors.table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.subjectType}-${row.subjectId}`} className="border-t border-slate-100">
                  <td className="px-2 py-2 font-semibold text-slate-800">{row.displayName || '—'}</td>
                  <td className="px-2 py-2">{statusPill(row)}</td>
                  <td className="px-2 py-2 font-mono text-xs text-slate-600" dir="ltr">
                    {row.licenseNumber ?? '—'}
                  </td>
                  <td className="px-2 py-2 text-slate-600">{date(row.licenseExpiry)}</td>
                  <td className="px-2 py-2 text-xs text-slate-500">{checked(row)}</td>
                  <td className="px-2 py-2 text-xs">
                    {t(row.badgeVisible ? 'admin.portal.clinicLicences.shown' : 'admin.portal.clinicLicences.hidden')}
                  </td>
                  <td className="px-2 py-2 text-end">{recordButton(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && rows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>{t('admin.portal.clinics.list.showing', { shown: rows.length, count: list.total })}</span>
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

      {target ? (
        <DhaLicenceDecisionForm
          target={target}
          onClose={() => setTarget(null)}
          onSaved={() => {
            setTarget(null);
            refetch();
          }}
        />
      ) : null}
    </section>
  );
}
