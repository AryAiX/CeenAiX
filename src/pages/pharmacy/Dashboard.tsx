import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Clock,
  MessageSquare,
  Pill,
  Shield,
  type LucideIcon,
} from 'lucide-react';
import { OpsShell } from '../../components/OpsShell';
import { useIsPhone } from '../../hooks/use-is-phone';
import { PharmacyLicenceFacts } from './PharmacyLicenceFacts';
import { PharmacyLoadError } from './PharmacyLoadError';
import { PharmacyNewPrescriptionsBanner } from './PharmacyNewPrescriptionsBanner';
import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import type { PharmacyQueuePrescriptionItem } from '../../hooks/use-pharmacy-prescription-queue';
import { formatLocaleCurrency, formatLocaleDigits } from '../../lib/i18n-ui';
import { clinicTodayKey, formatClinicDate } from '../../lib/clinic-booking-time';
import { groupReportPrescriptions, summarizeDay } from './report-figures';
import { summarizeRevenue } from './revenue-figures';
import { PHARMACY_NAV_ITEMS, pharmacyNavCounts } from './navItems';
import { inventoryAlerts, summarizeInventoryRisk, type InventoryAlertReason } from './inventory-status';
import {
  inferPrescriptionWorkflowStatus,
  prescriptionReference,
  type PharmacyPrescriptionWorkflowStatus,
} from './prescription-status';

const formatNumber = (value: number | null | undefined, language: string) =>
  typeof value === 'number' ? formatLocaleDigits(value, language) : '—';

const avatarClasses = [
  'bg-rose-500',
  'bg-teal-500',
  'bg-blue-500',
  'bg-purple-500',
  'bg-amber-500',
  'bg-emerald-600',
  'bg-indigo-500',
  'bg-fuchsia-500',
];

// QA-305: initials in any script (a one-word Arabic name showed "XX").
const initialsFor = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const letters = parts.length >= 2 ? [...parts[0]][0] + [...parts[1]][0] : [...parts[0]].slice(0, 2).join('');
  return letters.toUpperCase();
};

const avatarClassFor = (seed: string) => {
  const hash = Array.from(seed).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return avatarClasses[hash % avatarClasses.length];
};

type QueueWorkflow = 'new' | 'in_progress' | 'on_hold';

