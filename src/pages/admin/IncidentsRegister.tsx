import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { recordIncident, updateIncident } from '../../hooks';
import { clinicWallTimeToUtcIso, formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import type { AdminIncident } from '../../types';
import { adminActionErrorMessage } from './admin-errors';
import { ReasonDialog } from './ReasonDialog';

const SEVERITIES: AdminIncident['severity'][] = ['low', 'medium', 'high', 'critical'];
const STATUSES: AdminIncident['status'][] = ['open', 'investigating', 'mitigated', 'closed'];

const SEVERITY_TONE: Record<AdminIncident['severity'], string> = {
  low: 'bg-slate-100 text-slate-700 ring-slate-200',
  medium: 'bg-amber-50 text-amber-700 ring-amber-200',
  high: 'bg-rose-50 text-rose-700 ring-rose-200',
  critical: 'bg-rose-600 text-white ring-rose-700',
};
const STATUS_TONE: Record<AdminIncident['status'], string> = {
  open: 'bg-amber-50 text-amber-700 ring-amber-200',
  investigating: 'bg-blue-50 text-blue-700 ring-blue-200',
  mitigated: 'bg-teal-50 text-teal-700 ring-teal-200',
  closed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

const pill = 'rounded-full px-2 py-0.5 text-xs font-semibold ring-1';
const fieldClass = 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-400 focus:outline-none';

/** QA-502: record an incident (title, summary, severity, Dubai detection time, affected, reported). */
const RecordIncidentDialog = ({ onSaved, onClose }: { onSaved: () => void; onClose: () => void }) => {
  const { t } = useTranslation();
  const titleId = useId();
  const summaryHintId = useId();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<AdminIncident['severity']>('medium');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [affected, setAffected] = useState('0');
  const [reported, setReported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const affectedCount = Number(affected);
  const timeHalfSet = (date === '') !== (time === '');
  const canSave =
    !busy &&
    title.trim() !== '' &&
    summary.trim() !== '' &&
    !timeHalfSet &&
    affected !== '' &&
    Number.isInteger(affectedCount) &&
    affectedCount >= 0;

  const save = async () => {
    if (!canSave) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await recordIncident({
        title,
        summary,
        severity,
        detectedAt: date && time ? clinicWallTimeToUtcIso(date, time) : null,
        affectedRecords: affectedCount,
        regulatorReported: reported,
      });
      busyRef.current = false;
      onSaved();
      onClose();
    } catch (caught) {
      busyRef.current = false;
      setError(adminActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t('admin.portal.incidents.record.title')}
        </h3>
        <p className="mt-1 text-sm text-slate-500">{t('admin.portal.incidents.record.hint')}</p>
        <div className="mt-4 space-y-3 text-sm">
          <label className="block">
            <span className="font-semibold text-slate-700">{t('admin.portal.incidents.record.fieldTitle')}</span>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={fieldClass} />
          </label>
          <div>
            <label className="block">
              <span className="font-semibold text-slate-700">{t('admin.portal.incidents.record.fieldSummary')}</span>
              <textarea
                rows={3}
                value={summary}
                maxLength={2000}
                aria-describedby={summaryHintId}
                onChange={(e) => setSummary(e.target.value)}
                className={fieldClass}
              />
            </label>
            <p id={summaryHintId} className="mt-1 text-xs text-slate-400">
              {t('admin.portal.incidents.record.summaryHint')}
            </p>
          </div>
          <label className="block">
            <span className="font-semibold text-slate-700">{t('admin.portal.incidents.fieldSeverity')}</span>
            <select value={severity} onChange={(e) => setSeverity(e.target.value as AdminIncident['severity'])} className={fieldClass}>
              {SEVERITIES.map((value) => (
                <option key={value} value={value}>
                  {t(`admin.portal.incidents.severity.${value}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-semibold text-slate-700">{t('admin.portal.incidents.record.fieldDate')}</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-700">{t('admin.portal.incidents.record.fieldTime')}</span>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={fieldClass} />
            </label>
          </div>
          <p className="text-xs text-slate-400">
            {timeHalfSet ? t('admin.portal.incidents.record.timeBoth') : t('admin.portal.incidents.record.timeHint')}
          </p>
          <label className="block">
            <span className="font-semibold text-slate-700">{t('admin.portal.incidents.fieldAffected')}</span>
            <input
              type="number"
              min={0}
              step={1}
              value={affected}
              onChange={(e) => setAffected(e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={reported} onChange={(e) => setReported(e.target.checked)} />
            <span className="text-slate-700">{t('admin.portal.incidents.fieldReported')}</span>
          </label>
        </div>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {t('admin.portal.users.change.cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="flex-1 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? t('admin.portal.users.change.saving') : t('admin.portal.incidents.record.save')}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};

/**
 * QA-502: the incidents register on DHA Compliance. Admins record an incident and change its
 * status with a reason; the database saves both in the audit log. Severity and status in words,
 * times in Dubai time.
 */
export const IncidentsRegister = ({ incidents, onChanged }: { incidents: AdminIncident[]; onChanged: () => void }) => {
  const { t, i18n } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [target, setTarget] = useState<AdminIncident | null>(null);
  const [nextStatus, setNextStatus] = useState<AdminIncident['status']>('investigating');
  const [nextReported, setNextReported] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const when = (value: string) => `${formatClinicDate(value, i18n.language)} · ${formatClinicTime(value, i18n.language)}`;
  const openChange = (incident: AdminIncident) => {
    setMessage(null);
    setTarget(incident);
    setNextStatus(STATUSES.find((value) => value !== incident.status) ?? 'investigating');
    setNextReported(incident.regulator_reported);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold">{t('admin.portal.incidents.title')}</h2>
        <button
          type="button"
          onClick={() => {
            setMessage(null);
            setRecording(true);
          }}
          className="rounded-xl bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          {t('admin.portal.incidents.record.open')}
        </button>
      </div>
      {message ? (
        <p role="status" className="mb-3 rounded-xl bg-teal-50 px-3 py-2 text-sm text-teal-800">
          {message}
        </p>
      ) : null}
      <ul className="space-y-3">
        {incidents.map((incident) => (
          <li key={incident.id} className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-100">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold text-slate-900">{incident.title}</h3>
                <p className="mt-1 text-sm text-slate-600">{incident.summary}</p>
                <p className="mt-2 text-xs text-slate-500">
                  {t('admin.portal.incidents.detected', { when: when(incident.detected_at) })}
                  {incident.resolved_at ? ` · ${t('admin.portal.incidents.resolved', { when: when(incident.resolved_at) })}` : ''}
                  {` · ${t('admin.portal.incidents.affected', {
                    count: incident.affected_records,
                    formatted: formatLocaleDigits(incident.affected_records, i18n.language),
                  })}`}
                  {incident.regulator_reported ? ` · ${t('admin.portal.incidents.reported')}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`${pill} ${SEVERITY_TONE[incident.severity]}`}>
                  {t(`admin.portal.incidents.severity.${incident.severity}`)}
                </span>
                <span className={`${pill} ${STATUS_TONE[incident.status]}`}>
                  {t(`admin.portal.incidents.status.${incident.status}`)}
                </span>
                <button
                  type="button"
                  onClick={() => openChange(incident)}
                  aria-label={t('admin.portal.incidents.change.openFor', { title: incident.title })}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t('admin.portal.incidents.change.open')}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {incidents.length === 0 ? (
        <div className="rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500">{t('admin.portal.incidents.empty')}</div>
      ) : null}

      {recording ? (
        <RecordIncidentDialog
          onSaved={() => {
            setMessage(t('admin.portal.incidents.record.saved'));
            onChanged();
          }}
          onClose={() => setRecording(false)}
        />
      ) : null}
      {target ? (
        <ReasonDialog
          title={t('admin.portal.incidents.change.title', { title: target.title })}
          body={t('admin.portal.incidents.change.body', {
            status: t(`admin.portal.incidents.status.${target.status}`),
          })}
          confirmLabel={t('admin.portal.incidents.change.confirm')}
          ready={nextStatus !== target.status || nextReported !== target.regulator_reported}
          onConfirm={async (reason) => {
            await updateIncident(target.id, nextStatus, reason, nextReported);
            setMessage(t('admin.portal.incidents.change.saved'));
            onChanged();
          }}
          onClose={() => setTarget(null)}
        >
          <label className="block text-sm">
            <span className="font-semibold text-slate-700">{t('admin.portal.incidents.change.newStatus')}</span>
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as AdminIncident['status'])}
              className={fieldClass}
            >
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(`admin.portal.incidents.status.${value}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={nextReported} onChange={(e) => setNextReported(e.target.checked)} />
            <span className="text-slate-700">{t('admin.portal.incidents.fieldReported')}</span>
          </label>
        </ReasonDialog>
      ) : null}
    </section>
  );
};
