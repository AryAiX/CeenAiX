import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Download,
  Eye,
  Lock,
  Search,
  ShoppingCart,
  X,
} from 'lucide-react';
import { PharmacyLoadError } from './PharmacyLoadError';
import { OpsShell } from '../../components/OpsShell';
import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import type { PharmacyInventoryBatch, PharmacyInventoryDerivedItem } from '../../hooks';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { useIsPhone } from '../../hooks/use-is-phone';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import { downloadCsv } from '../../lib/csv-export';
import { PHARMACY_NAV_ITEMS, pharmacyNavCounts } from './navItems';
import { inventoryStockStatus } from './inventory-status';
import { CorrectStockDialog, ReceiveStockDialog } from './StockDialogs';

type FilterType =
  | 'all'
  | 'in_stock'
  | 'low'
  | 'critical'
  | 'out_of_stock'
  | 'expiring_soon'
  | 'expired'
  | 'controlled'
  | 'dha_formulary'
  /** QA-273: used by the "Low / Critical" figure (both levels). */
  | 'low_or_critical';

interface InventoryRow {
  id: string;
  sku: string;
  genericName: string;
  brandName: string;
  strength: string;
  form: string;
  /** QA-266: stored values only (no guesses from the medicine name). */
  atcCode: string | null;
  category: string | null;
  stockQty: number;
  unit: string;
  reorderLevel: number;
  /** QA-265: based on usable stock only. */
  stockStatus: 'in_stock' | 'low' | 'critical' | 'out_of_stock';
  /** QA-265: a usable batch expires within 45 days. */
  expiringSoon: boolean;
  /** QA-265: units past their expiry date (not counted in stockQty). */
  expiredQty: number;
  isControlled: boolean;
  isDHAFormulary: boolean;
  batchCount: number;
  /** QA-269: YYYY-MM-DD of the earliest usable batch; shown as a Dubai date with the year. */
  nextExpiryDate: string | null;
  /** QA-267: the real batches, earliest expiry first. */
  batches: PharmacyInventoryBatch[];
}

// QA-271: every label is translated; the English text is the default.
const FILTER_KEYS: FilterType[] = [
  'all',
  'in_stock',
  'low',
  'critical',
  'out_of_stock',
  'expiring_soon',
  'expired',
  'controlled',
  'dha_formulary',
];
const FILTER_DEFAULTS: Record<FilterType, string> = {
  all: 'All',
  in_stock: 'In Stock',
  low: 'Low Stock',
  critical: 'Critical',
  out_of_stock: 'Out of Stock',
  expiring_soon: 'Expiring Soon',
  expired: 'Expired',
  controlled: 'Controlled',
  dha_formulary: 'DHA Formulary',
  low_or_critical: 'Low / Critical',
};
const filterLabel = (key: FilterType, t: TFunction) =>
  t(`pharmacy.inventory.filter.${key}`, { defaultValue: FILTER_DEFAULTS[key] });

const STOCK_DEFAULTS: Record<InventoryRow['stockStatus'], string> = {
  in_stock: 'IN STOCK',
  low: 'LOW STOCK',
  critical: 'CRITICAL',
  out_of_stock: 'OUT OF STOCK',
};
const stockLabel = (status: InventoryRow['stockStatus'], t: TFunction) =>
  t(`pharmacy.inventory.stockStatus.${status}`, { defaultValue: STOCK_DEFAULTS[status] });

const stockConfig: Record<
  InventoryRow['stockStatus'],
  { pill: string; dot: string; row: string; border: string }
> = {
  in_stock: {
    pill: 'bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
    row: 'bg-white',
    border: 'border-s-green-500',
  },
  low: {
    pill: 'bg-amber-50 text-amber-700',
    dot: 'bg-amber-500',
    row: 'bg-amber-50/30',
    border: 'border-s-amber-500',
  },
  critical: {
    pill: 'bg-orange-50 text-orange-700',
    dot: 'bg-orange-500',
    row: 'bg-orange-50/30',
    border: 'border-s-orange-500',
  },
  out_of_stock: {
    pill: 'bg-red-50 text-red-700',
    dot: 'bg-red-500',
    row: 'bg-red-50/40',
    border: 'border-s-red-500',
  },
};

