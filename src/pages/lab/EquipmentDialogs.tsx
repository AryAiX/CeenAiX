import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  LAB_MAINTENANCE_NOTES_MAX_LENGTH,
  LAB_MAINTENANCE_PERFORMED_BY_MAX_LENGTH,
  LAB_MAINTENANCE_REASON_MAX_LENGTH,
} from '../../hooks';
import { clinicTodayKey, clinicWallTimeToUtcIso } from '../../lib/clinic-booking-time';
import { labActionErrorMessage } from './lab-errors';

type MaintenanceType = 'scheduled' | 'unscheduled';

export type MaintenanceInput = {
  maintenanceType: MaintenanceType;
  reason: string;
  performedBy: string | null;
  expectedReturnAt: string | null;
  notes: string | null;
};

const fieldClass = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';

/** Shared frame: dialog role, title, Escape (not while saving), focus in and back out. */
const EquipmentDialogFrame = ({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: (firstFieldRef: RefObject<HTMLTextAreaElement>) => ReactNode;
}) => {
  const titleId = useId();
  const firstFieldRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    busyRef.current = busy;
    onCloseRef.current = onClose;
  }, [busy, onClose]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    firstFieldRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-start shadow-2xl"
      >
        <h3 id={titleId} className="font-['Plus_Jakarta_Sans'] text-base font-bold text-slate-900">
          {title}
        </h3>
        {children(firstFieldRef)}
      </div>
    </div>,
    document.body,
  );
};

const DialogButtons = ({
  busy,
  confirmLabel,
  busyLabel,
  confirmClass,
  canConfirm,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  confirmLabel: string;
  busyLabel: string;
  confirmClass: string;
  canConfirm: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex justify-end gap-2">
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700"
      >
        {t('lab.maintenance.cancel')}
      </button>
      <button
        type="button"
        onClick={onConfirm}
        disabled={busy || !canConfirm}
        className={`rounded-lg px-4 py-2 text-xs font-bold text-white disabled:opacity-60 ${confirmClass}`}
      >
        {busy ? busyLabel : confirmLabel}
      </button>
    </div>
  );
};

/**
 * QA-440: "Log Maintenance" was a box with no Escape or focus, English only, always
 * "scheduled", no expected return, no limits and the raw database error.
 */
export const MaintenanceDialog = ({
  equipmentName,
  onConfirm,
  onClose,
}: {
  equipmentName: string;
  onConfirm: (input: MaintenanceInput) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [maintenanceType, setMaintenanceType] = useState<MaintenanceType>('scheduled');
  const [reason, setReason] = useState('');
  const [performedBy, setPerformedBy] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [returnTime, setReturnTime] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = clinicTodayKey();

  const handleConfirm = async () => {
    if (busy || !reason.trim()) return;
    let expectedReturnAt: string | null = null;
    if (returnDate) {
      // Dubai time, whatever the browser's time zone.
      expectedReturnAt = clinicWallTimeToUtcIso(returnDate, returnTime || '09:00');
      if (new Date(expectedReturnAt).getTime() <= Date.now()) {
        setError(t('lab.errors.returnInPast'));
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm({
        maintenanceType,
        reason: reason.trim(),
        performedBy: performedBy.trim() || null,
        expectedReturnAt,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (caught) {
      setError(labActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return (
    <EquipmentDialogFrame title={t('lab.maintenance.title', { name: equipmentName })} busy={busy} onClose={onClose}>
      {(firstFieldRef) => (
        <>
          <fieldset className="mt-4">
            <legend className="text-xs font-bold text-slate-600">{t('lab.maintenance.type')}</legend>
            <div className="mt-1 flex flex-wrap gap-4 text-sm">
              {(['scheduled', 'unscheduled'] as const).map((value) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="maintenance-type"
                    value={value}
                    checked={maintenanceType === value}
                    onChange={() => setMaintenanceType(value)}
                  />
                  {t(`lab.maintenance.types.${value}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-3 block text-xs font-bold text-slate-600">
            {t('lab.maintenance.reason')}
            <textarea
              ref={firstFieldRef}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={LAB_MAINTENANCE_REASON_MAX_LENGTH}
              rows={3}
              placeholder={t('lab.maintenance.reasonPlaceholder')}
              className={fieldClass}
            />
          </label>
          <label className="mt-3 block text-xs font-bold text-slate-600">
            {t('lab.maintenance.performedBy')}
            <input
              value={performedBy}
              onChange={(event) => setPerformedBy(event.target.value)}
              maxLength={LAB_MAINTENANCE_PERFORMED_BY_MAX_LENGTH}
              className={fieldClass}
            />
          </label>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="block text-xs font-bold text-slate-600">
              {t('lab.maintenance.returnDate')}
              <input
                type="date"
                value={returnDate}
                min={today}
                onChange={(event) => setReturnDate(event.target.value)}
                className={fieldClass}
              />
            </label>
            <label className="block text-xs font-bold text-slate-600">
              {t('lab.maintenance.returnTime')}
              <input
                type="time"
                value={returnTime}
                onChange={(event) => setReturnTime(event.target.value)}
                disabled={!returnDate}
                className={fieldClass}
              />
            </label>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">{t('lab.maintenance.returnHint')}</p>
          <label className="mt-3 block text-xs font-bold text-slate-600">
            {t('lab.maintenance.notes')}
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={LAB_MAINTENANCE_NOTES_MAX_LENGTH}
              rows={2}
              className={fieldClass}
            />
          </label>
          {error ? (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700" role="alert">
              {error}
            </div>
          ) : null}
          <DialogButtons
            busy={busy}
            canConfirm={reason.trim().length > 0}
            confirmLabel={t('lab.maintenance.confirm')}
            busyLabel={t('lab.maintenance.saving')}
            confirmClass="bg-amber-600"
            onCancel={onClose}
            onConfirm={() => void handleConfirm()}
          />
        </>
      )}
    </EquipmentDialogFrame>
  );
};

/** QA-440: "Mark Online" as a proper dialog (QA-439: the database needs a passed QC first). */
export const MarkOnlineDialog = ({
  equipmentName,
  onConfirm,
  onClose,
}: {
  equipmentName: string;
  onConfirm: (notes: string | null) => Promise<void>;
  onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(notes.trim() || null);
      onClose();
    } catch (caught) {
      setError(labActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return (
    <EquipmentDialogFrame title={t('lab.equipmentOnline.title', { name: equipmentName })} busy={busy} onClose={onClose}>
      {(firstFieldRef) => (
        <>
          <p className="mt-2 text-xs text-slate-500">{t('lab.equipment.onlineNeedsQc')}</p>
          {error ? (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700" role="alert">
              {error}
            </div>
          ) : null}
          <label className="mt-4 block text-xs font-bold text-slate-600">
            {t('lab.equipmentOnline.notes')}
            <textarea
              ref={firstFieldRef}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={LAB_MAINTENANCE_NOTES_MAX_LENGTH}
              rows={3}
              placeholder={t('lab.equipmentOnline.notesPlaceholder')}
              className={fieldClass}
            />
          </label>
          <DialogButtons
            busy={busy}
            canConfirm
            confirmLabel={t('lab.equipmentOnline.confirm')}
            busyLabel={t('lab.maintenance.saving')}
            confirmClass="bg-emerald-600"
            onCancel={onClose}
            onConfirm={() => void handleConfirm()}
          />
        </>
      )}
    </EquipmentDialogFrame>
  );
};
