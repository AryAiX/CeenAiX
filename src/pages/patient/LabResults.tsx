import React, { useEffect, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  FileText,
  Info,
  Mail,
  MessageSquare,
  Minus,
  Share2,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { BOX, EmptyBox, GreyFilter, LineMark, MINI_LABEL, Note, SectionTabs, StatCell, StatStrip, type StatSubTone } from '../../components/patient-ui/SectionParts';
import { plain } from '../../components/patient-ui/section-helpers';
import { ToneIcon } from '../../components/patient-ui/ToneIcon';
import { labResultsUi as lui, ui, type StatusTone } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { usePatientLabResults } from '../../hooks';
import type { PatientLabOrderRecord, PatientLabTrendSeries } from '../../hooks/use-patient-lab-results';
import { useAuth } from '../../lib/auth-context';
import {
  dateTimeFormatWithNumerals,
  formatLocaleDecimal,
  formatLocaleDigits,
  formatLocaleGrouped,
  formatLocaleNumberText,
  localePercentSign,
  resolveLocale,
} from '../../lib/i18n-ui';
import { labItemDisplayStatus, summarizeLabItemForReport, type LabDisplayStatus } from '../../lib/lab-report-item';
import { createPdfReport, drawPdfFooters, drawPdfHeader } from '../../lib/pdf-report';
import { savePdf, saveTextFile } from '../../lib/save-file';
import type { LabOrderItem } from '../../types';
import { selectLabResultCitations } from '../../lib/medical-citations';
import { MedicalSources } from '../../components/ai/MedicalSources';
import { useAppLook } from '../../lib/app-look';
import { CorrectedResultNote } from '../../components/CorrectedResultNote';

type LabTab = 'recent' | 'trends' | 'history' | 'upcoming' | 'reports';

const STATUS_COLOR: Record<LabDisplayStatus, string> = {
  normal: '#059669',
  abnormal: '#F59E0B',
  borderline: '#F59E0B',
  low: '#F59E0B',
  high: '#F59E0B',
  critical: '#EF4444',
  pending: '#64748B',
};

function withAlpha(hex: string, alpha: number): string {
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
}

function formatDate(language: string, iso: string, long = false): string {
  try {
    return new Intl.DateTimeFormat(
      resolveLocale(language),
      dateTimeFormatWithNumerals(
        language,
        long
          ? { year: 'numeric', month: 'long', day: 'numeric' }
          : { month: 'short', day: 'numeric' }
      )
    ).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Month label of a trend point: as stored ("Jun 2026") in English, in Arabic words and numbers in Arabic. */
function trendPointLabel(language: string, point: { visitDate: string; label: string }): string {
  if (!language.startsWith('ar')) return point.label;
  try {
    return new Intl.DateTimeFormat(
      resolveLocale(language),
      dateTimeFormatWithNumerals(language, { month: 'short', year: 'numeric' })
    ).format(new Date(point.visitDate));
  } catch {
    return point.label;
  }
}

function formatDateOnly(language: string, isoDate: string, long = false): string {
  try {
    const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number);
    const date = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1, 12));
    return new Intl.DateTimeFormat(
      resolveLocale(language),
      dateTimeFormatWithNumerals(
        language,
        long
          ? { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }
          : { month: 'short', day: 'numeric', timeZone: 'UTC' }
      )
    ).format(date);
  } catch {
    return isoDate;
  }
}

function formatTime(language: string, iso: string): string {
  try {
    return new Intl.DateTimeFormat(
      resolveLocale(language),
      dateTimeFormatWithNumerals(language, { hour: 'numeric', minute: '2-digit' })
    ).format(new Date(iso));
  } catch {
    return iso;
  }
}

function renderValue(item: LabOrderItem): string {
  if (item.numeric_value != null) {
    return item.result_unit ? `${item.numeric_value} ${item.result_unit}` : String(item.numeric_value);
  }
  if (item.result_value != null && item.result_value.trim() !== '') {
    return item.result_unit ? `${item.result_value} ${item.result_unit}` : item.result_value;
  }
  return '';
}

// The "Copy text" summary uses the same wording and the same "no value = no verdict" rule as the PDF (QA-069).
function buildReportText(order: PatientLabOrderRecord, dateStr: string, t: TFunction, language: string): string {
  const key = (name: string) => t(`patient.labResults.pdf.${name}`);
  const lines: string[] = [
    key('title'),
    '==================',
    `${key('lab')}: ${order.labName ?? key('titleFallback')}`,
    `${key('date')}: ${dateStr}`,
  ];
  if (order.doctorName) lines.push(`${key('doctor')}: ${order.doctorName}`);
  if (order.lab_order_code) lines.push(`${key('order')}: ${order.lab_order_code}`);
  lines.push('', key('testResults'), '------------');
  for (const item of order.parentItems) {
    const summary = summarizeLabItemForReport(item, t, language);
    const shown = [summary.value, summary.status].filter(Boolean).join(' — ');
    lines.push(`${item.test_name}: ${shown}`);
    if (item.reference_text) lines.push(`  ${key('reference')}: ${item.reference_text}`);
  }
  if (order.overall_comment) {
    lines.push('', key('doctorComment'), '--------------', order.overall_comment);
  }
  lines.push('', t('shared.pdf.brand'));
  return lines.join('\n');
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  normal: 'statusNormal',
  borderline: 'statusBorderline',
  high: 'statusHigh',
  elevated: 'statusHigh',
  low: 'statusLow',
  critical: 'statusCritical',
  abnormal: 'statusAbnormal',
};

function statusBadgeKey(category: LabDisplayStatus): string {
  switch (category) {
    case 'abnormal':
      return 'statusAbnormal';
    case 'normal':
      return 'statusNormal';
    case 'borderline':
      return 'statusBorderline';
    case 'high':
      return 'statusHigh';
    case 'low':
      return 'statusLow';
    case 'critical':
      return 'statusCritical';
    default:
      return 'statusPending';
  }
}

function getZonePosition(item: LabOrderItem): number | null {
  if (item.numeric_value == null) return null;
  const referenceMax = item.reference_max ?? null;
  const referenceMin = item.reference_min ?? null;
  if (referenceMax != null && referenceMax > 0) {
    const upper = Math.max(referenceMax * 1.6, item.numeric_value);
    return Math.min(100, Math.max(2, (item.numeric_value / upper) * 100));
  }
  if (referenceMin != null && referenceMin > 0) {
    const upper = Math.max(referenceMin * 2, item.numeric_value);
    return Math.min(100, Math.max(2, (item.numeric_value / upper) * 100));
  }
  return null;
}

function getItemColor(item: LabOrderItem): string {
  return item.category_color ?? STATUS_COLOR[labItemDisplayStatus(item)];
}

function zoneAxisMax(zones: LabOrderItem['reference_zones']): number | null {
  if (!zones || zones.length === 0) return null;
  const maxes = zones
    .map((z) => (typeof z.max === 'number' ? z.max : null))
    .filter((v): v is number => v != null);
  if (maxes.length === 0) return null;
  return Math.max(...maxes) * 1.15;
}

function zoneMarkerPercent(item: LabOrderItem): number | null {
  if (item.numeric_value == null) return null;
  const axisMax = zoneAxisMax(item.reference_zones);
  if (axisMax && axisMax > 0) {
    return Math.min(98, Math.max(2, (item.numeric_value / axisMax) * 100));
  }
  return getZonePosition(item);
}

interface ShareModalProps {
  order: PatientLabOrderRecord;
  language: string;
  shareMethod: 'link' | 'email' | 'whatsapp';
  shareSuccess: boolean;
  shareError: string | null;
  onMethodChange: (m: 'link' | 'email' | 'whatsapp') => void;
  onShare: () => void;
  onClose: () => void;
}

const WhatsAppIcon = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="#25D366">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
  </svg>
);

const SHARE_METHODS: Array<{
  id: 'link' | 'email' | 'whatsapp';
  labelKey: string;
  icon: React.ReactNode;
}> = [
  // Copies the report as text.
  { id: 'link', labelKey: 'patient.labResults.shareMethodCopy', icon: <Copy className="h-5 w-5" /> },
  { id: 'email', labelKey: 'patient.labResults.shareMethodEmail', icon: <Mail className="h-5 w-5" /> },
  { id: 'whatsapp', labelKey: 'patient.labResults.shareMethodWhatsapp', icon: <WhatsAppIcon /> },
];

const METHOD_SUCCESS_KEY: Record<'link' | 'email' | 'whatsapp', string> = {
  link: 'patient.labResults.shareSuccessCopy',
  email: 'patient.labResults.shareSuccessEmail',
  whatsapp: 'patient.labResults.shareSuccessWhatsapp',
};


/** Lab status colours follow the status rule: green normal, amber to monitor, red critical, grey pending. */
const statusTone = (status: LabDisplayStatus): StatusTone =>
  status === 'normal' ? 'green' : status === 'pending' ? 'grey' : status === 'critical' ? 'red' : 'amber';