/** QA-265: expiry is shown next to the stock status, not instead of it. */
const EXPIRING_SOON_PILL = 'bg-yellow-50 text-yellow-800';
const EXPIRED_PILL = 'bg-red-100 text-red-800';

// QA-288: shared with Reports.
const statusForInventory = inventoryStockStatus;

const BATCH_STATE: Record<PharmacyInventoryBatch['state'], { label: string; pill: string }> = {
  usable: { label: 'USABLE', pill: 'bg-emerald-50 text-emerald-700' },
  expiring_soon: { label: 'EXPIRING SOON', pill: 'bg-yellow-50 text-yellow-800' },
  expired: { label: 'EXPIRED', pill: 'bg-red-100 text-red-800' },
  empty: { label: 'EMPTY', pill: 'bg-slate-100 text-slate-500' },
};

/**
 * QA-268: an email draft the pharmacist sends to their supplier (the system has no suppliers).
 * It names the item as the supplier knows it (SKU, brand, strength, form), not by an internal id.
 */
const reorderMailto = (item: InventoryRow) => {
  const product = [item.genericName, item.strength, item.form].filter(Boolean).join(' ');
  const lines = [
    `Medication: ${product}`,
    item.brandName ? `Brand: ${item.brandName}` : null,
    `SKU: ${item.sku}`,
    `Usable stock: ${item.stockQty} ${item.unit}`,
    `Reorder level: ${item.reorderLevel} ${item.unit}`,
    '',
    'Please arrange a reorder.',
  ].filter((line): line is string => line !== null);
  return `mailto:?subject=${encodeURIComponent(`Reorder request: ${product}`)}&body=${encodeURIComponent(lines.join('\n'))}`;
};

const formatNumber = (value: number | null | undefined, language: string) =>
  typeof value === 'number' ? formatLocaleDigits(value, language) : '—';

const toInventoryRows = (items: PharmacyInventoryDerivedItem[]): InventoryRow[] =>
  items.map((item) => {
    const genericName = item.genericName || item.name;
    const strength = item.strength ?? '';
    const stockStatus = statusForInventory(item);

    return {
      id: item.id,
      sku: item.sku,
      genericName,
      // QA-266: no brand is shown as no brand (it used to repeat the generic name).
      brandName: item.brandName?.trim() ?? '',
      strength,
      form: item.dosageForm,
      atcCode: item.atcCode?.trim() || null,
      category: item.category?.trim() || null,
      stockQty: item.stock,
      unit: item.unit,
      reorderLevel: item.reorderPoint,
      stockStatus,
      expiringSoon: item.expiringSoon,
      expiredQty: item.expiredStock,
      isControlled: item.isControlled,
      isDHAFormulary: item.isDHAFormulary,
      batchCount: item.batchCount,
      nextExpiryDate: item.nextExpiryDate,
      batches: item.batches,
    };
  });

