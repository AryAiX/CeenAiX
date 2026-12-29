import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { InsurancePayerProfile, InsurancePreAuthorization, InsurancePreAuthRequestType } from '../../hooks';
import {
  PRE_AUTH_REQUEST_TYPES,
  STANDARD_PRE_AUTH_TARGET_MINUTES,
  effectivePreAuthTargets,
  parseTarget,
  preAuthTargetErrorKey,
  setPreAuthRequestType,
  setPreAuthTargets,
  targetDurationLabel,
  targetParts,
  type PreAuthTargets,
} from './pre-auth-targets';

const P = 'insurance.preAuthTargets';
const field = 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none';

/** Escape closes; focus goes to the first control. */
const useDialogKeys = (onClose: () => void) => {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
};

/** "Respond within 6h" / "Respond immediately" for a request type. */
const useTargetText = () => {
  const { t, i18n } = useTranslation();
  return (type: InsurancePreAuthRequestType, targets: PreAuthTargets) =>
    type === 'emergency'
      ? t(`${P}.respondImmediately`)
      : t(`${P}.respondWithin`, { time: targetDurationLabel(t, targets[type], i18n.language) });
};

/** The request type of a pre-auth, or nothing while it isn't set. */
export const PreAuthRequestTypeBadge = ({ type }: { type: InsurancePreAuthRequestType | null }) => {
  const { t } = useTranslation();
  if (!type) return null;
  const cls =
    type === 'emergency'
      ? 'bg-red-50 text-red-700 ring-red-200'
      : type === 'inpatient'
        ? 'bg-indigo-50 text-indigo-700 ring-indigo-200'
        : 'bg-sky-50 text-sky-700 ring-sky-200';
  return (
    <span data-testid="preauth-request-type" className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${cls}`}>
      {t(`${P}.type.${type}`)}
    </span>
  );
};

/**
 * QA-616 (Q5, B-I07): set or change the request type of an open pre-authorization. The database
 * works out the response deadline from the type (and the insurer's own stricter target).
 */
export const PreAuthRequestTypeDialog = ({
  row,
  targets,
  onClose,
  onSaved,
}: {
  row: InsurancePreAuthorization;
  targets: PreAuthTargets;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const [type, setType] = useState<InsurancePreAuthRequestType | null>(row.requestType);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement | null>(null);
  const targetText = useTargetText();
  useDialogKeys(onClose);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const canSave = !busy && type != null && type !== row.requestType;
  const handleSave = async () => {
    if (!canSave || type == null) return;
    setBusy(true);
    setError(null);
    try {
      await setPreAuthRequestType(row.id, type);
      onSaved();
    } catch (caught) {
      console.error('[insurance] pre-auth request type failed:', caught);
      setError(t(preAuthTargetErrorKey(caught)));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t(`${P}.typeDialogTitle`)}{' '}
          <span className="font-mono text-sm text-slate-500" dir="ltr">
            {row.externalRef}
          </span>
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${P}.typeDialogIntro`)}</p>
        <fieldset className="mt-4 space-y-2">
          <legend className="sr-only">{t(`${P}.typeLabel`)}</legend>
          {PRE_AUTH_REQUEST_TYPES.map((option, index) => (
            <label
              key={option}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 text-sm ${type === option ? 'border-[#1E3A5F] bg-slate-50' : 'border-slate-200'}`}
            >
              <input
                ref={index === 0 ? firstRef : undefined}
                type="radio"
                name={`${titleId}-type`}
                value={option}
                checked={type === option}
                onChange={() => setType(option)}
                className="mt-1"
              />
              <span>
                <span className="block font-semibold text-slate-900">{t(`${P}.type.${option}`)}</span>
                <span className="block text-xs text-slate-500">{targetText(option, targets)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${P}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="rounded-xl bg-[#1E3A5F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16304f] disabled:opacity-60"
          >
            {busy ? t(`${P}.saving`) : t(`${P}.save`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

type TargetKey = 'outpatient' | 'inpatient';

const initialText = (own: number | null | undefined) => {
  if (own == null) return { hours: '', minutes: '' };
  const parts = targetParts(own);
  return { hours: String(parts.hours), minutes: parts.minutes ? String(parts.minutes) : '' };
};

/**
 * QA-616 (Q5, B-I08): the insurer's response targets. The standard targets apply unless the insurer
 * sets a shorter one; a longer one is refused here and by the database.
 */
export const PreAuthTargetsDialog = ({
  organizationId,
  profile,
  onClose,
  onSaved,
}: {
  organizationId: string;
  profile: Pick<InsurancePayerProfile, 'preauthTargetOutpatientMinutes' | 'preauthTargetInpatientMinutes'> | null;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const baseId = useId();
  const [text, setText] = useState<Record<TargetKey, { hours: string; minutes: string }>>(() => ({
    outpatient: initialText(profile?.preauthTargetOutpatientMinutes),
    inpatient: initialText(profile?.preauthTargetInpatientMinutes),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement | null>(null);
  useDialogKeys(onClose);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const standard = (key: TargetKey) => targetDurationLabel(t, STANDARD_PRE_AUTH_TARGET_MINUTES[key], i18n.language);
  const parsed = {
    outpatient: parseTarget(text.outpatient.hours, text.outpatient.minutes, STANDARD_PRE_AUTH_TARGET_MINUTES.outpatient),
    inpatient: parseTarget(text.inpatient.hours, text.inpatient.minutes, STANDARD_PRE_AUTH_TARGET_MINUTES.inpatient),
  };
  const problemFor = (key: TargetKey) => {
    const result = parsed[key];
    if (!('problem' in result)) return null;
    if (result.problem === 'tooLoose') return t(`${P}.problemTooLoose`, { time: standard(key) });
    return t(result.problem === 'tooShort' ? `${P}.problemTooShort` : `${P}.problemInvalid`);
  };
  const minutesOf = (key: TargetKey) => {
    const result = parsed[key];
    return 'minutes' in result ? result.minutes : null;
  };
  const hasProblem = problemFor('outpatient') != null || problemFor('inpatient') != null;
  const canSave = !busy && !hasProblem;
  const inForce = effectivePreAuthTargets({ preauthTargetOutpatientMinutes: minutesOf('outpatient'), preauthTargetInpatientMinutes: minutesOf('inpatient') });

  const handleSave = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      await setPreAuthTargets(organizationId, minutesOf('outpatient'), minutesOf('inpatient'));
      onSaved();
    } catch (caught) {
      console.error('[insurance] pre-auth targets failed:', caught);
      setError(t(preAuthTargetErrorKey(caught)));
      setBusy(false);
    }
  };

  const row = (key: TargetKey, first: boolean) => {
    const problem = problemFor(key);
    const problemId = `${baseId}-${key}-problem`;
    const hintId = `${baseId}-${key}-hint`;
    const describedBy = problem ? `${hintId} ${problemId}` : hintId;
    return (
      <fieldset key={key} className="mt-4" data-testid={`preauth-target-${key}`}>
        <legend className="text-sm font-semibold text-slate-700">{t(`${P}.label.${key}`)}</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          <label className="text-xs text-slate-500">
            {t(`${P}.hoursLabel`)}
            <input
              ref={first ? firstRef : undefined}
              inputMode="numeric"
              value={text[key].hours}
              maxLength={4}
              aria-describedby={describedBy}
              aria-invalid={problem ? true : undefined}
              onChange={(event) => setText((current) => ({ ...current, [key]: { ...current[key], hours: event.target.value } }))}
              className={field}
              dir="ltr"
            />
          </label>
          <label className="text-xs text-slate-500">
            {t(`${P}.minutesLabel`)}
            <input
              inputMode="numeric"
              value={text[key].minutes}
              maxLength={2}
              aria-describedby={describedBy}
              aria-invalid={problem ? true : undefined}
              onChange={(event) => setText((current) => ({ ...current, [key]: { ...current[key], minutes: event.target.value } }))}
              className={field}
              dir="ltr"
            />
          </label>
        </div>
        <p id={hintId} className="mt-1 text-xs text-slate-500">
          {t(`${P}.standardHint`, { time: standard(key) })}
        </p>
        {problem ? (
          <p id={problemId} className="mt-1 text-xs font-semibold text-red-700">
            {problem}
          </p>
        ) : null}
      </fieldset>
    );
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} dir={i18n.dir()} className="w-full max-w-md rounded-2xl bg-white p-6 text-start shadow-2xl">
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t(`${P}.dialogTitle`)}
        </h3>
        <p className="mt-2 text-sm text-slate-600">{t(`${P}.dialogIntro`)}</p>
        {row('outpatient', true)}
        {row('inpatient', false)}
        <div className="mt-4 text-sm">
          <div className="font-semibold text-slate-700">{t(`${P}.label.emergency`)}</div>
          <div className="text-xs text-slate-500">{t(`${P}.emergencyFixed`)}</div>
        </div>
        <p data-testid="preauth-targets-in-force" className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
          {t(`${P}.inForce`, {
            outpatient: targetDurationLabel(t, inForce.outpatient, i18n.language),
            inpatient: targetDurationLabel(t, inForce.inpatient, i18n.language),
          })}
        </p>
        {error ? (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            {t(`${P}.cancel`)}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="rounded-xl bg-[#1E3A5F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#16304f] disabled:opacity-60"
          >
            {busy ? t(`${P}.saving`) : t(`${P}.save`)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
