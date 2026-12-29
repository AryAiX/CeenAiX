import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import type { PharmacyInventoryBatch, PharmacyInventoryDerivedItem, PharmacyQueuePrescriptionItem } from '../../hooks';
import { PackScanBox, type PackScanMessage } from '../../components/scan/PackScanBox';
import type { PackCode } from '../../lib/pack-codes';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import {
  correctPharmacyStock,
  dispensePharmacyTask,
  findStockItemByGtin,
  pharmacyStockErrorKey,
  receivePharmacyStock,
  suggestStockItem,
} from '../../lib/pharmacy-stock';

// QA-624 / B-P07: receive stock, correct a batch with a reason, and dispense from stock.

const inputClass = 'mt-1 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm';
const labelClass = 'block text-sm font-semibold text-slate-700';

function StockDialog({
  titleId,
  title,
  subtitle,
  busy,
  onClose,
  onSubmit,
  children,
}: {
  titleId: string;
  title: string;
  subtitle?: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const busyRef = useRef(busy);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    busyRef.current = busy;
    onCloseRef.current = onClose;
  }, [busy, onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={onSubmit}
        className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-6 text-start shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id={titleId} className="text-lg font-bold text-slate-900">
              {title}
            </h3>
            {subtitle ? <p className="text-sm text-slate-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('pharmacyStock.close')}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </form>
    </div>
  );
}

function ErrorNote({ errorKey }: { errorKey: string | null }) {
  const { t } = useTranslation();
  return errorKey ? (
    <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
      {t(`pharmacyStock.errors.${errorKey}`)}
    </p>
  ) : null;
}

function Buttons({ busy, onClose, submitLabel, busyLabel, disabled }: { busy: boolean; onClose: () => void; submitLabel: string; busyLabel: string; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">
        {t('pharmacyStock.cancel')}
      </button>
      <button
        type="submit"
        disabled={busy || disabled}
        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
      >
        {busy ? busyLabel : submitLabel}
      </button>
    </div>
  );
}

const NEW_ITEM = '__new__';

/** A Latin medicine name or batch number inside an Arabic sentence keeps its own direction. */
const isolate = (value: string) => `\u2068${value}\u2069`;

/** Receive a batch of an existing stock item or of a new medicine. */
export function ReceiveStockDialog({
  organizationId,
  items,
  initialItemId,
  onClose,
  onSaved,
}: {
  organizationId: string;
  items: PharmacyInventoryDerivedItem[];
  initialItemId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [itemId, setItemId] = useState<string>(initialItemId ?? items[0]?.id ?? NEW_ITEM);
  const [genericName, setGenericName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablets');
  const [unit, setUnit] = useState('tabs');
  const [batchNumber, setBatchNumber] = useState('');
  const [quantity, setQuantity] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [supplierName, setSupplierName] = useState('');
  // QA-649: the scanned pack, and the item its number is saved for (null: not saved yet).
  const [scan, setScan] = useState<{ gtin: string; savedItemId: string | null } | null>(null);
  const [scanMessage, setScanMessage] = useState<PackScanMessage | null>(null);
  const [moveBarcode, setMoveBarcode] = useState(false);
  const latestScan = useRef(0);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const isNew = itemId === NEW_ITEM;
  const savedItem = scan?.savedItemId ? items.find((item) => item.id === scan.savedItemId) : undefined;
  const otherItem = Boolean(scan?.savedItemId && itemId && itemId !== scan.savedItemId);

  const onPack = (pack: PackCode) => {
    const current = (latestScan.current += 1);
    // The last pack's details must never stay with this one.
    setScan(null);
    setMoveBarcode(false);
    setErrorKey(null);
    setItemId('');
    setBatchNumber(pack.batch ?? '');
    setExpiryDate(pack.expiryDate ?? '');
    setScanMessage(null);
    findStockItemByGtin(organizationId, pack.gtin).then(
      (savedItemId) => {
        if (current !== latestScan.current) return;
        const item = items.find((candidate) => candidate.id === savedItemId);
        setScan({ gtin: pack.gtin, savedItemId: item ? item.id : null });
        if (item) setItemId(item.id);
        const lines = [
          item ? t('packScan.receive.found', { item: isolate(item.name) }) : t('packScan.receive.newBarcode'),
          pack.separatorLost
            ? t('packScan.receive.separatorLost')
            : pack.batch && pack.expiryDate
              ? t('packScan.receive.filled')
              : t('packScan.receive.typeRest'),
        ];
        setScanMessage(
          pack.expiryDate && pack.expiryDate < clinicTodayKey()
            ? { tone: 'error', text: t('packScan.receive.expired', { date: formatClinicDate(pack.expiryDate, i18n.language) }) }
            : { tone: item && !pack.separatorLost ? 'ok' : 'warning', text: lines.join(' ') }
        );
      },
      (err: unknown) => {
        if (current !== latestScan.current) return;
        console.warn('[pharmacy] pack barcode lookup failed:', err);
        setScanMessage({ tone: 'error', text: t('packScan.errors.lookup') });
      }
    );
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorKey(null);
    const amount = Number(quantity);
    if (!itemId || (isNew && !genericName.trim()) || !batchNumber.trim() || !expiryDate || !Number.isInteger(amount) || amount < 1) {
      setErrorKey('missingReceive');
      return;
    }
    if (otherItem && !moveBarcode) {
      setErrorKey('barcodeOtherItem');
      return;
    }
    setBusy(true);
    try {
      await receivePharmacyStock({
        organizationId,
        inventoryItemId: isNew ? null : itemId,
        genericName,
        brandName,
        strength,
        dosageForm,
        unit,
        batchNumber,
        quantity: amount,
        expiryDate,
        unitCostAed: unitCost.trim() === '' ? null : Number(unitCost),
        supplierName,
        gtin: scan?.gtin ?? null,
        moveBarcode: otherItem && moveBarcode,
      });
      onSaved();
    } catch (err) {
      setErrorKey(pharmacyStockErrorKey(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StockDialog titleId="receive-stock-title" title={t('pharmacyStock.receive.title')} busy={busy} onClose={onClose} onSubmit={(event) => void submit(event)}>
      <PackScanBox onPack={onPack} message={scanMessage} help={t('packScan.receive.help')} disabled={busy} />
      <label className={labelClass}>
        {t('pharmacyStock.receive.item')}
        <select
          value={itemId}
          onChange={(event) => {
            setItemId(event.target.value);
            setMoveBarcode(false);
          }}
          className={inputClass}
        >
          {itemId === '' ? <option value="">{t('packScan.receive.chooseItem')}</option> : null}
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
          <option value={NEW_ITEM}>{t('pharmacyStock.receive.newItem')}</option>
        </select>
      </label>

      {otherItem ? (
        <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" checked={moveBarcode} onChange={(event) => setMoveBarcode(event.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{t('packScan.receive.move', { item: isolate(savedItem?.name ?? '') })}</span>
        </label>
      ) : null}

      {isNew ? (
        <div className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
          <label className={labelClass}>
            {t('pharmacyStock.receive.genericName')} *
            <input value={genericName} onChange={(event) => setGenericName(event.target.value)} maxLength={120} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('pharmacyStock.receive.brandName')}
            <input value={brandName} onChange={(event) => setBrandName(event.target.value)} maxLength={120} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('pharmacyStock.receive.strength')}
            <input value={strength} onChange={(event) => setStrength(event.target.value)} maxLength={40} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('pharmacyStock.receive.dosageForm')}
            <input value={dosageForm} onChange={(event) => setDosageForm(event.target.value)} maxLength={40} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('pharmacyStock.receive.unit')}
            <input value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={20} className={inputClass} />
          </label>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          {t('pharmacyStock.receive.batchNumber')} *
          <input value={batchNumber} onChange={(event) => setBatchNumber(event.target.value)} maxLength={64} dir="ltr" className={`${inputClass} font-mono`} />
        </label>
        <label className={labelClass}>
          {t('pharmacyStock.receive.quantity')} *
          <input type="number" min={1} step={1} value={quantity} onChange={(event) => setQuantity(event.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          {t('pharmacyStock.receive.expiryDate')} *
          <input type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          {t('pharmacyStock.receive.unitCost')}
          <input type="number" min={0} step="0.01" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} className={inputClass} />
        </label>
      </div>
      <label className={labelClass}>
        {t('pharmacyStock.receive.supplier')}
        <input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} maxLength={120} className={inputClass} />
      </label>

      <ErrorNote errorKey={errorKey} />
      <Buttons busy={busy} onClose={onClose} submitLabel={t('pharmacyStock.receive.save')} busyLabel={t('pharmacyStock.saving')} />
    </StockDialog>
  );
}

/** Set a batch to the counted quantity, with a reason (audited). */
export function CorrectStockDialog({
  item,
  batch,
  onClose,
  onSaved,
}: {
  item: PharmacyInventoryDerivedItem;
  batch: PharmacyInventoryBatch;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [quantity, setQuantity] = useState(String(batch.quantity));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorKey(null);
    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount < 0 || reason.trim().length < 5) {
      setErrorKey('missingCorrect');
      return;
    }
    setBusy(true);
    try {
      await correctPharmacyStock(batch.id, amount, reason);
      onSaved();
    } catch (err) {
      setErrorKey(pharmacyStockErrorKey(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StockDialog
      titleId="correct-stock-title"
      title={t('pharmacyStock.correct.title')}
      subtitle={t('pharmacyStock.correct.subtitle', {
        item: item.name,
        batch: batch.batchNumber,
        quantity: formatLocaleDigits(batch.quantity, i18n.language),
        unit: item.unit,
        expiry: batch.expiryDate ? formatClinicDate(batch.expiryDate, i18n.language) : '—',
      })}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
    >
      <label className={labelClass}>
        {t('pharmacyStock.correct.quantity')} *
        <input type="number" min={0} step={1} value={quantity} onChange={(event) => setQuantity(event.target.value)} className={inputClass} />
      </label>
      <label className={labelClass}>
        {t('pharmacyStock.correct.reason')} *
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          maxLength={500}
          placeholder={t('pharmacyStock.correct.reasonPlaceholder')}
          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
        />
      </label>
      <p className="text-xs text-slate-500">{t('pharmacyStock.correct.audited')}</p>
      <ErrorNote errorKey={errorKey} />
      <Buttons busy={busy} onClose={onClose} submitLabel={t('pharmacyStock.correct.save')} busyLabel={t('pharmacyStock.saving')} />
    </StockDialog>
  );
}

/**
 * Dispense the medicines of a prescription being prepared, each from a stock item the pharmacist
 * confirms. Without enough usable stock it can't be dispensed: put it on hold as "Out of stock".
 */
export function DispenseFromStockDialog({
  organizationId,
  reference,
  tasks,
  items,
  onClose,
  onDone,
  onHoldOutOfStock,
}: {
  /** Needed to look up scanned packs; without it there is no scan box. */
  organizationId?: string | null;
  reference: string;
  tasks: PharmacyQueuePrescriptionItem[];
  items: PharmacyInventoryDerivedItem[];
  onClose: () => void;
  onDone: () => void;
  /** Opens the usual hold dialog with "Out of stock" chosen (the patient is told as usual). */
  onHoldOutOfStock: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(tasks.map((task) => [task.id, suggestStockItem(task.medication, items)?.id ?? '']))
  );
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  // QA-649: medicines whose pack was scanned and is the chosen stock item. A check only: nothing is
  // chosen, changed or dispensed by a scan.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [scanMessage, setScanMessage] = useState<PackScanMessage | null>(null);
  const latestScan = useRef(0);

  const onPack = (pack: PackCode) => {
    if (!organizationId) return;
    const current = (latestScan.current += 1);
    setScanMessage(null);
    findStockItemByGtin(organizationId, pack.gtin).then(
      (itemId) => {
        if (current !== latestScan.current) return;
        const item = itemId ? itemById.get(itemId) : undefined;
        if (pack.expiryDate && pack.expiryDate < clinicTodayKey()) {
          setScanMessage({
            tone: 'error',
            text: t('packScan.dispense.expired', { date: formatClinicDate(pack.expiryDate, i18n.language) }),
          });
          return;
        }
        if (!item) {
          setScanMessage({ tone: 'warning', text: t('packScan.dispense.unknown') });
          return;
        }
        const matches = tasks.filter((task) => !done.has(task.id) && choice[task.id] === item.id);
        if (matches.length === 0) {
          setScanMessage({ tone: 'error', text: t('packScan.dispense.wrong', { item: isolate(item.name) }) });
          return;
        }
        // The database takes the stock from the batch that expires first, so that is the pack to hand out.
        const first = item.batches.find((batch) => batch.state === 'usable' || batch.state === 'expiring_soon');
        if (pack.batch && first && first.batchNumber.toUpperCase() !== pack.batch.toUpperCase()) {
          setScanMessage({
            tone: 'warning',
            text: t('packScan.dispense.otherBatch', {
              item: isolate(item.name),
              batch: isolate(pack.batch),
              first: isolate(first.batchNumber),
            }),
          });
        } else {
          setScanMessage({ tone: 'ok', text: t('packScan.dispense.right', { item: isolate(item.name) }) });
        }
        setChecked((previous) => new Set([...previous, ...matches.map((task) => task.id)]));
      },
      (err: unknown) => {
        if (current !== latestScan.current) return;
        console.warn('[pharmacy] pack barcode lookup failed:', err);
        setScanMessage({ tone: 'error', text: t('packScan.errors.lookup') });
      }
    );
  };

  const shortTasks = tasks.filter((task) => {
    const item = itemById.get(choice[task.id] ?? '');
    return !task.quantity || task.quantity < 1 || !item || item.stock < task.quantity;
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (shortTasks.length > 0) return;
    setErrorKey(null);
    setBusy(true);
    const finished = new Set(done);
    try {
      for (const task of tasks) {
        if (finished.has(task.id)) continue;
        await dispensePharmacyTask(task.id, choice[task.id]);
        finished.add(task.id);
        setDone(new Set(finished));
      }
      onDone();
    } catch (err) {
      setErrorKey(pharmacyStockErrorKey(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <StockDialog
      titleId="dispense-stock-title"
      title={t('pharmacyStock.dispense.title')}
      subtitle={reference}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
    >
      <p className="text-sm text-slate-600">{t('pharmacyStock.dispense.intro')}</p>
      {organizationId ? (
        <PackScanBox onPack={onPack} message={scanMessage} help={t('packScan.dispense.help')} disabled={busy} />
      ) : null}
      <ul className="space-y-3">
        {tasks.map((task) => {
          const item = itemById.get(choice[task.id] ?? '');
          const needed = task.quantity ?? 0;
          const short = needed < 1 || !item || item.stock < needed;
          return (
            <li key={task.id} className="rounded-xl border border-slate-200 p-3" data-testid="dispense-task">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-slate-900">{task.medication}</span>
                <span className="text-slate-600">{t('pharmacyStock.dispense.needed', { quantity: digits(needed) })}</span>
              </div>
              {done.has(task.id) ? (
                <p className="mt-2 text-sm font-semibold text-emerald-700">{t('pharmacyStock.dispense.dispensed')}</p>
              ) : (
                <>
                  <label className="mt-2 block text-xs font-semibold text-slate-600">
                    {t('pharmacyStock.dispense.fromItem', { medicine: task.medication })}
                    <select
                      value={choice[task.id] ?? ''}
                      onChange={(event) => {
                        setChoice((current) => ({ ...current, [task.id]: event.target.value }));
                        setChecked((current) => new Set([...current].filter((id) => id !== task.id)));
                        setScanMessage(null);
                      }}
                      disabled={busy}
                      className={inputClass}
                    >
                      <option value="">{t('pharmacyStock.dispense.chooseItem')}</option>
                      {items.map((option) => (
                        <option key={option.id} value={option.id}>
                          {t('pharmacyStock.dispense.itemOption', { name: option.name, quantity: digits(option.stock), unit: option.unit })}
                        </option>
                      ))}
                    </select>
                  </label>
                  {checked.has(task.id) ? (
                    <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('packScan.dispense.checked')}
                    </p>
                  ) : null}
                  {short ? (
                    <p className="mt-1 text-xs font-semibold text-rose-700" role="status">
                      {needed < 1
                        ? t('pharmacyStock.errors.noQuantity')
                        : item
                          ? t('pharmacyStock.dispense.notEnough', { available: digits(item.stock), needed: digits(needed) })
                          : t('pharmacyStock.dispense.noItem')}
                    </p>
                  ) : null}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {shortTasks.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{t('pharmacyStock.dispense.cannotDispense')}</p>
          <button
            type="button"
            onClick={onHoldOutOfStock}
            disabled={busy}
            className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
          >
            {t('pharmacyStock.dispense.holdOutOfStock')}
          </button>
        </div>
      ) : null}
      <ErrorNote errorKey={errorKey} />
      <Buttons
        busy={busy}
        onClose={onClose}
        submitLabel={t('pharmacyStock.dispense.save')}
        busyLabel={t('pharmacyStock.saving')}
        disabled={shortTasks.length > 0}
      />
    </StockDialog>
  );
}
