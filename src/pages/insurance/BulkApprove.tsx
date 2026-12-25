import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ListChecks } from 'lucide-react';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { formatLocaleCurrency, formatLocaleDigits } from '../../lib/i18n-ui';
import {
  BULK_APPROVE_MAX,
  BULK_APPROVE_REASON_MAX_LENGTH,
  bulkApprovePreAuthorizations,
  bulkReasonKey,
  loadBulkApprovalList,
  type BulkApprovalList,
  type BulkApprovalResult,
  type BulkLeftOutRow,
  type BulkReadyRow,
} from './bulk-approve';

const B = 'insurance.bulkApprove';
const secondaryButton =
  'rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60';
const approveButton =
  'rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60';

const LeftOutList = ({ rows }: { rows: BulkLeftOutRow[] }) => {
  const { t } = useTranslation();
  return (
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
      {rows.map((row) => (
        <li key={row.id} data-testid="bulk-left-out" className="px-3 py-2 text-sm">
          {row.ref ? (
            <p className="font-semibold text-slate-800">
              <bdi className="font-mono text-xs">{row.ref}</bdi> · <bdi>{row.patient}</bdi>
            </p>
          ) : null}
          <p className="text-xs text-amber-800">{row.reasons.map((reason) => t(bulkReasonKey(reason))).join(' ')}</p>
        </li>
      ))}
    </ul>
  );
};

