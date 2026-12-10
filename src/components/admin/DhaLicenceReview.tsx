import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, X } from 'lucide-react';
import {
  recordDhaLicenceDecision,
  useAdminDhaLicences,
  type DhaLicenceRow,
  type DhaLicenceSubjectType,
} from '../../hooks/use-admin-dha-licences';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { DHA_LICENCE_STATUSES } from '../../lib/dha-licence';
import type { DhaLicenceStatus } from '../../types/database';

const STATUS_LABEL: Record<DhaLicenceStatus, string> = {
  pending: 'Pending',
  active: 'Active',
  expired: 'Expired',
  suspended: 'Suspended',
  rejected: 'Rejected',
};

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

/** QA-481: Dubai date (it was the first 10 characters of the UTC timestamp). */
const formatDate = (value: string | null) => (value ? formatClinicDate(value, 'en') : '—');

/**
 * QA-238: super admin review of real clinic DHA licences.
 * QA-481: clinics only. The doctor tab repeated the Doctors list (QA-476), which has its own
 * search, paging and licence tabs.
 */
export function DhaLicenceReviewPanel() {
  const { data, loading, error, refetch } = useAdminDhaLicences();
  const [target, setTarget] = useState<DhaLicenceTarget | null>(null);

  const rows = (data ?? []).filter((row) => row.subjectType === 'facility');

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
    <section data-testid="dha-licence-review" className="space-y-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-teal-600" />
          <h2 className="font-bold text-slate-900">Clinic DHA licences</h2>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        The badge shows only when the licence is active and its expiry date has not passed. Expired licences are set
        to Expired every night.
      </p>

      {loading ? (
        <div className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-10 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing to review.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-start text-xs uppercase text-slate-400">
              <tr>
                <th className="px-2 py-2 text-start">Name</th>
                <th className="px-2 py-2 text-start">Status</th>
                <th className="px-2 py-2 text-start">Licence</th>
                <th className="px-2 py-2 text-start">Expiry</th>
                <th className="px-2 py-2 text-start">Verified</th>
                <th className="px-2 py-2 text-start">Badge</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.subjectType}-${row.subjectId}`} className="border-t border-slate-100">
                  <td className="px-2 py-2 font-semibold text-slate-800">{row.displayName || '—'}</td>
                  <td className="px-2 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[row.status]}`}>
                      {STATUS_LABEL[row.status]}
                    </span>
                  </td>
                  <td className="px-2 py-2 font-mono text-xs text-slate-600">{row.licenseNumber ?? '—'}</td>
                  <td className="px-2 py-2 text-slate-600">{formatDate(row.licenseExpiry)}</td>
                  <td className="px-2 py-2 text-xs text-slate-500">
                    {row.verifiedAt ? `${row.verifiedByName ?? '—'} · ${formatDate(row.verifiedAt)}` : '—'}
                  </td>
                  <td className="px-2 py-2 text-xs">{row.badgeVisible ? 'Shown' : 'Hidden'}</td>
                  <td className="px-2 py-2 text-end">
                    <button
                      type="button"
                      onClick={() => open(row)}
                      className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Record decision
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
