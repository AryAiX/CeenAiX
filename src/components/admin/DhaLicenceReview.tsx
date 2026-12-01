import { useState, type FormEvent } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import {
  recordDhaLicenceDecision,
  useAdminDhaLicences,
  type DhaLicenceRow,
  type DhaLicenceSubjectType,
} from '../../hooks/use-admin-dha-licences';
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

export function DhaLicenceDecisionForm({ target, onClose, onSaved }: DecisionFormProps) {
  const [status, setStatus] = useState<DhaLicenceStatus>(target.status ?? 'pending');
  const [licenseNumber, setLicenseNumber] = useState(target.licenseNumber ?? '');
  const [licenseExpiry, setLicenseExpiry] = useState(target.licenseExpiry?.slice(0, 10) ?? '');
  const [evidence, setEvidence] = useState(target.evidence ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsDetails = status === 'active';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (needsDetails && (!licenseNumber.trim() || !licenseExpiry || !evidence.trim())) {
      setError('An active licence needs the licence number, expiry date and evidence of the check.');
      return;
    }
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
      setError(err instanceof Error ? err.message : 'The decision could not be saved.');
    } finally {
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
        className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="dha-decision-title" className="text-lg font-bold text-slate-900">
              DHA licence decision
            </h3>
            <p className="text-sm text-slate-500">{target.displayName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="block text-sm font-semibold text-slate-700">
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as DhaLicenceStatus)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
          >
            {DHA_LICENCE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABEL[value]}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          Licence number{needsDetails ? ' *' : ''}
          <input
            value={licenseNumber}
            onChange={(event) => setLicenseNumber(event.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 font-mono text-sm"
          />
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          Licence expiry{needsDetails ? ' *' : ''}
          <input
            type="date"
            value={licenseExpiry}
            onChange={(event) => setLicenseExpiry(event.target.value)}
            className="mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm"
          />
        </label>

        <label className="block text-sm font-semibold text-slate-700">
          Evidence{needsDetails ? ' *' : ''}
          <textarea
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
            rows={3}
            placeholder="Where and how the licence was checked (e.g. Sheryan lookup against the Emirates ID, reference number)"
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </label>

        {error ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save decision'}
          </button>
        </div>
      </form>
    </div>
  );
}

const formatDate = (value: string | null) => (value ? value.slice(0, 10) : '—');

/** QA-238: super admin review of real doctor and clinic DHA licences. */
export function DhaLicenceReviewPanel() {
  const { data, loading, error, refetch } = useAdminDhaLicences();
  const [tab, setTab] = useState<DhaLicenceSubjectType>('doctor');
  const [target, setTarget] = useState<DhaLicenceTarget | null>(null);

  const rows = (data ?? []).filter((row) => row.subjectType === tab);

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
          <h2 className="font-bold text-slate-900">DHA licence review</h2>
        </div>
        <div className="flex gap-1 rounded-xl bg-slate-100 p-1 text-sm">
          {(['doctor', 'facility'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              aria-pressed={tab === value}
              className={`rounded-lg px-3 py-1 font-semibold ${tab === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
            >
              {value === 'doctor' ? 'Doctors' : 'Clinics'}
            </button>
          ))}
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