const RowDetails = ({ row }: { row: BulkReadyRow }) => {
  const { t, i18n } = useTranslation();
  const overdue = Date.parse(row.due_at) < Date.now();
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold text-slate-900">
          <bdi>{row.patient}</bdi> <bdi className="font-mono text-xs font-normal text-slate-500">{row.ref}</bdi>
        </span>
        <span className="font-mono text-sm font-bold text-slate-800">{formatLocaleCurrency(row.amount, i18n.language)}</span>
      </span>
      <span className="block text-sm text-slate-700">
        <bdi>{row.procedure}</bdi> <bdi className="font-mono text-xs text-slate-500">{row.icd}</bdi>
      </span>
      <span className="block text-xs text-slate-500">
        <bdi>{row.clinician}</bdi> · <bdi>{row.provider}</bdi> · <bdi>{row.coverage}</bdi>
      </span>
      <span className={`block text-xs ${overdue ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
        {t(overdue ? `${B}.overdueSince` : `${B}.dueAt`, {
          when: `${formatClinicDate(row.due_at, i18n.language)}, ${formatClinicTime(row.due_at, i18n.language)}`,
        })}
      </span>
    </span>
  );
};

const BulkApproveDialog = ({ organizationId, onClose }: { organizationId: string; onClose: (changed: boolean) => void }) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const reasonId = useId();
  const number = (value: number) => formatLocaleDigits(value, i18n.language);
  const [list, setList] = useState<BulkApprovalList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [documentsChecked, setDocumentsChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<BulkApprovalResult | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    setList(null);
    try {
      setList(await loadBulkApprovalList(organizationId));
    } catch (error) {
      console.error('[insurance] bulk approval list failed:', error);
      setLoadFailed(true);
    }
  }, [organizationId]);
  useEffect(() => {
    void load();
  }, [load]);

  // After a failed answer some rows may still have been approved, so the page reloads then too.
  const closeRef = useRef(() => {});
  closeRef.current = () => {
    if (!busy) onClose(result !== null || failed);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  const step = result ? 'result' : confirming ? 'confirm' : 'choose';
  useEffect(() => {
    titleRef.current?.focus();
  }, [step]);

  const chosenRows = useMemo(() => (list?.ready ?? []).filter((row) => chosen.includes(row.id)), [list, chosen]);
  const total = chosenRows.reduce((sum, row) => sum + row.amount, 0);
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows = list?.ready ?? [];
    if (!query) return rows;
    return rows.filter((row) =>
      [row.ref, row.patient, row.clinician, row.provider, row.procedure].some((value) => value.toLowerCase().includes(query))
    );
  }, [list, search]);
  const full = chosen.length >= BULK_APPROVE_MAX;
  const canApprove = !busy && chosenRows.length > 0 && reason.trim() !== '' && documentsChecked;

  const approve = async () => {
    if (!canApprove) return;
    setBusy(true);
    setFailed(false);
    try {
      setResult(await bulkApprovePreAuthorizations(organizationId, chosenRows, reason, documentsChecked));
    } catch (error) {
      console.error('[insurance] bulk approval failed:', error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const body = result ? (
    <>
      <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
        {t(`${B}.approvedSummary`, {
          count: number(result.approved.length),
          total: formatLocaleCurrency(result.approved.reduce((sum, row) => sum + row.amount, 0), i18n.language),
        })}
      </p>
      {result.left_out.length > 0 ? (
        <section className="mt-4">
          <h4 className="mb-2 text-sm font-bold text-slate-900">{t(`${B}.notApproved`, { count: number(result.left_out.length) })}</h4>
          <LeftOutList rows={result.left_out} />
        </section>
      ) : null}
    </>
  ) : loadFailed ? (
    <div role="alert" className="rounded-xl bg-red-50 px-3 py-3 text-sm text-red-700">
      <p>{t(`${B}.loadFailed`)}</p>
      <button type="button" onClick={() => void load()} className="mt-2 font-bold underline">
        {t('insurance.errors.tryAgain')}
      </button>
    </div>
  ) : !list ? (
    <p role="status" className="py-8 text-center text-sm text-slate-500">
      {t(`${B}.loading`)}
    </p>
  ) : confirming ? (
    <>
      <p className="text-sm text-slate-600">{t(`${B}.confirmIntro`)}</p>
      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
        {chosenRows.map((row) => (
          <li key={row.id} data-testid="bulk-confirm-row" className="flex px-3 py-2">
            <RowDetails row={row} />
          </li>
        ))}
      </ul>
      <p data-testid="bulk-total" className="mt-3 text-sm font-bold text-slate-900">
        {t(`${B}.totalLine`, { count: number(chosenRows.length), total: formatLocaleCurrency(total, i18n.language) })}
      </p>
      <label htmlFor={reasonId} className="mt-4 block text-sm font-semibold text-slate-700">
        {t(`${B}.reasonLabel`)}
      </label>
      <textarea
        id={reasonId}
        rows={3}
        required
        maxLength={BULK_APPROVE_REASON_MAX_LENGTH}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
      />
      <p className="text-xs text-slate-500">{t(`${B}.reasonHint`)}</p>
      <label className="mt-3 flex items-start gap-2 text-sm text-slate-800">
        <input
          type="checkbox"
          checked={documentsChecked}
          onChange={(event) => setDocumentsChecked(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        {t(`${B}.documentsChecked`)}
      </label>
      {failed ? (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {t(`${B}.approveFailed`)}
        </p>
      ) : null}
    </>
  ) : (
    <>
      <p className="text-sm text-slate-600">{t(`${B}.intro`, { max: number(BULK_APPROVE_MAX) })}</p>
      {list.unmatched_alerts > 0 ? (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t(`${B}.unmatchedAlerts`, { count: number(list.unmatched_alerts) })}
        </p>
      ) : null}
      {list.ready.length === 0 ? (
        <p className="mt-4 rounded-xl border border-slate-100 px-3 py-6 text-center text-sm text-slate-500">{t(`${B}.empty`)}</p>
      ) : (
        <>
          <input
            type="search"
            aria-label={t('insurance.preAuthPage.searchLabel')}
            placeholder={t('insurance.preAuthPage.searchPlaceholder')}
            value={search}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            onChange={(event) => setSearch(event.target.value)}
            className="mt-4 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
          />
          <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {visible.map((row) => {
              const checked = chosen.includes(row.id);
              return (
                <li key={row.id} data-testid="bulk-ready">
                  <label className={`flex items-start gap-3 px-3 py-2 ${checked ? 'bg-emerald-50/60' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={full && !checked}
                      onChange={() =>
                        setChosen((current) => (checked ? current.filter((id) => id !== row.id) : [...current, row.id]))
                      }
                      className="mt-1 h-4 w-4 shrink-0"
                    />
                    <RowDetails row={row} />
                  </label>
                </li>
              );
            })}
            {visible.length === 0 ? <li className="px-3 py-6 text-center text-sm text-slate-500">{t('insurance.preAuth.empty')}</li> : null}
          </ul>
          {list.ready_total > list.ready.length ? (
            <p className="mt-2 text-xs text-slate-500">
              {t(`${B}.moreRows`, { shown: number(list.ready.length), total: number(list.ready_total) })}
            </p>
          ) : null}
        </>
      )}
      {list.blocked.length > 0 ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-bold text-slate-800">
            {t(`${B}.leftOutTitle`, { count: number(list.blocked_total) })}
          </summary>
          <p className="my-2 text-xs text-slate-500">{t(`${B}.leftOutHint`)}</p>
          <LeftOutList rows={list.blocked} />
          {list.blocked_total > list.blocked.length ? (
            <p className="mt-2 text-xs text-slate-500">
              {t(`${B}.moreRows`, { shown: number(list.blocked.length), total: number(list.blocked_total) })}
            </p>
          ) : null}
        </details>
      ) : null}
    </>
  );

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir={i18n.dir()}
        className="flex max-h-full w-full max-w-2xl flex-col rounded-2xl bg-white text-start shadow-2xl"
      >
        <h3 id={titleId} ref={titleRef} tabIndex={-1} className="px-6 pt-6 text-lg font-bold text-slate-900 outline-none">
          {t(result ? `${B}.resultTitle` : confirming ? `${B}.confirmTitle` : `${B}.title`)}
        </h3>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{body}</div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          {result ? (
            <button type="button" onClick={() => closeRef.current()} className={secondaryButton}>
              {t(`${B}.close`)}
            </button>
          ) : confirming ? (
            <>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={secondaryButton}>
                {t(`${B}.back`)}
              </button>
              <button type="button" onClick={() => void approve()} disabled={!canApprove} className={approveButton}>
                {busy ? t('insurance.decision.saving') : t(`${B}.approve`, { count: number(chosenRows.length) })}
              </button>
            </>
          ) : (
            <>
              <p role="status" className="me-auto text-sm font-semibold text-slate-700">
                {t(`${B}.chosen`, { count: number(chosen.length), max: number(BULK_APPROVE_MAX) })}
              </p>
              <button type="button" onClick={() => closeRef.current()} className={secondaryButton}>
                {t('insurance.decision.cancel')}
              </button>
              <button type="button" onClick={() => setConfirming(true)} disabled={chosenRows.length === 0} className={approveButton}>
                {t(`${B}.next`)}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

/**
 * QA-642 (Q6, B-I01): approve up to 25 pre-authorizations at once, without AI. The officer ticks each
 * request, sees them all again with the total, and gives a reason. Rows with a fraud alert or
 * something missing can't be ticked, and the database checks every row once more.
 */
export const BulkApprove = ({ organizationId, onDone }: { organizationId: string; onDone: () => void }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  return (
    <div className="border-b border-slate-100 px-5 py-3">
      <button
        ref={buttonRef}
        type="button"
        data-testid="bulk-approve-button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-50"
      >
        <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
        {t(`${B}.button`)}
      </button>
      {open ? (
        <BulkApproveDialog
          organizationId={organizationId}
          onClose={(changed) => {
            setOpen(false);
            buttonRef.current?.focus();
            if (changed) onDone();
          }}
        />
      ) : null}
    </div>
  );
};