const ShareModal: React.FC<ShareModalProps> = ({
  order,
  language,
  shareMethod,
  shareSuccess,
  shareError,
  onMethodChange,
  onShare,
  onClose,
}) => {
  const { t } = useTranslation('common');
  const dateStr = formatDate(language, order.results_released_at ?? order.ordered_at, true);

  if (shareSuccess) {
    return (
      <BottomSheet
        title={t('patient.labResults.shareTitle')}
        onClose={onClose}
        closeLabel={t('patient.labResults.shareClose')}
        footer={
          <button type="button" onClick={onClose} className={`${lui.btnPrimary} w-full`}>
            {t('patient.labResults.shareDone')}
          </button>
        }
      >
        <div className="grid justify-items-center gap-1.5 py-5 text-center">
          <ToneIcon name="check" hue="green" size={56} />
          <b className="mt-2 text-[17px] font-bold text-slate-900">{plain(t('patient.labResults.shareSuccessTitle'))}</b>
          <p className="max-w-xs text-sm text-slate-500">{t(METHOD_SUCCESS_KEY[shareMethod])}</p>
        </div>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      title={t('patient.labResults.shareTitle')}
      onClose={onClose}
      closeLabel={t('patient.labResults.shareClose')}
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onClose} className={ui.btnSecondary}>
            {t('patient.labResults.shareCancel')}
          </button>
          <button type="button" onClick={onShare} className={lui.btnPrimary}>
            <Share2 className="h-4 w-4" />
            {plain(t('patient.labResults.shareConfirm'))}
          </button>
        </div>
      }
    >
      <div className="grid gap-3 pb-3">
        <Note icon={<FileText className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
          <span>
            <b className="font-bold text-slate-800">{order.labName ?? t('patient.labResults.shareReportFallback')}</b>
            <br />
            {dateStr} · {t('patient.labResults.shareTestCount', { count: order.parentItems.length })}
          </span>
        </Note>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('patient.labResults.shareTitle')}>
          {SHARE_METHODS.map((m) => {
            const selected = shareMethod === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onMethodChange(m.id)}
                className={`flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[14px] border px-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
                  selected
                    ? 'border-slate-800 bg-white text-slate-900 shadow-[inset_0_0_0_1px_#1E293B]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {m.icon}
                {t(m.labelKey)}
              </button>
            );
          })}
        </div>
        <p className="text-[13px] text-slate-500">{t('patient.labResults.shareDisclaimerPlain')}</p>
        {shareError ? (
          <p role="alert" className="rounded-[14px] bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
            {shareError}
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
};

/**
 * Line chart for one lab value over time (HbA1c): violet line with a soft fill and a dashed green target line.
 * Drawn twice, narrow for a phone and wide for a desktop, so text stays the same size on both.
 */
const TrendChart = ({
  series,
  target,
  targetLabel,
  ariaLabel,
  width,
  height,
  pad,
  formatValue,
  language,
}: {
  series: PatientLabTrendSeries;
  target: number;
  targetLabel: string;
  ariaLabel: string;
  width: number;
  height: number;
  pad: number;
  formatValue: (value: number) => string;
  language: string;
}) => {
  const values = series.points.map((p) => p.value);
  const lo = Math.floor((Math.min(...values, target) - 0.5) * 2) / 2;
  const hi = Math.ceil((Math.max(...values, target) + 0.5) * 2) / 2;
  const top = 26;
  const bottom = height - 30;
  const n = series.points.length;
  const x = (i: number) => (n === 1 ? width / 2 : pad + (i * (width - 2 * pad)) / (n - 1));
  const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (bottom - top);
  const grid: number[] = [];
  const step = hi - lo > 4 ? 1 : 0.5;
  for (let v = lo; v <= hi + 1e-9; v += step) grid.push(Math.round(v * 10) / 10);
  const line = series.points.map((p, i) => `${x(i)},${y(p.value)}`).join(' L');
  const gradientId = `lab-trend-fill-${width}`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" role="img" aria-label={ariaLabel} direction="ltr">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7C3AED" stopOpacity="0.18" />
          <stop offset="1" stopColor="#7C3AED" stopOpacity="0" />
        </linearGradient>
      </defs>
      {grid.map((v) => (
        <g key={v}>
          <line x1={40} x2={width - 20} y1={y(v)} y2={y(v)} stroke="#F1F5F9" />
          <text x={32} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#94A3B8">
            {formatValue(v)}
          </text>
        </g>
      ))}
      <line x1={40} x2={width - 20} y1={y(target)} y2={y(target)} stroke="#059669" strokeDasharray="5 4" />
      <text x={width - 22} y={y(target) - 6} textAnchor="end" fontSize={11} fontWeight={700} fill="#047857">
        {targetLabel}
      </text>
      <path d={`M${line} L${x(n - 1)},${bottom} L${x(0)},${bottom}Z`} fill={`url(#${gradientId})`} />
      <path d={`M${line}`} fill="none" stroke="#6E3FD8" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      {series.points.map((p, i) => (
        <g key={`${p.label}-${i}`}>
          <circle cx={x(i)} cy={y(p.value)} r={6} fill="#fff" stroke="#6E3FD8" strokeWidth={3} />
          <text x={x(i)} y={y(p.value) - 14} textAnchor="middle" fontSize={13} fontWeight={800} fill="#0F172A">
            {formatValue(p.value)}{localePercentSign(language)}
          </text>
          <text x={x(i)} y={height - 10} textAnchor="middle" fontSize={12} fill="#64748B">
            {trendPointLabel(language, p)}
          </text>
        </g>
      ))}
    </svg>
  );
};

export const PatientLabResults: React.FC = () => {
  const { t, i18n } = useTranslation('common');
  // Phone app: shorter page names in the top row (Parnia's review #26); the website keeps its own.
  const appMode = useAppLook().app;
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientLabResults(user?.id);
  // QA-553: the patient sees a plain message; the database error only goes to the console.
  useEffect(() => {
    if (error) console.error('[PatientLabResults] lab results failed to load:', error);
  }, [error]);

  const [activeTab, setActiveTab] = useState<LabTab>('recent');
  const [expandedTests, setExpandedTests] = useState<string[]>([]);
  const [expandedVisits, setExpandedVisits] = useState<string[]>([]);
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [bookingDate, setBookingDate] = useState('');
  const [bookingTime, setBookingTime] = useState('08:00');
  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'abnormal' | 'normal'>('all');
  const [historySort, setHistorySort] = useState<'newest' | 'oldest'>('newest');
  const [previewOrder, setPreviewOrder] = useState<PatientLabOrderRecord | null>(null);
  const [shareOrder, setShareOrder] = useState<PatientLabOrderRecord | null>(null);
  const [shareMethod, setShareMethod] = useState<'link' | 'email' | 'whatsapp'>('link');
  const [shareSuccess, setShareSuccess] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const labOrders = useMemo<PatientLabOrderRecord[]>(() => data ?? [], [data]);

  const {
    resultedOrders,
    upcomingOrders,
    totalTests,
    latestVisit,
    abnormalTotal,
    trendsByCode,
    primaryLabName,
    secondaryLabName,
  } = useMemo(() => {
    const resulted: PatientLabOrderRecord[] = [];
    const upcoming: PatientLabOrderRecord[] = [];
    let total = 0;
    let abnormal = 0;
    const labNamesSeen = new Set<string>();
    let primaryLab: string | null = null;
    let secondaryLab: string | null = null;

    for (const order of labOrders) {
      const topLevel = order.parentItems;
      if (order.isUpcoming) {
        upcoming.push(order);
      } else {
        resulted.push(order);
        total += topLevel.length;
        // QA-551: same rule as the result badges (High, Low, Borderline, Critical or the lab's abnormal flag).
        abnormal += order.monitorCount;
      }
      if (order.labName && !labNamesSeen.has(order.labName)) {
        labNamesSeen.add(order.labName);
        if (!primaryLab) primaryLab = order.labName;
        else if (!secondaryLab) secondaryLab = order.labName;
      }
    }

    return {
      resultedOrders: resulted,
      upcomingOrders: upcoming,
      totalTests: total,
      latestVisit: resulted[0] ?? null,
      abnormalTotal: abnormal,
      trendsByCode: resulted[0]?.trends ?? {},
      primaryLabName: primaryLab,
      secondaryLabName: secondaryLab,
    };
  }, [labOrders]);

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        <h1 className={ui.pageTitle}>{t(appMode ? 'patient.labResults.titleApp' : 'patient.labResults.title')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.labResults.subtitleFallback')}</p>
        <Skeleton className="mt-4 h-28 w-full rounded-[20px]" />
        <Skeleton className="mt-3 h-12 w-full rounded-[14px]" />
        <Skeleton className="mt-3 h-80 w-full rounded-[20px]" />
      </div>
    );
  }

  const totalUpcomingTests = upcomingOrders.reduce(
    (sum, order) => sum + order.parentItems.length,
    0
  );
  const upcomingPrimary = upcomingOrders[0] ?? null;

  const toggleTest = (id: string) =>
    setExpandedTests((prev) =>
      prev.includes(id) ? prev.filter((test) => test !== id) : [...prev, id]
    );
  const toggleVisit = (id: string) =>
    setExpandedVisits((prev) =>
      prev.includes(id) ? prev.filter((visit) => visit !== id) : [...prev, id]
    );

  const getVisitSubtitle = () => {
    if (primaryLabName && secondaryLabName) {
      return t('patient.labResults.subtitle', {
        primaryLab: primaryLabName,
        partnerLab: secondaryLabName,
      });
    }
    if (primaryLabName) {
      return t('patient.labResults.subtitleOne', {
        primaryLab: primaryLabName,
      });
    }
    return t('patient.labResults.subtitleFallback');
  };

  const lang = i18n.language;
  const digits = (value: number) => formatLocaleDigits(value, lang);
  // Money: commas for thousands, Arabic numbers in Arabic; fils are kept when there are any.
  const amount = (value: number) =>
    Number.isInteger(value) ? formatLocaleGrouped(value, lang) : formatLocaleNumberText(String(value), lang);
  // English keeps the lab's own word; Arabic shows the translated word for the same status.
  const statusLabel = (item: LabOrderItem) => {
    const stored = item.status_label?.trim();
    if (stored && !lang.startsWith('ar')) return plain(stored);
    const fromStored = stored ? STATUS_LABEL_KEYS[stored.toLowerCase()] : undefined;
    return plain(t(`patient.labResults.${fromStored ?? statusBadgeKey(labItemDisplayStatus(item))}`));
  };
  const orderDate = (order: PatientLabOrderRecord) => formatDate(lang, order.results_released_at ?? order.ordered_at, true);
  const visitLine = (order: PatientLabOrderRecord) =>
    t('patientUi.labs.visitLine', {
      date: orderDate(order),
      tests: t('patient.labResults.shareTestCount', { count: order.parentItems.length }),
      doctor: order.doctorName ?? t('patient.labResults.orderedByFallback'),
    });

  const trendBadge = (direction: 'improving' | 'worsening' | 'stable' | null | undefined) =>
    direction === 'improving' ? (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#047857]">
        <TrendingDown className="h-3.5 w-3.5" />
        {plain(t('patient.labResults.trendImproving'))}
      </span>
    ) : direction === 'worsening' ? (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#B42318]">
        <TrendingUp className="h-3.5 w-3.5" />
        {plain(t('patient.labResults.trendWorsening'))}
      </span>
    ) : direction === 'stable' ? (
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-slate-500">
        <Minus className="h-3.5 w-3.5" />
        {plain(t('patient.labResults.trendStable'))}
      </span>
    ) : null;

  /** Coloured range bar under a result: reference zones when the lab sends them, else a plain normal band. */
  const renderZoneBar = (item: LabOrderItem) => {
    const color = getItemColor(item);
    const zones = item.reference_zones ?? null;
    const axisMax = zoneAxisMax(zones);
    const markerPercent = zoneMarkerPercent(item);
    if (zones && zones.length > 0 && axisMax) {
      return (
        /* In the Arabic layout the labels flipped, so "4–5.6 %" read as "% 5.6–4". */
        <div dir="ltr">
          <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-100">
            {zones.map((zone, zIdx) => {
              const zoneMin = zone.min ?? 0;
              const zoneMax = zone.max ?? axisMax;
              const left = Math.max(0, (zoneMin / axisMax) * 100);
              const widthPercent = Math.min(100 - left, Math.max(0, ((zoneMax - zoneMin) / axisMax) * 100));
              return (
                <div
                  key={`${item.id}-zone-${zIdx}`}
                  className="absolute h-full"
                  style={{ left: `${left}%`, width: `${widthPercent}%`, backgroundColor: withAlpha(zone.color, 0.28) }}
                />
              );
            })}
            {markerPercent != null ? (
              <div className="absolute top-0 h-full w-[3px] rounded-full" style={{ left: `${markerPercent}%`, backgroundColor: color }} />
            ) : null}
          </div>
          <div className="mt-1 flex justify-between gap-2">
            {zones.map((zone, zIdx) => (
              <span key={`${item.id}-zonelabel-${zIdx}`} className="text-[13px] font-semibold" style={{ color: zone.color }}>
                {zone.label}
              </span>
            ))}
          </div>
        </div>
      );
    }
    const position = getZonePosition(item);
    if (item.numeric_value != null && position != null) {
      return (
        <div dir="ltr">
          <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className="absolute h-full"
              style={{
                left: 0,
                width: `${item.reference_max && item.reference_max > 0 ? Math.min(100, (item.reference_max / Math.max(item.reference_max * 1.6, item.numeric_value ?? 0)) * 100) : 40}%`,
                backgroundColor: withAlpha('#059669', 0.3),
              }}
            />
            <div className="absolute top-0 h-full w-[3px] rounded-full" style={{ left: `${position}%`, backgroundColor: color }} />
          </div>
        </div>
      );
    }
    return null;
  };

  // ----- Recent Results ------------------------------------------------------
  const renderRecentTab = () => {
    if (!latestVisit) {
      return (
        <EmptyBox icon="list" tone="violet" title={t('patientUi.labs.empty.recent.title')} body={t('patientUi.labs.empty.recent.body')} />
      );
    }

    return (
      <div>
        <div className={`${BOX} mb-3 pb-2`}>
          <div className="flex flex-wrap items-start gap-3 p-4">
            <LineMark name="list" tone="violet" className="mt-[3px]" />
            <div className="min-w-[200px] flex-1">
              <h3 className="text-[17px] font-bold text-slate-900">
                {t('patientUi.labs.mostRecentOrder', { date: orderDate(latestVisit) })}
              </h3>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-500">
                <span>{latestVisit.labName ?? t('patient.labResults.orderedByFallback')}</span>
                {latestVisit.labCity ? <span>{latestVisit.labCity}</span> : null}
                {latestVisit.labDhaAccreditationCode ? (
                  <StatusPill tone="violet" dot={false}>
                    {plain(t('patient.labResults.dhaAccredited'))}
                  </StatusPill>
                ) : null}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[13px] text-slate-500">
                {latestVisit.sample_collection_at ? (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    {t('patient.labResults.sampleCollected', { time: formatTime(lang, latestVisit.sample_collection_at) })}
                  </span>
                ) : null}
                {latestVisit.results_released_at ? (
                  <span>{t('patient.labResults.resultsReleased', { time: formatTime(lang, latestVisit.results_released_at) })}</span>
                ) : null}
              </p>
            </div>
            <span className="flex flex-wrap gap-1.5">
              <StatusPill tone="green">{t('patient.labResults.normalCountBadge', { count: latestVisit.normalCount })}</StatusPill>
              {latestVisit.monitorCount > 0 ? (
                <StatusPill tone="amber">{t('patient.labResults.monitorCountBadge', { count: latestVisit.monitorCount })}</StatusPill>
              ) : null}
            </span>
          </div>

          {latestVisit.reviewStatus === 'reviewed' ? (
            <div className="mx-4 rounded-[14px] border border-[#E9E1FC] bg-[#F7F4FE] px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2.5">
                <Check className="h-[18px] w-[18px] shrink-0 text-[#6E3FD8]" aria-hidden="true" />
                <span className="min-w-[180px] flex-1 text-slate-700">
                  <b className="font-bold text-slate-900">{t('patientUi.labs.doctorReviewed')}</b>
                  {latestVisit.doctorName && latestVisit.reviewed_at
                    ? ` · ${t('patientUi.labs.reviewedBy', { name: latestVisit.doctorName, date: formatDate(lang, latestVisit.reviewed_at, true) })}`
                    : null}
                </span>
                {latestVisit.doctorName ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/patient/messages?doctor=${latestVisit.doctor_id}`)}
                    className={ui.btnSmallSecondary}
                  >
                    <MessageSquare className="h-4 w-4" />
                    {t('patient.labResults.doctorMessageCta', { name: latestVisit.doctorName })}
                  </button>
                ) : null}
              </div>
              {latestVisit.overall_comment ? (
                <p className="mt-1.5 text-sm text-[#4C2A9E]">"{latestVisit.overall_comment}"</p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-2 divide-y divide-slate-100">
            {latestVisit.parentItems.map((item) => {
              const isExpanded = expandedTests.includes(item.id);
              const subTests = latestVisit.subItemsByParent[item.id] ?? [];
              const trend = item.test_code ? latestVisit.trends[item.test_code.toUpperCase()] : null;
              const direction = trend && trend.points.length > 1 ? item.trend_direction ?? trend.direction : null;
              const status = labItemDisplayStatus(item);
              const reference = item.reference_text;
              return (
                <div key={item.id}>
                  <button
                    type="button"
                    onClick={() => toggleTest(item.id)}
                    aria-expanded={isExpanded}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 px-4 py-3 text-start transition hover:bg-[#FAFBFC] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7] md:grid-cols-[minmax(0,1fr)_150px_150px_112px_24px] md:gap-3"
                  >
                    <span className="min-w-0">
                      <b className="block text-base font-bold text-slate-900">{item.test_name}</b>
                      {/* QA-619 (Q9): the lab corrected this released result. */}
                      <CorrectedResultNote correctedAt={item.corrected_at} reason={item.correction_reason} />
                      {reference ? (
                        <span className="block text-[13px] text-slate-500">
                          {t('patientUi.labs.reference', { range: '' })}
                          <span dir="ltr">{reference}</span>
                        </span>
                      ) : null}
                    </span>
                    <span className="col-start-2 row-start-2 text-end md:col-start-auto md:row-start-auto md:text-start">
                      {item.numeric_value != null || (item.result_value ?? '').trim() !== '' ? (
                        <span className="whitespace-nowrap text-base font-bold text-slate-900" dir="ltr">
                          {item.numeric_value ?? item.result_value}
                          {item.result_unit ? <small className="ms-1 text-[13px] font-semibold text-slate-500">{item.result_unit}</small> : null}
                        </span>
                      ) : subTests.length === 0 ? (
                        <span className="text-sm text-slate-500">{t('patient.labResults.noResultYet')}</span>
                      ) : null}
                    </span>
                    <span className="hidden md:block">{trendBadge(direction)}</span>
                    <span className="col-start-2 row-start-1 md:col-start-auto md:row-start-auto">
                      <StatusPill tone={statusTone(status)}>{statusLabel(item)}</StatusPill>
                    </span>
                    <ChevronDown
                      className={`hidden h-[18px] w-[18px] text-slate-400 transition-transform md:block ${isExpanded ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  {isExpanded ? (
                    <div className="grid gap-2.5 px-4 pb-3.5">
                      {item.display_name_long ? <p className="text-[13px] text-slate-500">{item.display_name_long}</p> : null}
                      {subTests.length === 0 ? renderZoneBar(item) : (
                        <div className="divide-y divide-dashed divide-slate-200 rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] px-3">
                          {subTests.map((sub) => (
                            <div key={sub.id} className="flex items-center justify-between gap-2.5 py-2 text-sm">
                              <span className="min-w-0 text-slate-700">{sub.test_name}</span>
                              <span className="flex shrink-0 items-center gap-2">
                                <b className="font-bold text-slate-900" dir="ltr">
                                  {sub.numeric_value ?? sub.result_value ?? '—'} {sub.result_unit ?? ''}
                                </b>
                                <StatusPill tone={statusTone(labItemDisplayStatus(sub))} dot={false}>
                                  {statusLabel(sub)}
                                </StatusPill>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {direction ? <span className="md:hidden">{trendBadge(direction)}</span> : null}
                      {trend && trend.points.length > 1 ? (
                        <p className="text-[13px] text-slate-500" dir="auto">
                          {t('patient.labResults.trendLabel')}:{' '}
                          {trend.points
                            .map((point) => `${trendPointLabel(lang, point)} ${formatLocaleNumberText(String(point.value), lang)}`)
                            .join(lang.startsWith('ar') ? ' ← ' : ' → ')}
                        </p>
                      ) : null}
                      {item.patient_explanation ? <p className="text-sm text-slate-600">{item.patient_explanation}</p> : null}
                      {item.doctor_comment ? (
                        <div className="rounded-[14px] border border-[#EEF2F6] bg-[#FAF8FF] px-3 py-2.5 text-sm text-slate-700">
                          <small className="mb-0.5 block text-[13px] font-bold text-[#5B33B6]">
                            {t('patient.labResults.doctorNoteTitle')}
                          </small>
                          "{item.doctor_comment}"
                          {latestVisit.doctorName ? (
                            <span className="mt-1 block text-[13px] text-slate-500">
                              {latestVisit.doctorName}
                              {latestVisit.doctorSpecialty ? `, ${specialtyLabel(t, lang, latestVisit.doctorSpecialty)}` : ''}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-2.5">
                        {item.loinc_code ? (
                          <span className="text-[13px] text-slate-500">{t('patient.labResults.loincLabel', { code: item.loinc_code })}</span>
                        ) : null}
                        <span className="flex-1" />
                        <button type="button" onClick={() => navigate('/patient/ai-chat')} className={ui.btnSmallSecondary}>
                          <Sparkles className="h-4 w-4" />
                          {t('patient.labResults.explainWithAi')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <MedicalSources
            variant="patientPage"
            linkClassName="text-[#5B33B6]"
            className="mx-4 mt-1 border-t border-slate-100 pb-3 pt-3"
            citations={selectLabResultCitations(latestVisit.parentItems.map((item) => item.test_name))}
          />
        </div>
        <p className="mx-1 mb-3 text-[13px] text-slate-500">{t('patientUi.labs.tapHint')}</p>
      </div>
    );
  };

  // ----- Trends --------------------------------------------------------------
  const renderTrendsTab = () => {
    const hba1c = trendsByCode['HBA1C'];
    if (!hba1c || hba1c.points.length < 2) {
      return (
        <EmptyBox
          art="trend"
          icon="trend"
          tone="violet"
          title={t('patientUi.labs.empty.trends.title')}
          body={t('patientUi.labs.empty.trends.body')}
        />
      );
    }
    const first = hba1c.points[0];
    const last = hba1c.points[hba1c.points.length - 1];
    const HBA1C_TARGET = 6.5;
    const formatValue = (value: number) => formatLocaleDecimal(value, lang, 1);
    const targetLabel = t('patientUi.labs.targetLine', { value: formatValue(HBA1C_TARGET) });
    const ariaLabel = t('patientUi.labs.chartLabel', { first: formatValue(first.value), last: formatValue(last.value) });
    const deltaKey =
      hba1c.direction === 'improving'
        ? 'patientUi.labs.deltaImproving'
        : hba1c.direction === 'worsening'
          ? 'patientUi.labs.deltaWorsening'
          : 'patientUi.labs.deltaStable';
    const deltaTone: StatusTone = hba1c.direction === 'improving' ? 'green' : hba1c.direction === 'worsening' ? 'red' : 'grey';
    const insights: Array<{ dot: string; title: string; body: string }> = [
      { dot: '#059669', title: t('patient.labResults.trendsInsightDiabetesTitle'), body: t('patient.labResults.trendsInsightDiabetesBody') },
      { dot: '#D97706', title: t('patient.labResults.trendsInsightVitDTitle'), body: t('patient.labResults.trendsInsightVitDBody') },
      { dot: '#059669', title: t('patient.labResults.trendsInsightCholTitle'), body: t('patient.labResults.trendsInsightCholBody') },
    ];

    return (
      <div>
        <p className="mx-0.5 mb-2.5 text-sm text-slate-500">{t('patientUi.labs.trendsSubtitle')}</p>
        <div className={`${BOX} mb-3`}>
          <div className="grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 pt-4 md:flex">
            <LineMark name="trend" tone="violet" />
            <div className="min-w-0 md:flex-1">
              <h2 className={`${ui.sectionTitle}`}>{t('patientUi.labs.hba1cTitle')}</h2>
              <p className="mt-0.5 text-sm text-slate-500">{t('patientUi.labs.hba1cSubtitle')}</p>
            </div>
            <span className="col-span-2 flex flex-wrap gap-1.5">
              <StatusPill tone={statusTone(last.status)}>
                {formatValue(last.value)}{localePercentSign(lang)} · {plain(t(`patient.labResults.${statusBadgeKey(last.status)}`))}
              </StatusPill>
              {hba1c.delta != null ? (
                <StatusPill tone={deltaTone}>{t(deltaKey, { delta: formatValue(Math.abs(hba1c.delta)) })}</StatusPill>
              ) : null}
            </span>
          </div>
          <div className="px-4 pb-4 pt-3">
            <div className="md:hidden">
              <TrendChart series={hba1c} target={HBA1C_TARGET} targetLabel={targetLabel} ariaLabel={ariaLabel} width={330} height={190} pad={44} formatValue={formatValue} language={lang} />
            </div>
            <div className="hidden md:block">
              <TrendChart series={hba1c} target={HBA1C_TARGET} targetLabel={targetLabel} ariaLabel={ariaLabel} width={900} height={230} pad={90} formatValue={formatValue} language={lang} />
            </div>
            <p className="mt-1 text-[13px] text-slate-500">
              {t('patientUi.labs.trendsSummary', {
                first: trendPointLabel(lang, first),
                firstValue: formatValue(first.value),
                last: trendPointLabel(lang, last),
                lastValue: formatValue(last.value),
                delta: formatValue(Math.abs(hba1c.delta ?? 0)),
              })}
            </p>
          </div>
        </div>

        <div className={`${BOX} mb-3`}>
          <div className="flex items-center gap-3 px-4 pt-4">
            <LineMark name="list" tone="violet" />
            <h2 className={`${ui.sectionTitle}`}>{plain(t('patient.labResults.trendsKeyInsightsTitle'))}</h2>
          </div>
          <div className="grid gap-3 p-4 md:grid-cols-3">
            {insights.map((insight) => (
              <div
                key={insight.title}
                className="rounded-[14px] border border-[#EEF2F6] bg-white p-3.5"
              >
                <b className="mb-1 flex items-start gap-2 text-base font-bold text-slate-900">
                  <i className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: insight.dot }} />
                  {plain(insight.title)}
                </b>
                <p className="text-sm text-slate-600">{plain(insight.body)}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // ----- History -------------------------------------------------------------
  const renderHistoryTab = () => {
    if (resultedOrders.length === 0) {
      return (
        <EmptyBox icon="history" tone="violet" title={t('patientUi.labs.empty.history.title')} body={t('patientUi.labs.empty.history.body')} />
      );
    }

    const filteredOrders = resultedOrders.filter((order) => {
      // QA-551: the filters follow the result badges, so a "High" result never shows under "Normal only".
      if (historyFilter === 'abnormal') {
        return order.monitorCount > 0;
      }
      if (historyFilter === 'normal') {
        return order.monitorCount === 0 && order.normalCount > 0;
      }
      return true;
    });

    const sortedFilteredOrders = [...filteredOrders].sort((a, b) => {
      const dateA = new Date(a.results_released_at ?? a.ordered_at).getTime();
      const dateB = new Date(b.results_released_at ?? b.ordered_at).getTime();
      return historySort === 'oldest' ? dateA - dateB : dateB - dateA;
    });

    return (
      <div>
        <h3 className="sr-only">{plain(t('patient.labResults.historyHeading'))}</h3>
        <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
          <div className="min-w-[260px] flex-1">
            <GreyFilter
              options={[
                { value: 'all', label: t('patient.labResults.historyFilterAll') },
                { value: 'abnormal', label: t('patient.labResults.historyFilterAbnormal') },
                { value: 'normal', label: t('patient.labResults.historyFilterNormal') },
              ]}
              value={historyFilter}
              onChange={setHistoryFilter}
              label={t('patientUi.labs.filterLabel')}
            />
          </div>
          <select
            value={historySort}
            onChange={(e) => setHistorySort(e.target.value as 'newest' | 'oldest')}
            aria-label={t('patientUi.labs.sortLabel')}
            className={`${ui.select} !w-auto max-sm:!w-full`}
          >
            <option value="newest">{t('patient.labResults.historyFilterNewest')}</option>
            <option value="oldest">{t('patient.labResults.historyFilterOldest')}</option>
          </select>
        </div>

        {sortedFilteredOrders.length === 0 ? (
          <EmptyBox icon="history" tone="violet" title={t('patient.labResults.emptyTitle')} body={t('patient.labResults.emptyBody')} />
        ) : (
          <div className={`${BOX} mb-3 divide-y divide-slate-100`}>
            {sortedFilteredOrders.map((order) => {
              const isExpanded = expandedVisits.includes(order.id);
              return (
                <div key={order.id}>
                  <button
                    type="button"
                    onClick={() => toggleVisit(order.id)}
                    aria-expanded={isExpanded}
                    className="grid w-full grid-cols-[minmax(0,1fr)_20px] items-center gap-3 px-4 py-3.5 text-start transition hover:bg-[#FAFBFC] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7]"
                  >
                    <span className="min-w-0">
                      <b className="block text-base font-bold text-slate-900">
                        {order.labName ?? t('patient.labResults.orderedByFallback')}
                      </b>
                      <span className="block text-[13px] text-slate-500">{visitLine(order)}</span>
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        {order.reviewStatus === 'reviewed' ? (
                          <StatusPill tone="green" dot={false}>{t('patientUi.labs.reviewed')}</StatusPill>
                        ) : null}
                        {order.normalCount > 0 ? (
                          <StatusPill tone="green" dot={false}>{t('patient.labResults.normalCountBadge', { count: order.normalCount })}</StatusPill>
                        ) : null}
                        {order.monitorCount > 0 ? (
                          <StatusPill tone="amber" dot={false}>{t('patient.labResults.monitorCountBadge', { count: order.monitorCount })}</StatusPill>
                        ) : null}
                      </span>
                    </span>
                    <ChevronDown
                      className={`h-[18px] w-[18px] text-slate-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isExpanded ? (
                    <div className="grid gap-0 px-4 pb-3 md:ps-[72px]">
                      {order.parentItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 border-b border-dashed border-slate-200 py-2 text-sm last:border-0"
                        >
                          <span className="min-w-0">
                            <span className="block text-slate-800">{item.test_name}</span>
                            {item.display_name_long ? (
                              <span className="block text-[13px] text-slate-500">{item.display_name_long}</span>
                            ) : null}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="text-end">
                              <b className="block whitespace-nowrap font-bold text-slate-900" dir="ltr">
                                {renderValue(item) || '—'}
                              </b>
                              {item.reference_text ? (
                                <span className="block whitespace-nowrap text-[13px] text-slate-500" dir="ltr">
                                  {item.reference_text}
                                </span>
                              ) : null}
                            </span>
                            <StatusPill tone={statusTone(labItemDisplayStatus(item))} dot={false}>
                              {plain(t(`patient.labResults.${statusBadgeKey(labItemDisplayStatus(item))}`))}
                            </StatusPill>
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  // ----- Upcoming ------------------------------------------------------------
  const renderUpcomingTab = () => {
    if (upcomingOrders.length === 0) {
      return (
        <EmptyBox
          icon="hourglass"
          tone="violet"
          title={t('patientUi.labs.empty.upcoming.title')}
          body={t('patientUi.labs.empty.upcoming.body')}
        />
      );
    }

    if (bookingConfirmed && upcomingPrimary) {
      const rows: Array<[string, React.ReactNode]> = [
        [t('patient.labResults.upcomingConfirmedLab'), upcomingPrimary.labName ?? t('patient.labResults.labNotAssigned')],
        [t('patient.labResults.upcomingConfirmedDate'), bookingDate || '—'],
        [t('patient.labResults.upcomingConfirmedTime'), bookingTime],
      ];
      if (upcomingPrimary.labAddress) rows.push([t('patient.labResults.upcomingConfirmedAddress'), upcomingPrimary.labAddress]);
      if (upcomingPrimary.lab_order_code) rows.push([t('patient.labResults.upcomingConfirmedRef'), upcomingPrimary.lab_order_code]);
      return (
        <div className={`${BOX} mx-auto mb-3 max-w-xl p-5 text-center`}>
          <div className="grid justify-items-center gap-1.5">
            <ToneIcon name="check" hue="green" size={56} />
            <b className="mt-1.5 text-[17px] font-bold text-slate-900">{plain(t('patient.labResults.upcomingConfirmedTitle'))}</b>
          </div>
          <div className="mt-4 text-start">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-2.5 border-t border-slate-100 py-2 text-sm">
                <span className="text-slate-500">{label}</span>
                <b className="font-bold text-slate-900">{value}</b>
              </div>
            ))}
          </div>
          {upcomingPrimary.fasting_required ? (
            <Note tone="violet" className="mt-3 text-start" icon={<Clock className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
              {plain(t('patient.labResults.upcomingFastingReminder'))}
            </Note>
          ) : null}
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                if (!upcomingPrimary) return;
                const start = upcomingPrimary.due_by ? new Date(upcomingPrimary.due_by) : new Date();
                const end = new Date(start.getTime() + 60 * 60 * 1000);
                const toIcs = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
                const icsContent = [
                  'BEGIN:VCALENDAR',
                  'VERSION:2.0',
                  'PRODID:-//CeenAiX//LabResults//EN',
                  'BEGIN:VEVENT',
                  `UID:lab-${upcomingPrimary.id}@ceenaix`,
                  `DTSTAMP:${toIcs(new Date())}`,
                  `DTSTART:${toIcs(start)}`,
                  `DTEND:${toIcs(end)}`,
                  `SUMMARY:Lab Tests at ${upcomingPrimary.labName ?? 'Lab'}`,
                  `DESCRIPTION:${upcomingPrimary.parentItems.map((i) => i.test_name).join(', ')}`,
                  `LOCATION:${upcomingPrimary.labAddress ?? upcomingPrimary.labCity ?? ''}`,
                  'END:VEVENT',
                  'END:VCALENDAR',
                ].join('\r\n');
                void saveTextFile(icsContent, `lab-booking-${upcomingPrimary.id}.ics`, 'text/calendar').catch(() => undefined);
              }}
              className={lui.btnPrimary}
            >
              <CalendarPlus className="h-4 w-4" />
              {t('patient.labResults.upcomingAddToCalendar')}
            </button>
            <button
              type="button"
              onClick={() => {
                setBookingConfirmed(false);
                setActiveTab('recent');
              }}
              className={ui.btnSecondary}
            >
              {t('patient.labResults.upcomingBackToResults')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div>
        {upcomingOrders.map((order) => {
          const daysRemaining = order.daysUntilDue ?? 0;
          // QA-552: a price the lab has not set yet is "not set", never AED 0.
          const money = (value: number | null | undefined) =>
            value == null ? t('patientUi.labs.priceNotSet') : t('patientUi.labs.aedAmount', { amount: amount(value) });
          const fastingTests = order.parentItems.filter((item) => item.fasting_required);
          const daysText =
            daysRemaining > 0
              ? plain(t('patient.labResults.upcomingHeadingDaysLine', { count: daysRemaining }))
              : daysRemaining === 0
                ? plain(t('patient.labResults.alertDueToday'))
                : plain(t('patient.labResults.upcomingHeadingOverdueLine', { count: Math.abs(daysRemaining) }));
          return (
            <div key={order.id} className="mb-3">
              <div className={`${BOX} mb-3`}>
                <div className="flex flex-wrap items-start gap-3 p-4">
                  <LineMark name="clipboard" tone="violet" className="mt-[3px]" />
                  <div className="min-w-[200px] flex-1">
                    <h3 className="text-[17px] font-bold text-slate-900">
                      {t('patientUi.labs.upcomingTitle', {
                        date: order.due_by ? formatDateOnly(lang, order.due_by, true) : '—',
                      })}
                    </h3>
                    {order.doctorName ? (
                      <p className="mt-0.5 text-[13px] text-slate-500">
                        {t('patientUi.labs.orderedByLine', {
                          name: order.doctorName,
                          specialty: order.doctorSpecialty
                            ? specialtyLabel(t, lang, order.doctorSpecialty)
                            : t('patient.labResults.orderedByFallback'),
                        })}
                      </p>
                    ) : null}
                    <p className="text-[13px] text-slate-500">
                      {t('patientUi.labs.orderedDueLine', {
                        orderDate: formatDate(lang, order.ordered_at, true),
                        dueDate: order.due_by ? formatDateOnly(lang, order.due_by, true) : '—',
                      })}
                    </p>
                  </div>
                  <StatusPill tone={daysRemaining < 0 ? 'red' : 'violet'}>{daysText}</StatusPill>
                </div>

                <p className={`${MINI_LABEL} mx-4 mb-1`}>{plain(t('patient.labResults.upcomingOrderedTests'))}</p>
                <div className="divide-y divide-slate-100">
                  {order.parentItems.map((item) => (
                    <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3">
                      <span className="min-w-0">
                        <b className="block text-base font-bold text-slate-900">{item.test_name}</b>
                        {item.description ? <span className="block text-[13px] text-slate-500">{item.description}</span> : null}
                        <span className="block text-[13px] text-slate-500">
                          {[
                            item.loinc_code ? t('patient.labResults.loincLabel', { code: item.loinc_code }) : null,
                            item.unit_cost_aed == null
                              ? t('patientUi.labs.priceNotSet')
                              : item.insurance_coverage_aed == null
                                ? t('patientUi.labs.testCostOnly', { cost: amount(item.unit_cost_aed) })
                                : t('patientUi.labs.testCostLine', {
                                    cost: amount(item.unit_cost_aed),
                                    insurance: amount(item.insurance_coverage_aed),
                                  }),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {item.fasting_required ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#F3EEFE] px-2 py-0.5 text-[13px] font-bold text-[#5B33B6]">
                            <Clock className="h-3 w-3" />
                            {t('patientUi.labs.fastingRequired')}
                          </span>
                        ) : null}
                      </span>
                      <span className="text-end text-sm font-bold text-slate-900">
                        {item.patient_cost_aed == null
                          ? t('patientUi.labs.priceNotSet')
                          : t('patient.labResults.upcomingPerTestPays', { amount: amount(item.patient_cost_aed) })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                <div className={BOX}>
                  <div className="flex items-center gap-3 px-4 pt-4">
                    <LineMark name="wallet" tone="navy" />
                    <h2 className={`${ui.sectionTitle}`}>{t('patientUi.labs.costSummary')}</h2>
                  </div>
                  <div className="px-4 pb-4 pt-3 text-sm">
                    <div className="flex justify-between gap-2.5 py-2">
                      <span className="text-slate-500">{t('patientUi.labs.selfPay')}</span>
                      <b className="font-bold text-slate-900">{money(order.total_cost_aed)}</b>
                    </div>
                    <div className="flex justify-between gap-2.5 border-t border-slate-100 py-2">
                      <span className="text-slate-500">{t('patientUi.labs.insuranceCovers')}</span>
                      <b className="font-bold text-slate-900">{money(order.insurance_coverage_aed)}</b>
                    </div>
                    <div className="flex items-center justify-between gap-2.5 border-t border-slate-100 py-2">
                      <b className="font-bold text-slate-900">{t('patientUi.labs.yourCost')}</b>
                      <b className="text-lg font-bold text-[#0A6A96]">{money(order.patient_cost_aed)}</b>
                    </div>
                    <p className="mt-1 text-[13px] text-slate-500">{plain(t('patient.labResults.upcomingSummaryBillNote'))}</p>
                  </div>
                </div>

                {fastingTests.length > 0 ? (
                  <div className={BOX}>
                    <div className="flex items-center gap-3 px-4 pt-4">
                      <LineMark name="clock" tone="violet" />
                      <h2 className={`${ui.sectionTitle}`}>{plain(t('patient.labResults.upcomingFastingTitle'))}</h2>
                    </div>
                    <div className="px-4 pb-4 pt-3">
                      <p className="text-sm text-slate-600">
                        {plain(t('patient.labResults.upcomingFastingBody', { count: fastingTests.length }))}
                      </p>
                      <ul className="mt-2.5 grid gap-2">
                        {[
                          'upcomingFastingStopEating',
                          'upcomingFastingDrink',
                          'upcomingFastingArrive',
                          'upcomingFastingBring',
                        ].map((key) => (
                          <li key={key} className="flex items-center gap-2.5 text-sm text-slate-700">
                            <i className="h-[18px] w-[18px] shrink-0 rounded-[5px] border-[1.5px] border-slate-300 bg-white" aria-hidden="true" />
                            {plain(t(`patient.labResults.${key}`))}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>

              {showBookingForm ? (
                <div className={`${BOX} mt-3`}>
                  <div className="px-4 pt-4">
                    <h2 className={`${ui.sectionTitle}`}>{t('patient.labResults.upcomingBookingFormTitle')}</h2>
                  </div>
                  <div className="grid gap-3 px-4 pb-4 pt-3">
                    <label className="grid gap-1.5">
                      <span className="text-sm font-semibold text-slate-700">{t('patient.labResults.upcomingPreferredDate')}</span>
                      <input
                        type="date"
                        value={bookingDate}
                        onChange={(event) => setBookingDate(event.target.value)}
                        className={ui.input}
                      />
                    </label>
                    <label className="grid gap-1.5">
                      <span className="text-sm font-semibold text-slate-700">{t('patient.labResults.upcomingPreferredTime')}</span>
                      <select value={bookingTime} onChange={(event) => setBookingTime(event.target.value)} className={ui.select}>
                        {Array.from({ length: 28 }).map((_, i) => {
                          const totalMinutes = 7 * 60 + i * 30;
                          const hours = Math.floor(totalMinutes / 60);
                          const minutes = totalMinutes % 60;
                          const value = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
                          return (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    <Note tone="violet" icon={<Info className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
                      {t('patient.labResults.bookingComingSoonNote')}
                    </Note>
                    <div className="flex justify-end">
                      <button type="button" onClick={() => navigate('/patient/messages')} className={`${lui.btnPrimary} max-sm:w-full`}>
                        {t('patient.labResults.upcomingConfirmBtn')}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex justify-end">
                  <button type="button" onClick={() => setShowBookingForm(true)} className={`${lui.btnPrimary} max-sm:w-full`}>
                    {order.labName
                      ? plain(t('patient.labResults.upcomingBookCta', { labName: order.labName }))
                      : plain(t('patient.labResults.upcomingBookCtaNoLab'))}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // ----- Report actions -------------------------------------------------------
  const handleDownload = async (order: PatientLabOrderRecord) => {
    // The PDF follows the app language, with Arabic laid out right to left (QA-069).
    const lang = i18n.language;
    const pdfKey = (name: string, options?: Record<string, unknown>) => t(`patient.labResults.pdf.${name}`, options);
    const dateStr = formatDate(lang, order.results_released_at ?? order.ordered_at, true);
    const report = await createPdfReport(lang);
    const { doc, pageWidth, margin } = report;

    drawPdfHeader(report, t('shared.pdf.brand'), pdfKey('title'));

    let y = 26;
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(16);
    report.setWeight('bold');
    report.text(report.fitLine(order.labName ?? pdfKey('titleFallback'), pageWidth - margin * 2), margin, y);
    y += 7;

    doc.setFontSize(9);
    report.setWeight('normal');
    doc.setTextColor(100, 116, 139);
    report.labelValue(pdfKey('date'), dateStr, margin, y);
    if (order.doctorName) {
      report.labelValue(pdfKey('doctor'), report.fitLine(order.doctorName, 50), margin + 66, y);
    }
    if (order.lab_order_code) {
      report.labelValue(pdfKey('order'), order.lab_order_code, margin + 128, y);
    }
    y += 5;

    doc.setDrawColor(226, 232, 240);
    report.line(margin, y, pageWidth - margin);
    y += 8;

    doc.setFontSize(11);
    report.setWeight('bold');
    doc.setTextColor(15, 23, 42);
    report.text(pdfKey('testResults'), margin, y);
    y += 7;

    for (const item of order.parentItems) {
      if (y > 270) {
        doc.addPage();
        y = 20;
      }

      const summary = summarizeLabItemForReport(item, t, lang);
      const background = summary.tone === 'abnormal' ? [255, 247, 237] : summary.tone === 'normal' ? [248, 250, 252] : [241, 245, 249];
      const bar = summary.tone === 'abnormal' ? [245, 158, 11] : summary.tone === 'normal' ? [5, 150, 105] : [148, 163, 184];
      const statusColor = summary.tone === 'abnormal' ? [180, 83, 9] : summary.tone === 'normal' ? [5, 150, 105] : [100, 116, 139];

      // The row is taller when it has a reference range, so the range sits inside the shaded box.
      const rowHeight = item.reference_text ? 17 : 12;
      doc.setFillColor(background[0], background[1], background[2]);
      report.roundedRect(margin, y - 4, pageWidth - margin * 2, rowHeight, 2);
      doc.setFillColor(bar[0], bar[1], bar[2]);
      report.rect(margin, y - 4, 3, rowHeight);

      doc.setFontSize(9);
      report.setWeight('bold');
      doc.setTextColor(15, 23, 42);
      report.text(report.fitLine(item.test_name, pageWidth - margin * 2 - 76), margin + 6, y + 2);

      report.setWeight('normal');
      doc.setTextColor(71, 85, 105);
      if (summary.value) report.text(report.fitLine(summary.value, 36), pageWidth - margin - 64, y + 2);

      if (summary.status) {
        doc.setTextColor(statusColor[0], statusColor[1], statusColor[2]);
        report.setWeight('bold');
        report.text(lang.toLowerCase().startsWith('ar') ? summary.status : summary.status.toUpperCase(), pageWidth - margin - 6, y + 2, { align: 'right' });
      }

      if (item.reference_text) {
        y += 7;
        report.setWeight('normal');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        report.labelValue(pdfKey('reference'), item.reference_text, margin + 6, y + 2);
        y += 12;
      } else {
        y += 14;
      }
    }

    if (order.overall_comment) {
      if (y > 250) {
        doc.addPage();
        y = 20;
      }
      y += 4;
      doc.setDrawColor(226, 232, 240);
      report.line(margin, y, pageWidth - margin);
      y += 8;
      doc.setFontSize(10);
      report.setWeight('bold');
      doc.setTextColor(15, 23, 42);
      report.text(pdfKey('doctorComment'), margin, y);
      y += 6;
      doc.setFontSize(9);
      report.setWeight('normal');
      doc.setTextColor(71, 85, 105);
      const commentLines = report.splitLines(order.overall_comment, pageWidth - margin * 2);
      report.text(commentLines, margin, y);
      y += commentLines.length * 5 + 4;
      if (order.doctorName) {
        doc.setTextColor(100, 116, 139);
        report.text(`— ${order.doctorName}`, margin, y);
      }
    }

    drawPdfFooters(report, t('shared.pdf.footerNote'), (page, total) =>
      t('shared.pdf.pageOf', { page: formatLocaleDigits(page, lang), total: formatLocaleDigits(total, lang) })
    );

    // savePdf also works inside the phone app, where jsPDF's own save does nothing on iOS (QA-096).
    await savePdf(doc, `lab-report-${order.lab_order_code ?? order.id}.pdf`);
  };

  const closeShareModal = () => {
    setShareOrder(null);
    setShareSuccess(false);
    setShareMethod('link');
    setShareError(null);
  };

  const handleShareAction = async () => {
    setShareError(null);
    if (!shareOrder) return;
    const dateStr = formatDate(i18n.language, shareOrder.results_released_at ?? shareOrder.ordered_at, true);
    const text = buildReportText(shareOrder, dateStr, t, i18n.language);

    if (shareMethod === 'link') {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        setShareError(t('patient.labResults.shareCopyFailed'));
        return;
      }
    } else if (shareMethod === 'email') {
      // QA-554: the subject follows the page language, like the report text.
      window.open(`mailto:?subject=${encodeURIComponent(t('patient.labResults.pdf.title'))}&body=${encodeURIComponent(text)}`);
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`);
    }

    setShareSuccess(true);
  };


  // ----- Reports -------------------------------------------------------------
  const renderReportsTab = () => {
    if (resultedOrders.length === 0) {
      return (
        <EmptyBox
          icon="file"
          tone="violet"
          title={t('patientUi.labs.empty.reports.title')}
          body={t('patientUi.labs.empty.reports.body')}
        />
      );
    }
    return (
      <div>
        <h3 className="sr-only">{plain(t('patient.labResults.reportsHeading'))}</h3>
        <p className="mx-0.5 mb-2.5 text-sm text-slate-500">{t('patient.labResults.reportsSubtitle')}</p>
        <div className={`${BOX} mb-3 divide-y divide-slate-100`}>
          {resultedOrders.map((order) => (
            <div
              key={order.id}
              className="grid grid-cols-1 items-center gap-3 px-4 py-3.5 lg:grid-cols-[minmax(0,1fr)_auto]"
            >
              <span className="min-w-0">
                <b className="block text-base font-bold text-slate-900">
                  {t('patientUi.labs.reportRowTitle', {
                    labName: order.labName ?? t('patient.labResults.orderedByFallback'),
                  })}
                </b>
                <span className="block text-[13px] text-slate-500">{visitLine(order)}</span>
                <span className="block text-[13px] text-slate-500">
                  {order.nabidh_reference
                    ? t('patientUi.labs.reportFormatRef', { ref: order.nabidh_reference })
                    : t('patient.labResults.reportsRowFormat')}
                </span>
              </span>
              {/* On a phone the buttons sit under the report: Preview and Share side by side, Download full width. */}
              <span className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1.3fr] lg:flex">
                <button type="button" onClick={() => setPreviewOrder(order)} className={ui.btnSmallSecondary}>
                  <Eye className="h-4 w-4" />
                  {t('patient.labResults.reportsPreviewBtn')}
                </button>
                <button type="button" onClick={() => setShareOrder(order)} className={ui.btnSmallSecondary}>
                  <Share2 className="h-4 w-4" />
                  {t('patient.labResults.reportsShareBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload(order).catch(() => undefined)}
                  className={`${lui.btnSmallPrimary} max-sm:col-span-2`}
                >
                  <Download className="h-4 w-4" />
                  {t('patient.labResults.reportsDownloadBtn')}
                </button>
              </span>
            </div>
          ))}
        </div>
        <Note className="mb-3" icon={<AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
          {plain(t('patient.labResults.reportsWarning'))}
        </Note>
      </div>
    );
  };

  // --- Page shell -----------------------------------------------------------

  const tabs = [
    { id: 'recent' as const, label: t('patientUi.labs.boxes.recent') },
    { id: 'trends' as const, label: t('patientUi.labs.boxes.trends') },
    { id: 'history' as const, label: t('patientUi.labs.boxes.history') },
    { id: 'upcoming' as const, label: t('patientUi.labs.boxes.upcoming'), count: upcomingOrders.length || null },
    { id: 'reports' as const, label: t('patientUi.labs.boxes.reports') },
  ];

  // Trends box: the newest HbA1c value and how it moved, the same series the Trends tab draws.
  const hba1cSeries = trendsByCode['HBA1C'];
  const hba1cBox: { value: number; sub: string; tone: StatSubTone } | null =
    hba1cSeries && hba1cSeries.points.length >= 2
      ? {
          value: hba1cSeries.points[hba1cSeries.points.length - 1].value,
          sub: t('patientUi.labs.boxes.trendsSub', {
            change: t(
              hba1cSeries.direction === 'improving'
                ? 'patientUi.labs.deltaImproving'
                : hba1cSeries.direction === 'worsening'
                  ? 'patientUi.labs.deltaWorsening'
                  : 'patientUi.labs.deltaStable',
              { delta: formatLocaleDecimal(Math.abs(hba1cSeries.delta ?? 0), lang, 1) },
            ),
          }),
          tone: hba1cSeries.direction === 'improving' ? 'green' : hba1cSeries.direction === 'worsening' ? 'amber' : 'muted',
        }
      : null;

  const upcomingAlertDue = upcomingPrimary?.due_by ? formatDateOnly(lang, upcomingPrimary.due_by, true) : null;
  const upcomingDaysText =
    upcomingPrimary?.daysUntilDue != null
      ? upcomingPrimary.daysUntilDue > 0
        ? plain(t('patient.labResults.alertDueBeforeDays', { count: upcomingPrimary.daysUntilDue }))
        : upcomingPrimary.daysUntilDue === 0
          ? plain(t('patient.labResults.alertDueToday'))
          : plain(t('patient.labResults.alertOverdueDays', { count: Math.abs(upcomingPrimary.daysUntilDue) }))
      : null;
  const latestReviewed = latestVisit?.reviewStatus === 'reviewed';

  return (
    <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
      {error ? (
        <div className="mb-4 rounded-[14px] border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <p>{t('patient.labResults.loadError')}</p>
          <button type="button" onClick={() => void refetch()} className="mt-2 font-semibold text-red-800 underline">
            {t('shared.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      ) : null}

      <div className={ui.pageHeaderGap}>
        <h1 className={ui.pageTitle}>{t(appMode ? 'patient.labResults.titleApp' : 'patient.labResults.title')}</h1>
        <p className={ui.pageSubtitle}>{getVisitSubtitle()}</p>
      </div>

      {upcomingOrders.length > 0 && upcomingPrimary ? (
        <div className="mb-3 flex flex-wrap items-center gap-3.5 rounded-[20px] border border-[#E4DBFB] bg-[linear-gradient(135deg,#F7F4FE,#fff_70%)] px-4 py-3.5 shadow-[0_6px_16px_-10px_rgba(110,63,216,0.3)] md:mb-4">
          <ToneIcon name="clock" hue="violet" size={44} />
          <div className="min-w-[200px] flex-1">
            <b className="block text-base font-bold text-slate-900">
              {upcomingAlertDue
                ? t('patientUi.labs.alertTitle', { date: upcomingAlertDue })
                : plain(t('patient.labResults.statOrderedPending'))}
            </b>
            <span className="text-[13px] text-[#5B33B6]">
              {[
                plain(
                  t('patient.labResults.alertDueBeforeTests', {
                    count: totalUpcomingTests,
                    doctor: upcomingPrimary.doctorName ?? t('patient.labResults.orderedByFallback'),
                  }),
                ),
                upcomingDaysText,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <button type="button" onClick={() => setActiveTab('upcoming')} className={`${lui.btnPrimary} max-md:w-full`}>
            {plain(t('patient.labResults.alertDueBeforeCta'))}
            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
          </button>
        </div>
      ) : null}

      {/* One box per tab, same names and order as the tab bar (rezhina 2026-12-04, review 1A). */}
      <StatStrip tone="violet">
        <StatCell
          icon="check"
          tone="violet"
          value={digits(latestVisit?.parentItems.length ?? 0)}
          empty={(latestVisit?.parentItems.length ?? 0) === 0}
          label={t('patientUi.labs.boxes.recent')}
          sub={
            latestVisit
              ? latestReviewed && latestVisit.doctorName
                ? t('patient.labResults.statLatestReviewedBy', { name: latestVisit.doctorName })
                : orderDate(latestVisit)
              : t('patient.labResults.statLastVisitNever')
          }
          subTone={latestReviewed ? 'green' : 'muted'}
          onClick={() => setActiveTab('recent')}
        />
        <StatCell
          icon="trend"
          tone="violet"
          value={hba1cBox ? `${formatLocaleDecimal(hba1cBox.value, lang, 1)}${localePercentSign(lang)}` : '—'}
          empty={!hba1cBox}
          label={t('patientUi.labs.boxes.trends')}
          sub={hba1cBox ? hba1cBox.sub : t('patientUi.labs.boxes.trendsNone')}
          subTone={hba1cBox ? hba1cBox.tone : 'muted'}
          onClick={() => setActiveTab('trends')}
        />
        <StatCell
          icon="checks"
          tone="violet"
          value={digits(totalTests)}
          empty={totalTests === 0}
          label={t('patientUi.labs.boxes.history')}
          sub={
            abnormalTotal > 0
              ? `${t('patient.labResults.statAcrossVisits', { count: resultedOrders.length })} · ${t('patientUi.labs.boxes.toMonitor', { count: abnormalTotal })}`
              : t('patient.labResults.statAcrossVisits', { count: resultedOrders.length })
          }
          subTone={abnormalTotal > 0 ? 'amber' : 'muted'}
          onClick={() => {
            setActiveTab('history');
            setHistoryFilter('all');
          }}
        />
        <StatCell
          icon="clipboard"
          tone="violet"
          value={digits(totalUpcomingTests)}
          empty={totalUpcomingTests === 0}
          label={t('patientUi.labs.boxes.upcoming')}
          sub={
            upcomingAlertDue
              ? plain(t('patient.labResults.statOrderedDueByShort', { date: upcomingAlertDue }))
              : t('patient.labResults.statOrderedPending')
          }
          subTone={upcomingAlertDue ? 'amber' : 'muted'}
          onClick={() => setActiveTab('upcoming')}
        />
        <StatCell
          icon="file"
          tone="violet"
          value={digits(resultedOrders.length)}
          empty={resultedOrders.length === 0}
          label={t('patientUi.labs.boxes.reports')}
          sub={
            latestVisit
              ? t('patientUi.labs.boxes.reportsLastVisit', {
                  when: [
                    latestVisit.daysSinceOrdered != null
                      ? t('patient.labResults.statLastVisitDaysAgo', { count: latestVisit.daysSinceOrdered })
                      : formatDate(lang, latestVisit.results_released_at ?? latestVisit.ordered_at),
                    latestVisit.labName,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })
              : t('patient.labResults.statLastVisitNever')
          }
          onClick={() => setActiveTab('reports')}
        />
      </StatStrip>

      <SectionTabs
        tabs={tabs}
        active={activeTab}
        onChange={(id) => {
          // Opening All History from the tab row shows every visit; only "To Monitor" opens it filtered.
          if (id === 'history' && activeTab !== 'history') setHistoryFilter('all');
          setActiveTab(id);
        }}
        label={t('patientUi.labs.tabsLabel')}
        formatCount={digits}
        moreLabel={t('patientUi.sections.moreTabs')}
        earlierLabel={t('patientUi.sections.earlierTabs')}
      />

      {/* No forced height: a short tab ends the page right after it (review 2A); a box tap still scrolls as far as it can. */}
      <div role="tabpanel">
        {activeTab === 'recent' ? renderRecentTab() : null}
        {activeTab === 'trends' ? renderTrendsTab() : null}
        {activeTab === 'history' ? renderHistoryTab() : null}
        {activeTab === 'upcoming' ? renderUpcomingTab() : null}
        {activeTab === 'reports' ? renderReportsTab() : null}
      </div>

      {/* QA-104: sheets open from the page's top level (BottomSheet uses a portal), so an animated section can't trap them. */}
      {previewOrder ? (
        <BottomSheet
          title={previewOrder.labName ?? t('patient.labResults.orderedByFallback')}
          onClose={() => setPreviewOrder(null)}
          closeLabel={t('patient.labResults.previewCloseAria')}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => setPreviewOrder(null)} className={ui.btnSecondary}>
                {t('patient.labResults.previewClose')}
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleDownload(previewOrder).catch(() => undefined);
                }}
                className={lui.btnPrimary}
              >
                <Download className="h-4 w-4" />
                {t('patient.labResults.reportsDownloadBtn')}
              </button>
            </div>
          }
        >
          <div className="mb-2 flex items-start justify-between gap-3 border-b-2 border-[#6E3FD8] pb-2.5 text-sm">
            <span className="text-slate-600">
              {previewOrder.lab_order_code ?? previewOrder.nabidh_reference ?? ''}
            </span>
            <span className="text-end text-slate-700">
              {formatDate(lang, previewOrder.results_released_at ?? previewOrder.ordered_at, true)}
              {previewOrder.doctorName ? <span className="block text-slate-500">{previewOrder.doctorName}</span> : null}
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {previewOrder.parentItems.map((item) => {
              const value =
                item.numeric_value != null
                  ? `${item.numeric_value}${item.result_unit ? ` ${item.result_unit}` : ''}`
                  : (item.result_value ?? '—');
              return (
                <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 py-2.5">
                  <b className="text-base font-bold text-slate-900">{item.test_name}</b>
                  <StatusPill tone={statusTone(labItemDisplayStatus(item))} dot={false}>
                    {statusLabel(item)}
                  </StatusPill>
                  <span className="text-[13px] text-slate-500" dir="ltr">
                    {item.reference_text ?? ''}
                  </span>
                  <b className="text-end text-sm font-bold text-slate-900" dir="ltr">
                    {value}
                  </b>
                </div>
              );
            })}
          </div>
          {previewOrder.overall_comment ? (
            <div className="my-3 rounded-[14px] border border-[#EEF2F6] bg-[#FAF8FF] px-3 py-2.5 text-sm text-slate-700">
              <small className="mb-0.5 block text-[13px] font-bold text-[#5B33B6]">
                {t('patient.labResults.doctorNoteTitle')}
              </small>
              "{previewOrder.overall_comment}"
              {previewOrder.doctorName ? <span className="mt-1 block text-[13px] text-slate-500">{previewOrder.doctorName}</span> : null}
            </div>
          ) : null}
        </BottomSheet>
      ) : null}

      {shareOrder ? (
        <ShareModal
          order={shareOrder}
          language={lang}
          shareMethod={shareMethod}
          shareSuccess={shareSuccess}
          shareError={shareError}
          onMethodChange={(method) => {
            setShareError(null);
            setShareMethod(method);
          }}
          onShare={handleShareAction}
          onClose={closeShareModal}
        />
      ) : null}
    </div>
  );
};