const statusStyle: Record<QueueWorkflow, { bg: string; text: string; border: string; button: string }> = {
  new: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-s-blue-500', button: 'bg-emerald-600' },
  in_progress: { bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-s-teal-500', button: 'bg-emerald-600' },
  on_hold: { bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-s-amber-500', button: 'bg-amber-500' },
};

interface PharmacyKpi {
  key: string;
  label: string;
  value: string | number;
  helper: string;
  icon: LucideIcon;
  tone: 'emerald' | 'blue' | 'amber';
  route: string;
}

interface PharmacyDashboardPrescription {
  id: string;
  reference: string;
  patientName: string;
  patientInitials: string;
  avatarClass: string;
  prescriber: string;
  medications: string[];
  waitMinutes: number;
  quantity: number | null;
  priority: PharmacyQueuePrescriptionItem['priority'];
  insurer: string;
  workflow: PharmacyPrescriptionWorkflowStatus;
}

/**
 * QA-303: one entry per prescription with the same status as the Dispensing page. "On hold" was
 * decided by a quantity of 0 (not by the on-hold status), and a prescription with one cancelled
 * medicine never counted as dispensed, so it stayed in the queue for ever.
 */
const groupPrescriptionItems = (items: PharmacyQueuePrescriptionItem[]): PharmacyDashboardPrescription[] => {
  const grouped = new Map<string, PharmacyQueuePrescriptionItem[]>();

  for (const item of items) {
    const existing = grouped.get(item.prescriptionId) ?? [];
    existing.push(item);
    grouped.set(item.prescriptionId, existing);
  }

  return Array.from(grouped.entries()).map(([prescriptionId, group]) => {
    const first = group[0];
    const open = group.filter((item) => item.workflowStatus !== 'cancelled');
    const shown = open.length > 0 ? open : group;

    return {
      id: prescriptionId,
      reference: prescriptionReference(prescriptionId),
      patientName: first.patientName,
      patientInitials: initialsFor(first.patientName),
      avatarClass: avatarClassFor(prescriptionId),
      prescriber: first.prescriber,
      medications: shown.map((item) => item.medication).filter(Boolean),
      waitMinutes: Math.max(...shown.map((item) => item.waitMinutes)),
      quantity: shown.reduce<number | null>((sum, item) => {
        if (sum == null && item.quantity == null) {
          return null;
        }

        return (sum ?? 0) + (item.quantity ?? 0);
      }, null),
      priority: group.some((item) => item.priority === 'stat') ? 'stat' : first.priority,
      insurer: first.insuranceProvider?.trim() ?? '',
      workflow: inferPrescriptionWorkflowStatus(group),
    };
  });
};

export const PharmacyDashboard = () => {
  const { t, i18n } = useTranslation('common');
  const uiLang = i18n.language ?? 'en';
  const { data, loading, error, refetch } = usePharmacyPrescriptionQueue();
  const unreadMessages = usePharmacyUnreadMessages();
  const isPhone = useIsPhone();
  const [showDispensed, setShowDispensed] = useState(false);

  const prescriptionGroups = useMemo(() => groupPrescriptionItems(data?.queue ?? []), [data?.queue]);
  const inQueue = useMemo(
    () => prescriptionGroups.filter((prescription) => prescription.workflow === 'new' || prescription.workflow === 'in_progress'),
    [prescriptionGroups]
  );
  const onHoldPrescriptions = useMemo(
    () => prescriptionGroups.filter((prescription) => prescription.workflow === 'on_hold'),
    [prescriptionGroups]
  );
  // QA-303: open prescriptions, longest wait first (the heading said "sorted by wait time"; they were not).
  const activePrescriptions = useMemo(
    () =>
      [...inQueue, ...onHoldPrescriptions].sort(
        (a, b) => b.waitMinutes - a.waitMinutes || a.reference.localeCompare(b.reference)
      ),
    [inQueue, onHoldPrescriptions]
  );
  const dispensedPrescriptions = useMemo(
    () => prescriptionGroups.filter((prescription) => prescription.workflow === 'dispensed' || prescription.workflow === 'picked_up'),
    [prescriptionGroups]
  );
  // QA-304: the same items as the Inventory figures and the menu badge, with every reason.
  const stockAlerts = useMemo(() => inventoryAlerts(data?.inventory ?? []), [data?.inventory]);
  const reasonLabel = (reason: InventoryAlertReason) =>
    t(`pharmacy.dashboard.alertReason.${reason}`, { defaultValue: reason });
  const risk = useMemo(() => summarizeInventoryRisk(data?.inventory ?? []), [data?.inventory]);
  const onHold = onHoldPrescriptions.length;
  // QA-301: today in Dubai (it counted every prescription and every paid claim ever).
  const todayKey = clinicTodayKey();
  const today = useMemo(() => summarizeDay(groupReportPrescriptions(data?.queue ?? []), todayKey), [data?.queue, todayKey]);
  const paidToday = useMemo(
    () => summarizeRevenue(data?.claims ?? [], todayKey).paidToday,
    [data?.claims, todayKey]
  );
  const todayIds = useMemo(
    () => new Set(groupReportPrescriptions(data?.queue ?? []).filter((p) => p.dayKey === todayKey).map((p) => p.prescriptionId)),
    [data?.queue, todayKey]
  );
  const dispensedToday = useMemo(
    () => dispensedPrescriptions.filter((prescription) => todayIds.has(prescription.id)),
    [dispensedPrescriptions, todayIds]
  );
  const stockAlertSummary = stockAlerts
    .slice(0, 4)
    .map((alert) => `${alert.name} (${reasonLabel(alert.reasons[0])})`)
    .join(' · ');
  const oldestQueueItem = inQueue.reduce<PharmacyDashboardPrescription | null>(
    (oldest, item) => (!oldest || item.waitMinutes > oldest.waitMinutes ? item : oldest),
    null
  );

  const kpis = useMemo<PharmacyKpi[]>(
    () => [
      {
        key: 'today',
        label: t('pharmacy.dashboard.kpiReceivedToday', { defaultValue: 'Received Today' }),
        value: today.received,
        helper: t('pharmacy.dashboard.kpiReceivedTodayHelper', {
          dispensed: formatNumber(today.dispensed, uiLang),
          open: formatNumber(today.open, uiLang),
          onHold: formatNumber(today.onHold, uiLang),
          defaultValue: '{{dispensed}} dispensed · {{open}} open · {{onHold}} on hold',
        }),
        icon: Pill,
        tone: 'emerald',
        route: '/pharmacy/dispensing',
      },
      {
        key: 'queue',
        label: t('pharmacy.dashboard.kpiInQueue', { defaultValue: 'In Queue' }),
        value: inQueue.length,
        helper: oldestQueueItem
          ? t('pharmacy.dashboard.kpiInQueueOldest', {
              minutes: formatNumber(oldestQueueItem.waitMinutes, uiLang),
              name: oldestQueueItem.patientName,
              defaultValue: 'Longest wait: {{minutes}} min ({{name}})',
            })
          : t('pharmacy.dashboard.kpiInQueueNone', { defaultValue: 'Nobody is waiting' }),
        icon: Clock,
        tone: 'blue',
        route: '/pharmacy/dispensing',
      },
      {
        key: 'stock',
        label: t('pharmacy.dashboard.kpiStockAlerts', { defaultValue: 'Stock Alerts' }),
        value: stockAlerts.length,
        helper: t('pharmacy.dashboard.kpiStockAlertsHelper', {
          out: formatNumber(risk.outOfStock, uiLang),
          low: formatNumber(risk.lowOrCritical, uiLang),
          expiring: formatNumber(risk.expiringSoon, uiLang),
          expired: formatNumber(risk.expired, uiLang),
          defaultValue: '{{out}} out · {{low}} low · {{expiring}} expiring · {{expired}} expired',
        }),
        icon: AlertTriangle,
        tone: 'amber',
        route: '/pharmacy/inventory',
      },
      {
        key: 'paid',
        label: t('pharmacy.dashboard.kpiPaidToday', { defaultValue: 'Paid Today' }),
        value: formatLocaleCurrency(paidToday.amount, uiLang),
        helper: t('pharmacy.revenue.kpiPaidTodayHelper', {
          count: paidToday.count,
          defaultValue: '{{count}} claims paid today',
        }),
        icon: CircleDollarSign,
        tone: 'emerald',
        route: '/pharmacy/revenue',
      },
    ],
    [inQueue.length, oldestQueueItem, paidToday, risk, stockAlerts, t, today, uiLang]
  );

  return (
    <OpsShell
      title={t('pharmacy.dashboard.title')}
      subtitle={t('pharmacy.dashboard.pageCaption', {
        // QA-305: the pharmacy and the Dubai date.
        pharmacy: data?.profile?.displayName ?? data?.organization?.name ?? t('pharmacy.dashboard.fallbackName', { defaultValue: 'Pharmacy' }),
        date: formatClinicDate(todayKey, uiLang),
        defaultValue: '{{pharmacy}} · {{date}}',
      })}
      eyebrow={t('pharmacy.dashboard.eyebrow')}
      navItems={PHARMACY_NAV_ITEMS(t, pharmacyNavCounts(data, unreadMessages))}
      accent="emerald"
      variant="pharmacy"
    >
      <div className="flex min-h-full flex-col overflow-y-auto bg-slate-50">
        {/* QA-305: the shared banner with a plain message (it showed the raw error, with an English "Retry"). */}
        <div className="mx-4 sm:mx-6 mt-5 empty:hidden">
<PharmacyLoadError error={error} onRetry={() => void refetch()} />
        </div>
        {/* QA-602 (B-P04): prescriptions that arrived while the page is open */}
        <PharmacyNewPrescriptionsBanner
          organizationId={data?.organization?.id}
          queue={data?.queue}
          onRefresh={() => void refetch()}
          className="mx-4 sm:mx-6 mt-5"
        />
        {stockAlerts.length > 0 ? (
          <div className="mx-4 sm:mx-6 mt-5 flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="min-w-0 flex-1" data-testid="stock-banner">
            <span className="text-[13px] font-semibold text-amber-800">
              {t('pharmacy.dashboard.stockBanner', {
                count: stockAlerts.length,
                defaultValue: '{{count}} items need attention:',
              })}{' '}
            </span>
            <span className="text-[12px] text-amber-700">{stockAlertSummary}</span>
          </div>
          <Link
            to="/pharmacy/inventory"
            className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-amber-700"
          >
            {t('pharmacy.dashboard.viewInventory', { defaultValue: 'View Inventory' })}
          </Link>
        </div>
        ) : null}

        <section className="mx-4 sm:mx-6 mt-4 grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            const toneClass =
              kpi.tone === 'blue'
                ? 'border-blue-300 text-blue-600 bg-blue-50'
                : kpi.tone === 'amber'
                  ? 'border-slate-100 text-amber-600 bg-amber-50'
                  : 'border-slate-100 text-emerald-600 bg-emerald-50';

            return (
              <Link
                key={kpi.key}
                to={kpi.route}
                className={`block rounded-xl border bg-white p-4 shadow-sm transition hover:ring-2 hover:ring-emerald-300 cursor-pointer ${
                  kpi.tone === 'blue' ? 'border-blue-300' : 'border-slate-100'
                }`}
              >
                <div className="mb-2 flex items-start justify-between">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-full ${toneClass}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  {kpi.tone === 'blue' || kpi.tone === 'amber' ? (
                    <span className={`mt-1 h-2 w-2 rounded-full ${kpi.tone === 'blue' ? 'bg-blue-500' : 'bg-amber-500'}`} />
                  ) : null}
                </div>
                <div
                  className={`font-mono font-bold ${
                    kpi.tone === 'blue'
                      ? 'text-blue-600'
                      : kpi.tone === 'amber'
                        ? 'text-amber-600'
                        : 'text-slate-900'
                  } ${typeof kpi.value === 'string' && kpi.value.length > 8 ? 'text-[16px]' : 'text-[30px]'}`}
                >
                  {loading ? '…' : typeof kpi.value === 'number' ? formatNumber(kpi.value, uiLang) : kpi.value}
                </div>
                <div className="mb-1 text-[10px] uppercase tracking-[0.3em] text-slate-400 rtl:tracking-normal">{kpi.label}</div>
                <div className="text-[11px] text-slate-400">{kpi.helper}</div>
                {kpi.key === 'today' ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-600"
                      style={{
                        width:
                          today.received > 0 ? `${Math.min(100, (today.dispensed / today.received) * 100)}%` : '0%',
                      }}
                    />
                  </div>
                ) : null}
              </Link>
            );
          })}
        </section>

        {data ? <PharmacyLicenceFacts profile={data.profile ?? null} /> : null}

        <section className="mx-4 sm:mx-6 mt-4 rounded-xl border border-slate-100 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-[16px] font-bold text-slate-900">
                {t('pharmacy.dashboard.queueHeading', { defaultValue: 'Prescription Queue' })}
              </h2>
              <div className="text-[12px] text-slate-400">
                {t('pharmacy.dashboard.queueCaption', { defaultValue: 'Waiting to be dispensed, longest wait first' })}
              </div>
            </div>
            <Link to="/pharmacy/dispensing" className="text-[13px] font-medium text-emerald-600 hover:text-emerald-700">
              {t('pharmacy.dashboard.viewAll', { defaultValue: 'View all' })}
            </Link>
          </div>

          <ul>
          {activePrescriptions.slice(0, 8).map((item) => {
            const workflow = item.workflow as QueueWorkflow;
            const style = statusStyle[workflow];
            const statusBadge = (
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${style.bg} ${style.text}`}>
                {t(`pharmacy.dashboard.status.${workflow}`, { defaultValue: workflow })}
              </span>
            );
            const avatar = (
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white ${item.avatarClass}`}
                aria-hidden="true"
              >
                {item.patientInitials}
              </div>
            );
            const medicines =
              item.medications.join(' + ') || t('pharmacy.dashboard.medicationMissing', { defaultValue: 'Medicine not recorded' });
            const waitLine = t('pharmacy.dashboard.waitAndQuantity', {
              minutes: formatNumber(item.waitMinutes, uiLang),
              quantity: item.quantity == null ? '—' : formatNumber(item.quantity, uiLang),
              defaultValue: '{{minutes}} min wait · Qty {{quantity}}',
            });
            const insurerLabel = item.insurer || t('pharmacy.dashboard.noInsurer', { defaultValue: 'No insurer recorded' });
            const priorityLabel = t(`pharmacy.dashboard.priority.${item.priority}`, { defaultValue: item.priority });
            const actionLabel = (
              <span className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white ${style.button}`}>
                {workflow === 'on_hold'
                  ? t('pharmacy.dashboard.actionResume', { defaultValue: 'Resume' })
                  : workflow === 'in_progress'
                    ? t('pharmacy.dashboard.actionContinue', { defaultValue: 'Continue' })
                    : t('pharmacy.dashboard.actionDispense', { defaultValue: 'Dispense' })}
              </span>
            );
            return (
              <li key={item.id} data-testid="queue-row">
              {/* QA-306: on a phone, a card (the row had fixed 90 / 220 / 150 px columns and ran off the screen). */}
              {isPhone ? (
                <Link
                  to={`/pharmacy/dispensing?id=${item.id}`}
                  data-testid="queue-card"
                  className={`block space-y-2 border-b border-s-4 border-slate-50 px-4 py-3 transition hover:bg-emerald-50 ${style.border}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    {statusBadge}
                    {actionLabel}
                  </div>
                  <div className="flex min-w-0 items-center gap-3">
                    {avatar}
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-slate-800">{item.patientName}</div>
                      <div className="truncate font-mono text-[10px] text-slate-400">{item.reference}</div>
                    </div>
                  </div>
                  <div className="text-[12px] text-slate-600">{medicines}</div>
                  <div className="text-[11px] text-slate-400">
                    {waitLine} · {insurerLabel} · {priorityLabel}
                  </div>
                </Link>
              ) : (
                <Link
                  to={`/pharmacy/dispensing?id=${item.id}`}
                  className={`flex min-h-20 items-center gap-4 border-b border-s-4 border-slate-50 px-5 transition hover:bg-emerald-50 ${style.border}`}
                >
                  <div className="w-[90px] shrink-0">
                    {statusBadge}
                  </div>

                  <div className="flex w-[220px] shrink-0 items-center gap-3">
                    {avatar}
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-slate-800">{item.patientName}</div>
                      <div className="truncate font-mono text-[10px] text-slate-400">{item.reference}</div>
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] text-slate-600">{item.prescriber}</div>
                    <div className="truncate text-[12px] text-slate-500">
                      {medicines}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {waitLine}
                    </div>
                  </div>

                  <div className="w-[150px] shrink-0">
                    <div className="truncate text-[11px] text-slate-600">
                      {insurerLabel}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {priorityLabel}
                    </div>
                  </div>

                  <div className="shrink-0">{actionLabel}</div>
                </Link>
              )}
              </li>
            );
          })}
          </ul>

          {!loading && activePrescriptions.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-500">
              {t('pharmacy.dashboard.queueEmpty', { defaultValue: 'Nothing in the queue right now.' })}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setShowDispensed((current) => !current)}
            aria-expanded={showDispensed}
            className="flex w-full items-center justify-between border-t border-slate-100 px-5 py-3 text-start transition hover:bg-slate-50"
          >
            <span className="text-[13px] font-medium text-slate-500">
              {t('pharmacy.dashboard.dispensedToday', {
                count: dispensedToday.length,
                defaultValue: '{{count}} of today’s prescriptions dispensed',
              })}
            </span>
            {showDispensed ? (
              <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
          </button>

          {showDispensed
            ? dispensedToday.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  data-testid="dispensed-row"
                  className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 border-b border-s-4 border-slate-50 border-s-emerald-500 bg-emerald-50/30 px-5 py-2 sm:flex-nowrap sm:py-0"
                >
                  <div className="shrink-0 sm:w-[90px]">
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                      {t(`pharmacy.dashboard.status.${item.workflow}`, { defaultValue: item.workflow })}
                    </span>
                  </div>
                  <div className="flex min-w-0 shrink-0 items-center gap-3 sm:w-[220px]">
                    <div className={`flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-bold text-white ${item.avatarClass}`}>
                      {item.patientInitials}
                    </div>
                    <div>
                      <div className="text-[12px] font-medium text-slate-600">{item.patientName}</div>
                    </div>
                  </div>
                  <div className="min-w-0 basis-full text-[11px] text-slate-400 sm:basis-auto sm:flex-1">{item.medications.join(' · ')}</div>
                </div>
              ))
            : null}
        </section>

        <section className="mx-4 sm:mx-6 mb-6 mt-4 grid gap-4 lg:grid-cols-2">
          <article className="rounded-xl border border-slate-100 bg-white shadow-sm">
            <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
              <AlertCircle className="h-4 w-4 text-amber-600" />
              <h3 className="text-[14px] font-bold text-slate-800">
                {t('pharmacy.dashboard.kpiStockAlerts', { defaultValue: 'Stock Alerts' })}
              </h3>
            </div>
            <ul className="divide-y divide-slate-50">
              {stockAlerts.slice(0, 8).map((alert) => {
                const urgent = alert.reasons[0] === 'out_of_stock' || alert.reasons[0] === 'expired';
                return (
                  <li
                    key={alert.id}
                    data-testid="stock-alert"
                    className={`border-s-[3px] px-5 py-3.5 ${
                      urgent ? 'border-s-red-500 bg-red-50' : alert.reasons[0] === 'expiring' ? 'border-s-orange-500 bg-orange-50' : 'border-s-amber-500 bg-amber-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-slate-800">{alert.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {t('pharmacy.dashboard.alertStock', {
                            sku: alert.sku,
                            count: alert.stock,
                            units: formatNumber(alert.stock, uiLang),
                            defaultValue: '{{sku}} · {{units}} usable units',
                          })}
                        </div>
                        <div className={`mt-0.5 text-[11px] ${urgent ? 'text-red-600' : 'text-amber-700'}`}>
                          {alert.reasons.map(reasonLabel).join(' · ')}
                        </div>
                      </div>
                      {/* QA-304: the portal cannot order stock ("Order Urgently" / "Order Now"). */}
                      <Link
                        to="/pharmacy/inventory"
                        className="shrink-0 rounded-md bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                      >
                        {t('pharmacy.dashboard.viewInInventory', { defaultValue: 'View in Inventory' })}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
            {stockAlerts.length > 8 ? (
              <div className="border-t border-slate-50 px-5 py-3 text-[12px] text-slate-500">
                {t('pharmacy.dashboard.moreAlerts', { count: stockAlerts.length - 8, defaultValue: '{{count}} more in Inventory' })}
              </div>
            ) : null}
            {!loading && stockAlerts.length === 0 ? (
              <div className="p-5 text-sm text-emerald-700">
                <Shield className="me-2 inline h-4 w-4" aria-hidden="true" />
                {t('pharmacy.dashboard.noStockAlerts', {
                  defaultValue: 'No items are low, out of stock, expiring soon or expired.',
                })}
              </div>
            ) : null}
          </article>

          <article className="rounded-xl border border-slate-100 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-slate-500" />
                <h3 className="text-[14px] font-bold text-slate-800">
                  {t('pharmacy.dashboard.messagesHeading', { defaultValue: 'Messages' })}
                </h3>
              </div>
              <Link to="/pharmacy/messages" className="text-[12px] font-medium text-emerald-600">
                {t('pharmacy.dashboard.viewAll', { defaultValue: 'View all' })}
              </Link>
            </div>
            {/* QA-302: real figures (the card had fixed texts: "Pharmacy → Doctor … Awaiting response…" and
                "Dispensing queue is synced with patient medication plans · Ready for app notifications"). */}
            <ul className="divide-y divide-slate-50">
              <li className="flex items-center justify-between gap-3 px-5 py-4" data-testid="messages-unread">
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-slate-700">
                    {t('pharmacy.dashboard.unreadHeading', { defaultValue: 'Unread messages' })}
                  </div>
                  <div className="text-[12px] text-slate-500">
                    {(unreadMessages ?? 0) > 0
                      ? t('pharmacy.dashboard.unreadCount', { count: unreadMessages, defaultValue: '{{count}} unread messages' })
                      : t('pharmacy.dashboard.unreadNone', { defaultValue: 'No unread messages' })}
                  </div>
                </div>
                <Link
                  to="/pharmacy/messages"
                  className="shrink-0 rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  {t('pharmacy.dashboard.openMessages', { defaultValue: 'Open Messages' })}
                </Link>
              </li>
              <li className="flex items-center justify-between gap-3 px-5 py-4" data-testid="messages-on-hold">
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-slate-700">
                    {t('pharmacy.dashboard.onHoldHeading', { defaultValue: 'Prescriptions on hold' })}
                  </div>
                  <div className="text-[12px] text-slate-500">
                    {onHold > 0
                      ? t('pharmacy.dashboard.onHoldCount', {
                          count: onHold,
                          defaultValue: '{{count}} prescriptions waiting for the doctor or the patient',
                        })
                      : t('pharmacy.dashboard.onHoldNone', { defaultValue: 'No prescriptions on hold' })}
                  </div>
                </div>
                <Link
                  to="/pharmacy/dispensing"
                  className="shrink-0 rounded-md bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-100"
                >
                  {t('pharmacy.dashboard.openDispensing', { defaultValue: 'Open Dispensing' })}
                </Link>
              </li>
            </ul>
          </article>
        </section>
      </div>
    </OpsShell>
  );
};