export const PharmacyInventory = () => {
  const { t, i18n } = useTranslation('common');
  const uiLang = i18n.language ?? 'en';
  const { data, loading, error, refetch } = usePharmacyPrescriptionQueue();
  const unreadMessages = usePharmacyUnreadMessages();
  const isPhone = useIsPhone();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const id = searchParams.get('id');
    if (id) {
      setSearch(id);
    }
  }, [searchParams]);
  const [exportError, setExportError] = useState<string | null>(null);
  // QA-624 / B-P07: staff receive stock and correct a batch (with a reason) themselves.
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [correctTarget, setCorrectTarget] = useState<{ itemId: string; batch: PharmacyInventoryBatch } | null>(null);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const correctItem = correctTarget ? (data?.inventory ?? []).find((entry) => entry.id === correctTarget.itemId) ?? null : null;
  const rows = useMemo(() => toInventoryRows(data?.inventory ?? []), [data?.inventory]);

  const counts = useMemo(
    () => ({
      all: rows.length,
      in_stock: rows.filter((item) => item.stockStatus === 'in_stock').length,
      low: rows.filter((item) => item.stockStatus === 'low').length,
      critical: rows.filter((item) => item.stockStatus === 'critical').length,
      out_of_stock: rows.filter((item) => item.stockStatus === 'out_of_stock').length,
      expiring_soon: rows.filter((item) => item.expiringSoon).length,
      expired: rows.filter((item) => item.expiredQty > 0).length,
      controlled: rows.filter((item) => item.isControlled).length,
      dha_formulary: rows.filter((item) => item.isDHAFormulary).length,
      low_or_critical: rows.filter((item) => item.stockStatus === 'low' || item.stockStatus === 'critical').length,
    }),
    [rows]
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return rows.filter((item) => {
      const matchesSearch =
        !query ||
        item.id.toLowerCase().includes(query) ||
        item.genericName.toLowerCase().includes(query) ||
        item.brandName.toLowerCase().includes(query) ||
        (item.atcCode ?? '').toLowerCase().includes(query) ||
        (item.category ?? '').toLowerCase().includes(query);
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'controlled'
            ? item.isControlled
            : filter === 'dha_formulary'
              ? item.isDHAFormulary
              : filter === 'low_or_critical'
                ? item.stockStatus === 'low' || item.stockStatus === 'critical'
                : filter === 'expiring_soon'
                ? item.expiringSoon
                : filter === 'expired'
                  ? item.expiredQty > 0
                  : item.stockStatus === filter;

      return matchesSearch && matchesFilter;
    });
  }, [filter, rows, search]);

  const lowOrCritical = counts.low + counts.critical;

  // QA-272: the same pieces for the table (computer) and the cards (phone).
  const renderBadges = (item: InventoryRow) => (
    <>
      {item.isControlled ? (
        <span
          title={t('pharmacy.inventory.controlledLong', { defaultValue: 'Controlled substance' })}
          className="flex items-center gap-1 rounded-full bg-violet-50 px-1.5 py-0.5 text-[9px] text-violet-700"
        >
          <Lock className="h-2 w-2" aria-hidden="true" />
          {t('pharmacy.inventory.controlledShort', { defaultValue: 'Controlled' })}
        </span>
      ) : null}
      {item.isDHAFormulary ? (
        <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] text-emerald-700 rtl:font-sans">
          {t('pharmacy.inventory.dhaFormulary', { defaultValue: 'DHA formulary' })}
        </span>
      ) : null}
    </>
  );

  const renderExpiredNote = (item: InventoryRow) =>
      item.expiredQty > 0 ? (
        <div role="note" className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-red-800">
          <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
          {t('pharmacy.inventory.expiredNote', {
            defaultValue: '{{qty}} {{unit}} expired · not counted in stock · remove from the shelf',
            qty: formatNumber(item.expiredQty, uiLang),
            unit: item.unit,
          })}
        </div>
      ) : null;

  const renderStatus = (item: InventoryRow) => {
    const cfg = stockConfig[item.stockStatus];
    return (
      <>
        <div className="flex flex-wrap gap-1">
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${cfg.pill}`}>
            {stockLabel(item.stockStatus, t)}
          </span>
          {item.expiringSoon ? (
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${EXPIRING_SOON_PILL}`}>
              {t('pharmacy.inventory.flagExpiringSoon', { defaultValue: 'EXPIRING SOON' })}
            </span>
          ) : null}
          {item.expiredQty > 0 ? (
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${EXPIRED_PILL}`}>
              {t('pharmacy.inventory.flagExpiredStock', { defaultValue: 'EXPIRED STOCK' })}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 font-mono text-[9px] text-slate-400">
          {item.nextExpiryDate
            ? formatClinicDate(item.nextExpiryDate, uiLang)
            : t('pharmacy.inventory.batchCount', { count: item.batchCount, defaultValue: '{{count}} batches' })}
        </div>
      </>
    );
  };

  const renderActions = (item: InventoryRow) => {
    const isBatchOpen = expandedBatchId === item.id;
    return (
      <>
        <button
          type="button"
          onClick={() =>
            setExpandedBatchId((current) => (current === item.id ? null : item.id))
          }
          aria-expanded={isBatchOpen}
          className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
            isBatchOpen
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Eye className="h-3 w-3" aria-hidden="true" />
          {t('pharmacy.inventory.batchesButton', { defaultValue: 'Batches' })}
        </button>
        <a
          href={reorderMailto(item)}
          title={t('pharmacy.inventory.emailReorderTitle', {
            defaultValue: 'Opens an email draft to send to your supplier',
          })}
          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-700"
        >
          <ShoppingCart className="h-3 w-3" aria-hidden="true" />
          {t('pharmacy.inventory.emailReorder', { defaultValue: 'Email reorder' })}
        </a>
      </>
    );
  };

  const renderBatchPanel = (item: InventoryRow) => (
    <div className="border-b border-[#F8FAFC] bg-slate-50 px-5 py-4">
      <div className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500 rtl:tracking-normal">
        {t('pharmacy.inventory.panelHeading', { defaultValue: 'On-hand batches' })}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-white px-3 py-2 shadow-sm">
          <div className="text-[10px] text-slate-400">{t('pharmacy.inventory.tile.current', { defaultValue: 'Usable stock' })}</div>
          <div className="font-mono text-[15px] font-bold text-slate-800">
            {formatNumber(item.stockQty, uiLang)} <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
          </div>
        </div>
        <div className="rounded-lg bg-white px-3 py-2 shadow-sm">
          <div className="text-[10px] text-slate-400">{t('pharmacy.inventory.tile.reorder', { defaultValue: 'Reorder level' })}</div>
          <div className="font-mono text-[15px] font-bold text-slate-800">
            {formatNumber(item.reorderLevel, uiLang)} <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
          </div>
        </div>
        <div className="rounded-lg bg-white px-3 py-2 shadow-sm">
          <div className="text-[10px] text-slate-400">{t('pharmacy.inventory.tile.batches', { defaultValue: 'Batches' })}</div>
          <div className="font-mono text-[15px] font-bold text-slate-800">
            {formatNumber(item.batchCount, uiLang)}
          </div>
        </div>
        <div className="rounded-lg bg-white px-3 py-2 shadow-sm">
          <div className="text-[10px] text-slate-400">{t('pharmacy.inventory.tile.nextExpiry', { defaultValue: 'Next expiry' })}</div>
          <div className="font-mono text-[15px] font-bold text-slate-800">
            {item.nextExpiryDate ? formatClinicDate(item.nextExpiryDate, uiLang) : '—'}
          </div>
        </div>
      </div>
      {/* QA-267: the batches themselves, earliest expiry first (use that one first). */}
      {item.batches.length === 0 ? (
        <p className="mt-3 text-[12px] text-slate-400">
          {t('pharmacy.inventory.noBatches', { defaultValue: 'No batches recorded for this item.' })}
        </p>
      ) : (
        <table className="mt-3 w-full overflow-hidden rounded-lg bg-white text-start text-[12px] shadow-sm">
          <caption className="sr-only">
            {t('pharmacy.inventory.batchCaption', {
              defaultValue: 'Batches of {{item}}',
              item: [item.genericName, item.strength].filter(Boolean).join(' '),
            })}
          </caption>
          <thead className="bg-slate-100 text-[10px] uppercase tracking-wide text-slate-500 rtl:tracking-normal">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('pharmacy.inventory.batchColumn.batch', { defaultValue: 'Batch' })}</th>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('pharmacy.inventory.batchColumn.quantity', { defaultValue: 'Quantity' })}</th>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('pharmacy.inventory.batchColumn.expiry', { defaultValue: 'Expiry' })}</th>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('pharmacy.inventory.batchColumn.received', { defaultValue: 'Received' })}</th>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('pharmacy.inventory.batchColumn.state', { defaultValue: 'State' })}</th>
              <th scope="col" className="px-3 py-2 text-start font-semibold">
                <span className="sr-only">{t('pharmacyStock.correct.column')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {item.batches.map((batch) => (
              <tr key={batch.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-mono text-slate-700">{batch.batchNumber}</td>
                <td className="px-3 py-2 font-mono text-slate-700">
                  {formatNumber(batch.quantity, uiLang)} {item.unit}
                </td>
                <td className="px-3 py-2 font-mono text-slate-700">
                  {batch.expiryDate ? formatClinicDate(batch.expiryDate, uiLang) : '—'}
                </td>
                <td className="px-3 py-2 font-mono text-slate-500">
                  {batch.receivedAt ? formatClinicDate(batch.receivedAt, uiLang) : '—'}
                </td>
                <td className="px-3 py-2">
                  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${BATCH_STATE[batch.state].pill}`}>
                    {t(`pharmacy.inventory.batchState.${batch.state}`, {
                      defaultValue: BATCH_STATE[batch.state].label,
                    })}
                  </span>
                </td>
                <td className="px-3 py-2 text-end">
                  <button
                    type="button"
                    onClick={() => {
                      setStockNotice(null);
                      setCorrectTarget({ itemId: item.id, batch });
                    }}
                    aria-label={t('pharmacyStock.correct.openFor', { batch: batch.batchNumber })}
                    className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    {t('pharmacyStock.correct.open')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  return (
    <OpsShell
      title={t('pharmacy.inventory.title')}
      subtitle={t('pharmacy.inventory.pageCaption', {
        defaultValue: 'Stock levels · {{pharmacy}} · {{date}}',
        pharmacy:
          data?.profile?.displayName ??
          data?.organization?.name ??
          t('pharmacy.reports.fallbackName', { defaultValue: 'Pharmacy' }),
        date: formatClinicDate(clinicTodayKey(), uiLang),
      })}
      eyebrow={t('pharmacy.dashboard.eyebrow')}
      navItems={PHARMACY_NAV_ITEMS(t, pharmacyNavCounts(data, unreadMessages))}
      accent="emerald"
      variant="pharmacy"
    >
      <PharmacyLoadError error={error} onRetry={() => void refetch()} />
        <div className="relative flex min-h-full flex-col overflow-y-auto bg-slate-50">
        {/* QA-273: the title and caption are in the top bar only (they were shown twice, and the top
            bar promised a "procurement workflow" the portal does not have). */}
        <div className="mx-6 mb-4 mt-5 flex shrink-0 flex-wrap items-center justify-end gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filtered.length === 0}
              title={t('pharmacy.inventory.exportTitle', {
                defaultValue: 'Exports the items shown, with the current filter and search, as a CSV file',
              })}
              onClick={() => {
                setExportError(null);
                try {
                  // QA-270: the items shown (filter + search), with usable and expired stock, through
                  // the shared CSV helper (Arabic opens correctly in Excel; no formulas can run).
                  downloadCsv(`pharmacy-inventory-${clinicTodayKey()}.csv`, [
                    [
                      'sku',
                      'generic_name',
                      'brand_name',
                      'strength',
                      'form',
                      'usable_stock',
                      'expired_stock',
                      'unit',
                      'reorder_level',
                      'stock_status',
                      'expiring_soon',
                      'next_expiry',
                      'controlled',
                    ],
                    ...filtered.map((row) => [
                      row.sku,
                      row.genericName,
                      row.brandName,
                      row.strength,
                      row.form,
                      row.stockQty,
                      row.expiredQty,
                      row.unit,
                      row.reorderLevel,
                      row.stockStatus,
                      row.expiringSoon,
                      row.nextExpiryDate,
                      row.isControlled,
                    ]),
                  ]);
                } catch (err) {
                  console.warn(`[pharmacy] inventory export failed: ${err instanceof Error ? err.message : String(err)}`);
                  setExportError(
                    t('pharmacy.inventory.exportFailed', {
                      defaultValue: 'Could not create the export. Please try again.',
                    })
                  );
                }
              }}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {t('pharmacy.inventory.exportButton', { defaultValue: 'Export Stock Report' })}
            </button>
          </div>
        </div>

        {/* QA-624: staff receive stock here; dispensing takes it, earliest expiry first. */}
        <div className="mx-6 mb-3 flex flex-wrap items-center justify-between gap-2">
          <p role="note" className="text-[12px] text-slate-500">
            {t('pharmacyStock.inventoryNote')}
          </p>
          <button
            type="button"
            disabled={!data?.organization?.id}
            onClick={() => {
              setStockNotice(null);
              setReceiveOpen(true);
            }}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {t('pharmacyStock.receive.open')}
          </button>
        </div>
        {stockNotice ? (
          <div className="mx-6 mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
            {stockNotice}
          </div>
        ) : null}
        {receiveOpen && data?.organization?.id ? (
          <ReceiveStockDialog
            organizationId={data.organization.id}
            items={data.inventory ?? []}
            onClose={() => setReceiveOpen(false)}
            onSaved={() => {
              setReceiveOpen(false);
              setStockNotice(t('pharmacyStock.receive.saved'));
              refetch();
            }}
          />
        ) : null}
        {correctTarget && correctItem ? (
          <CorrectStockDialog
            item={correctItem}
            batch={correctTarget.batch}
            onClose={() => setCorrectTarget(null)}
            onSaved={() => {
              setCorrectTarget(null);
              setStockNotice(t('pharmacyStock.correct.saved'));
              refetch();
            }}
          />
        ) : null}

        {exportError ? (
          <div className="mx-6 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {exportError}
          </div>
        ) : null}

        <section className="mx-6 mb-4 grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: t('pharmacy.inventory.kpi.total', { defaultValue: 'Total SKUs' }), value: rows.length, color: 'text-slate-700', bg: 'bg-slate-50', filterKey: 'all' },
            { label: t('pharmacy.inventory.kpi.inStock', { defaultValue: 'In Stock' }), value: counts.in_stock, color: 'text-emerald-600', bg: 'bg-emerald-50', filterKey: 'in_stock' },
            { label: t('pharmacy.inventory.kpi.lowCritical', { defaultValue: 'Low / Critical' }), value: lowOrCritical, color: 'text-amber-600', bg: 'bg-amber-50', filterKey: 'low_or_critical' },
            { label: t('pharmacy.inventory.kpi.out', { defaultValue: 'Out of Stock' }), value: counts.out_of_stock, color: 'text-red-700', bg: 'bg-red-50', filterKey: 'out_of_stock' },
            { label: t('pharmacy.inventory.kpi.expiring', { defaultValue: 'Expiring Soon' }), value: counts.expiring_soon, color: 'text-yellow-800', bg: 'bg-yellow-50', filterKey: 'expiring_soon' },
            // QA-265: items with expired units still on the shelf.
            { label: t('pharmacy.inventory.kpi.expired', { defaultValue: 'Expired Stock' }), value: counts.expired, color: 'text-red-800', bg: 'bg-red-50', filterKey: 'expired' },
          ].map((stat) => (
            <button
              key={stat.filterKey + stat.color}
              type="button"
              onClick={() => setFilter(stat.filterKey as FilterType)}
              aria-pressed={filter === stat.filterKey}
              className={`rounded-xl border px-4 py-3 shadow-sm text-start transition-all cursor-pointer hover:ring-2 hover:ring-emerald-300 ${stat.bg} ${
                filter === stat.filterKey ? 'ring-2 ring-emerald-500 border-emerald-300' : 'border-slate-100'
              }`}
            >
              <div className={`font-mono text-[22px] font-bold ${stat.color}`}>
                {loading ? '…' : formatNumber(stat.value, uiLang)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">{stat.label}</div>
            </button>
          ))}
        </section>

        <div className="mx-6 mb-4 flex shrink-0 flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="text"
              value={search}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('pharmacy.inventory.searchPh', {
                defaultValue: 'Drug name, brand, ATC code, category...',
              })}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 ps-9 pe-9 text-sm text-slate-700 transition-colors focus:border-emerald-400 focus:outline-none"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                aria-label={t('pharmacy.inventory.clearSearch', { defaultValue: 'Clear search' })}
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                // QA-273: a filter no longer clears the search (or the Dashboard's ?id= link).
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                  filter === key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {filterLabel(key, t)} ({formatNumber(counts[key], uiLang)})
              </button>
            ))}
          </div>
        </div>

        <section className="mx-6 mb-6 shrink-0 overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
          {isPhone ? (
            // QA-272: on a phone each item is a card, so stock, status and buttons are visible
            // without scrolling sideways through a 1,120 px table.
            <>
              {loading && !data ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  {t('pharmacy.inventory.loading', { defaultValue: 'Loading inventory…' })}
                </div>
              ) : null}
              {data && filtered.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  {t('pharmacy.inventory.emptySearch', { defaultValue: 'No items match your search' })}
                </div>
              ) : null}
              <ul className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const cfg = stockConfig[item.stockStatus];
                  return (
                    <li key={item.id} className={`border-s-4 px-4 py-3 ${cfg.row} ${cfg.border}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-sm font-semibold text-slate-800">
                          {item.genericName} {item.strength}
                        </span>
                        {renderBadges(item)}
                      </div>
                      <div className="break-words text-xs text-slate-400">
                        {[item.brandName, item.form, item.atcCode].filter(Boolean).join(' · ')}
                      </div>
                      {renderExpiredNote(item)}
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <dt className="text-slate-400">{t('pharmacy.inventory.column.stock', { defaultValue: 'Usable stock' })}</dt>
                          <dd className="font-mono font-bold text-slate-800">
                            {formatNumber(item.stockQty, uiLang)} {item.unit}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-400">{t('pharmacy.inventory.column.reorder', { defaultValue: 'Reorder level' })}</dt>
                          <dd className="font-mono text-slate-600">
                            {formatNumber(item.reorderLevel, uiLang)} {item.unit}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-slate-400">{t('pharmacy.inventory.column.category', { defaultValue: 'Category' })}</dt>
                          <dd className="break-words text-slate-600">{item.category ?? '—'}</dd>
                        </div>
                      </dl>
                      <div className="mt-2">{renderStatus(item)}</div>
                      <div className="mt-3 flex flex-wrap items-center gap-2">{renderActions(item)}</div>
                      {expandedBatchId === item.id ? (
                        <div className="-mx-4 mt-3 overflow-x-auto">{renderBatchPanel(item)}</div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[1120px]">
              {/* QA-271: the table had no column headers. */}
              <div className="grid grid-cols-[2fr_1fr_1fr_100px_160px_160px] border-b border-slate-100 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.3em] text-slate-400 rtl:font-sans rtl:tracking-normal">
                <div>{t('pharmacy.inventory.column.item', { defaultValue: 'Item' })}</div>
                <div>{t('pharmacy.inventory.column.category', { defaultValue: 'Category' })}</div>
                <div>{t('pharmacy.inventory.column.stock', { defaultValue: 'Usable stock' })}</div>
                <div>{t('pharmacy.inventory.column.reorder', { defaultValue: 'Reorder level' })}</div>
                <div>{t('pharmacy.inventory.column.status', { defaultValue: 'Status' })}</div>
                <div>{t('pharmacy.inventory.column.actions', { defaultValue: 'Actions' })}</div>
              </div>
              {loading && !data ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  {t('pharmacy.inventory.loading', { defaultValue: 'Loading inventory…' })}
                </div>
              ) : null}

              {data && filtered.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-400">
                  {t('pharmacy.inventory.emptySearch', { defaultValue: 'No items match your search' })}
                </div>
              ) : null}

              {filtered.map((item, index) => {
                const cfg = stockConfig[item.stockStatus];
                const stockPct =
                  item.reorderLevel > 0
                    ? Math.min(100, (item.stockQty / Math.max(item.reorderLevel * 3, 1)) * 100)
                    : 100;
                const isBatchOpen = expandedBatchId === item.id;

                return (
                  <Fragment key={item.id}>
                    <div
                      className={`grid min-h-16 grid-cols-[2fr_1fr_1fr_100px_160px_160px] items-center border-b border-[#F8FAFC] border-s-4 px-5 py-3.5 transition-colors hover:bg-emerald-50 ${cfg.row} ${cfg.border} ${index === filtered.length - 1 && !isBatchOpen ? 'border-b-0' : ''}`}
                    >
                    <div className="pe-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-slate-800">
                          {item.genericName} {item.strength}
                        </span>
                        {renderBadges(item)}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {[item.brandName, item.form, item.atcCode].filter(Boolean).join(' · ')}
                      </div>
                      {renderExpiredNote(item)}
                    </div>

                    <div className={`text-xs ${item.category ? 'text-slate-500' : 'text-slate-300'}`}>{item.category ?? '—'}</div>

                    <div>
                      <div
                        className={`font-mono text-[15px] font-bold ${
                          item.stockStatus === 'out_of_stock'
                            ? 'text-red-700'
                            : item.stockStatus === 'low' || item.stockStatus === 'critical'
                              ? 'text-amber-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {formatNumber(item.stockQty, uiLang)}{' '}
                        <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
                      </div>
                      <div className="mt-1 h-1.5 w-24 rounded-full bg-slate-200">
                        <div
                          className={`h-1.5 rounded-full ${cfg.dot}`}
                          style={{ width: `${stockPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="font-mono text-[12px] text-slate-500">
                      {formatNumber(item.reorderLevel, uiLang)} {item.unit}
                    </div>

                    <div>
                      {renderStatus(item)}
                    </div>

                    <div className="flex items-center gap-1.5">{renderActions(item)}</div>
                  </div>
                    {isBatchOpen ? renderBatchPanel(item) : null}
                  </Fragment>
                );
              })}
            </div>
          </div>
          )}
        </section>
      </div>
    </OpsShell>
  );
};
