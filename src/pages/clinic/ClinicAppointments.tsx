import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth-context';
import { useIsPhone } from '../../hooks/use-is-phone';
import { createPortal } from 'react-dom';
import { Plus, Search, Calendar, Clock, Check, DollarSign, Phone } from 'lucide-react';
import {
  clinicDateKey,
  formatClinicDate,
  formatClinicTime,
} from '../../lib/clinic-booking-time';
import ClinicBookAppointmentModal, { type ClinicBookingDoctor } from './ClinicBookAppointmentModal';
import { CLINIC_APPOINTMENT_REASONS, doctorFilterOptions, isBookableClinicDoctor, visitReasonLabel } from '../../lib/clinic-booking';
import { estimatedVisitFee, sumEstimatedFees, type ClinicFeeLink } from '../../lib/clinic-visit-fee';
import { appointmentStatusLabel, formatLocaleCurrency, formatLocaleDigits, formatLocalePhoneDisplay } from '../../lib/i18n-ui';
import { fetchByIdChunks } from '../../lib/supabase-batches';
import { normalizeAdminSearch, useAdminPagedList } from '../../hooks/use-admin-paged-list';
import { getClinicAppointmentActions, type ClinicAppointmentStatusChange } from '../../lib/appointment-actions';
import type { AppointmentStatus } from '../../types/enums';

interface Appointment {
  id: string;
  /** null when the profile could not be found (shown as "Unknown patient" in the UI language) */
  patientName: string | null;
  patientPhone: string | null;
  doctorId: string;
  doctor: string | null;
  specialty: string | null;
  /** Stored reason (English, e.g. "Follow-up Visit"); translated only for display (QA-198). */
  type: string;
  /** Clinic (Dubai) calendar day, YYYY-MM-DD; used for the Today / Upcoming / Past filters. */
  date: string;
  status: AppointmentStatus;
  /** 'in_person' | 'virtual' (QA-195: telemedicine visits use the telemedicine fee) */
  visitType: string;
  notes: string;
  /** Stored start time (UTC ISO); used for the QA-190 status rules and for display. */
  scheduledAt: string;
  /** CLN-05: price saved at booking (older visits have none and are estimated). */
  priceSource?: string | null;
  priceAmount?: number | string | null;
  /** QA-596 (B-C02): set by the database only when the visit time really changed. */
  rescheduledAt?: string | null;
  previousScheduledAt?: string | null;
}

/** QA-190 / QA-198: message key for a refused status change (never the raw database text). */
const statusChangeErrorKey = (err: unknown): string => {
  const code = (err as { code?: string } | null)?.code;
  if (code === '22023' || code === 'P0002') return 'clinic.appointments.statusErrors.noLongerPossible';
  if (code === '42501') return 'clinic.appointments.statusErrors.notAllowed';
  return 'clinic.appointments.statusErrors.generic';
};

/** QA-598 (B-C05): one row of clinic_list_appointments_page. */
interface AppointmentPageRow extends Record<string, unknown> {
  id: string;
  patient_id: string;
  doctor_id: string;
  scheduled_at: string;
  status: string;
  type: string | null;
  chief_complaint: string | null;
  notes: string | null;
  price_source: string | null;
  price_amount: number | string | null;
  rescheduled_at: string | null;
  previous_scheduled_at: string | null;
  patient_name: string | null;
  patient_phone: string | null;
  doctor_name: string | null;
  doctor_specialization: string | null;
}

/** QA-598: figures at the top of the page, for the whole clinic (clinic_appointment_summary). */
interface AppointmentSummary {
  todayTotal: number;
  completedToday: number;
  upcoming: number;
  completedTodayVisits: { doctor_id: string; type: string | null; chief_complaint: string | null; price_source: string | null; price_amount: number | string | null }[];
}

const EMPTY_SUMMARY: AppointmentSummary = { todayTotal: 0, completedToday: 0, upcoming: 0, completedTodayVisits: [] };

function CancelAppointmentDialog({
  appointment,
  busy,
  onClose,
  onConfirm,
}: {
  appointment: Appointment;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    reasonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  return createPortal(
    <div className="fixed inset-0 bg-black/40 z-[100] flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="clinic-cancel-appointment-title"
        dir={i18n.dir()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 id="clinic-cancel-appointment-title" className="font-bold text-slate-900">
            {t('clinic.appointments.cancelDialog.title')}
          </h3>
        </div>
        <div className="p-6 space-y-3">
          <p className="text-sm text-slate-600">
            {t('clinic.appointments.cancelDialog.summary', {
              patient: appointment.patientName ?? t('clinic.appointments.unknownPatient'),
              doctor: appointment.doctor ?? t('clinic.appointments.unknownDoctor'),
              date: formatClinicDate(appointment.scheduledAt, i18n.language),
              time: formatClinicTime(appointment.scheduledAt, i18n.language),
            })}
          </p>
          <p className="text-sm text-slate-600">{t('clinic.appointments.cancelDialog.notify')}</p>
          <div>
            <label htmlFor="clinic-cancel-reason" className="block text-xs font-semibold text-slate-600 mb-1">
              {t('clinic.appointments.cancelDialog.reason')}
            </label>
            <textarea
              id="clinic-cancel-reason"
              ref={reasonRef}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={3}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
            />
          </div>
        </div>
        <div className="flex gap-3 px-6 pb-6">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-medium transition-colors disabled:opacity-60"
          >
            {t('clinic.appointments.cancelDialog.keep')}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason)}
            disabled={busy}
            className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-60"
          >
            {t('clinic.appointments.cancelDialog.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

type DoctorOption = ClinicBookingDoctor;

const statusStyle: Record<string, { color: string; dot: string }> = {
  scheduled:   { color: 'bg-slate-100 text-slate-600 border-slate-200',      dot: 'bg-slate-400' },
  confirmed:   { color: 'bg-teal-50 text-teal-700 border-teal-200',          dot: 'bg-teal-500' },
  in_progress: { color: 'bg-blue-50 text-blue-700 border-blue-200',          dot: 'bg-blue-500 animate-pulse' },
  completed:   { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  cancelled:   { color: 'bg-red-50 text-red-600 border-red-200',             dot: 'bg-red-400' },
  no_show:     { color: 'bg-amber-50 text-amber-700 border-amber-200',       dot: 'bg-amber-400' },
};

const STATUS_FILTERS: AppointmentStatus[] = ['scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'];
const DATE_RANGES = ['today', 'upcoming', 'past', 'all'] as const;

export default function ClinicAppointments() {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [feeLinks, setFeeLinks] = useState<Map<string, ClinicFeeLink>>(new Map());
  const [summary, setSummary] = useState<AppointmentSummary>(EMPTY_SUMMARY);
  const [doctorNames, setDoctorNames] = useState<{ id: string; name: string }[]>([]);
  /** Status changed on this page since the list was read (shown until the next read). */
  const [statusOverrides, setStatusOverrides] = useState<Map<string, AppointmentStatus>>(new Map());
  const [doctorOptions, setDoctorOptions] = useState<DoctorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterDoctor, setFilterDoctor] = useState('all');
  const [filterDate, setFilterDate] = useState<(typeof DATE_RANGES)[number]>('today');
  const [showBook, setShowBook] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const isPhone = useIsPhone();

  useEffect(() => {
    if (!user?.id) return;
    void fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // QA-598: search after the user stops typing; extra spaces are ignored.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(normalizeAdminSearch(search)), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // QA-598: the visit reasons whose label (in the page language) matches the search, so
  // "متابعة" also finds visits saved as "Follow-up Visit" (QA-198).
  const matchingReasons = useMemo(() => {
    const q = debouncedSearch.toLowerCase();
    if (!q) return null;
    return CLINIC_APPOINTMENT_REASONS.filter((reason) => visitReasonLabel(t, reason).toLowerCase().includes(q));
  }, [debouncedSearch, t]);

  const listParams = useMemo(
    () => ({
      p_range: filterDate,
      p_status: filterStatus === 'all' ? null : filterStatus,
      p_doctor_id: filterDoctor === 'all' ? null : filterDoctor,
      p_search: debouncedSearch || null,
      p_reasons: matchingReasons,
    }),
    [filterDate, filterStatus, filterDoctor, debouncedSearch, matchingReasons]
  );
  // QA-598 (B-C05): the database filters and returns 50 visits at a time.
  const list = useAdminPagedList<AppointmentPageRow>('clinic_list_appointments_page', listParams, 'id');
  // The day tabs are not a filter to reset; status, doctor and search are.
  const filtersActive = filterStatus !== 'all' || filterDoctor !== 'all' || debouncedSearch !== '';

  const loadSummary = useCallback(async () => {
    const { data, error: summaryError } = await supabase.rpc('clinic_appointment_summary');
    if (summaryError) throw summaryError;
    const raw = (data ?? {}) as Record<string, unknown>;
    setSummary({
      todayTotal: Number(raw.today_total ?? 0),
      completedToday: Number(raw.completed_today ?? 0),
      upcoming: Number(raw.upcoming ?? 0),
      completedTodayVisits: (raw.completed_today_visits as AppointmentSummary['completedTodayVisits'] | undefined) ?? [],
    });
  }, []);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      // Get facility ID
      const { data: memberData, error: memberError } = await supabase
        .from('clinic_portal_members')
        .select('facility_id')
        .eq('user_id', user!.id)
        .eq('is_active', true)
        .maybeSingle();

      if (memberError) throw memberError;
      if (!memberData?.facility_id) throw new Error('No clinic facility found.');

      const fId = memberData.facility_id;

      const { data: staffData } = await supabase
        .from('facility_staff')
        .select('doctor_user_id, consultation_fee, telemedicine_fee, follow_up_fee, invitation_status, is_active')
        .eq('facility_id', fId);

      // QA-195: all links (also doctors who left), so past visits keep their estimated price
      setFeeLinks(new Map((staffData ?? []).map(s => [s.doctor_user_id, s as ClinicFeeLink])));

      // QA-598: names of every doctor linked to the clinic (also those who left) for the doctor filter
      const linkedIds = [...new Set((staffData ?? []).map(s => s.doctor_user_id).filter(Boolean))];
      const linkedProfiles = await fetchByIdChunks(linkedIds, (ids) =>
        supabase.from('user_profiles').select('user_id, full_name').in('user_id', ids)
      );
      const linkedSpecs = await fetchByIdChunks(linkedIds, (ids) =>
        supabase.from('doctor_profiles').select('user_id, specialization').in('user_id', ids)
      );
      const nameMap = new Map(linkedProfiles.map(p => [p.user_id, p.full_name as string | null]));
      const specMap = new Map(linkedSpecs.map(d => [d.user_id, d.specialization as string | null]));
      setDoctorNames(linkedIds.flatMap(id => (nameMap.get(id) ? [{ id, name: nameMap.get(id) as string }] : [])));

      // QA-194: only accepted / active clinic doctors can be booked
      const bookableStaff = (staffData ?? []).filter(isBookableClinicDoctor);
      const doctorRows: DoctorOption[] = bookableStaff.map(s => ({
        userId: s.doctor_user_id,
        name: nameMap.get(s.doctor_user_id) ?? t('clinic.appointments.unknownDoctor'),
        specialty: specMap.get(s.doctor_user_id) ?? t('clinic.appointments.generalPractice'),
        consultationFee: Number(s.consultation_fee) || 0,
      }));

      setDoctorOptions(doctorRows);
      await loadSummary();
    } catch (err) {
      // QA-198: plain message in the UI language, not the raw database text
      console.warn('[ClinicAppointments] load failed', err);
      setError(t('clinic.appointments.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const patientLabel = (a: Appointment) => a.patientName ?? t('clinic.appointments.unknownPatient');
  const doctorLabel = (a: Appointment) => a.doctor ?? t('clinic.appointments.unknownDoctor');
  // QA-596 (B-C02): only a real move of the visit time (recorded by the database), never a guess from other edits (QA-196).
  const renderRescheduled = (a: Appointment) =>
    a.rescheduledAt ? (
      <div data-testid="rescheduled-note" className="mt-1 space-y-0.5">
        <span className="inline-flex w-fit items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
          {t('clinic.appointments.rescheduled')}
        </span>
        {a.previousScheduledAt ? (
          <div className="text-[11px] text-slate-400">
            {t('clinic.appointments.movedFrom', {
              when: `${formatClinicDate(a.previousScheduledAt, lang)} ${formatClinicTime(a.previousScheduledAt, lang)}`,
            })}
          </div>
        ) : null}
      </div>
    ) : null;

  const appts: Appointment[] = list.rows.map(a => ({
    id: a.id,
    patientName: a.patient_name ?? null,
    patientPhone: a.patient_phone ?? null,
    doctorId: a.doctor_id,
    doctor: a.doctor_name ?? null,
    specialty: a.doctor_specialization ?? null,
    type: a.chief_complaint ?? 'Consultation',
    date: clinicDateKey(a.scheduled_at),
    status: (statusOverrides.get(a.id) ?? a.status) as Appointment['status'],
    visitType: a.type ?? 'in_person',
    notes: a.notes ?? '',
    scheduledAt: a.scheduled_at,
    priceSource: a.price_source ?? null,
    priceAmount: a.price_amount ?? null,
    rescheduledAt: a.rescheduled_at ?? null,
    previousScheduledAt: a.previous_scheduled_at ?? null,
  }));
  const filtered = appts;
  const left = Math.max(list.total - list.rows.length, 0);
  const resetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setFilterStatus('all');
    setFilterDoctor('all');
  };

  /** QA-195 / CLN-05: price saved at booking, else an estimate from the current fee list (nothing is billed here). */
  const feeFor = (a: Appointment) =>
    estimatedVisitFee(feeLinks.get(a.doctorId), {
      visitType: a.visitType,
      reason: a.type,
      priceSource: a.priceSource,
      priceAmount: a.priceAmount,
    });
  const money = (value: number | null) => (value === null ? '—' : formatLocaleCurrency(value, lang));
  const todayRevenue = sumEstimatedFees(summary.completedTodayVisits.map(v =>
    estimatedVisitFee(feeLinks.get(v.doctor_id), {
      visitType: v.type ?? 'in_person',
      reason: v.chief_complaint ?? 'Consultation',
      priceSource: v.price_source,
      priceAmount: v.price_amount,
    })
  ));

  /** QA-191: the popup books through clinic_book_appointment; QA-598: read the list and figures again. */
  const handleBooked = () => {
    setShowBook(false);
    list.refetch();
    void loadSummary().catch((err) => console.warn('[ClinicAppointments] summary failed', err));
  };

  /** QA-190: status changes go through clinic_set_appointment_status, which enforces the rules. */
  const changeStatus = async (id: string, status: ClinicAppointmentStatusChange, reason?: string) => {
    setBusyId(id);
    setError(null);
    try {
      const { error: rpcError } = await supabase.rpc('clinic_set_appointment_status', {
        p_appointment_id: id,
        p_status: status,
        p_reason: reason?.trim() ? reason.trim() : null,
      });
      if (rpcError) throw rpcError;

      setStatusOverrides(prev => new Map(prev).set(id, status));
      setCancelTarget(null);
      void loadSummary().catch((summaryErr) => console.warn('[ClinicAppointments] summary failed', summaryErr));
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      setCancelTarget(null);
      if (code === '22023' || code === 'P0002') {
        list.refetch();
      }
      setError(t(statusChangeErrorKey(err)));
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="p-6 space-y-5 animate-pulse" aria-busy="true">
        <div className="h-10 bg-slate-100 rounded-xl w-48" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <div key={i} className="h-24 bg-slate-100 rounded-xl" />)}
        </div>
        <div className="h-96 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  const kpis = [
    { key: 'kpiTodayTotal', value: formatLocaleDigits(summary.todayTotal, lang), icon: Calendar, color: 'text-teal-600', bg: 'bg-teal-50' },
    { key: 'kpiCompletedToday', value: formatLocaleDigits(summary.completedToday, lang), icon: Check, color: 'text-emerald-600', bg: 'bg-emerald-50' },
    { key: 'kpiUpcoming', value: formatLocaleDigits(summary.upcoming, lang), icon: Clock, color: 'text-blue-600', bg: 'bg-blue-50' },
    { key: 'kpiRevenueToday', value: money(todayRevenue), icon: DollarSign, color: 'text-amber-600', bg: 'bg-amber-50' },
  ];
  const columns = [
    t('clinic.appointments.colDateTime'),
    t('clinic.appointments.patient'),
    t('clinic.appointments.doctor'),
    t('clinic.appointments.colType'),
    t('clinic.appointments.colPrice'),
    t('clinic.appointments.status'),
    t('clinic.appointments.colActions'),
  ];

  // QA-249: the same buttons in the table and in the phone cards
  const renderActions = (a: Appointment) => {
    const actions = getClinicAppointmentActions({ status: a.status, scheduled_at: a.scheduledAt });
    const busy = busyId === a.id;
    if (!actions.canConfirm && !actions.canCancel && !actions.canMarkNoShow) {
      return (
        <span className="text-xs text-slate-400">
          <span aria-hidden="true">—</span>
          <span className="sr-only">{t('clinic.appointments.noActions')}</span>
        </span>
      );
    }
    const base = 'px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60';
    return (
      <div className="flex flex-wrap gap-1.5">
        {actions.canConfirm && (
          <button type="button" disabled={busy} onClick={() => void changeStatus(a.id, 'confirmed')} className={`${base} bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100`}>
            {t('clinic.appointments.confirm')}
          </button>
        )}
        {actions.canCancel && (
          <button type="button" disabled={busy} onClick={() => setCancelTarget(a)} className={`${base} bg-white text-red-600 border-red-200 hover:bg-red-50`}>
            {t('clinic.appointments.cancel')}
          </button>
        )}
        {actions.canMarkNoShow && (
          <button type="button" disabled={busy} onClick={() => void changeStatus(a.id, 'no_show')} className={`${base} bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100`}>
            {t('clinic.appointments.noShow')}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="p-6 space-y-5">
      {error || list.error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error ?? t('clinic.appointments.loadFailed')}
          <button type="button" onClick={() => { void fetchData(); list.refetch(); }} className="ms-2 font-semibold underline">
            {t('clinic.actions.retry')}
          </button>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-slate-900" style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}>{t('clinic.appointments.title')}</h2>
          <p className="text-sm text-slate-500 mt-0.5">{t('clinic.appointments.pageSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowBook(true)}
          className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm"
        >
          <Plus size={16} aria-hidden="true" /> {t('clinic.appointments.book')}
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map(k => {
          const Icon = k.icon;
          return (
            <div key={k.key} className="bg-white rounded-xl border border-slate-100 p-4 shadow-sm flex items-center gap-4">
              <div className={`w-10 h-10 shrink-0 rounded-xl ${k.bg} flex items-center justify-center`}><Icon size={18} className={k.color} aria-hidden="true" /></div>
              <div>
                <div className="text-xl font-bold text-slate-900" style={{ fontFamily: 'DM Mono, monospace' }}>{k.value}</div>
                <div className="text-xs text-slate-500">{t(`clinic.appointments.${k.key}`)}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={15} aria-hidden="true" className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('clinic.appointments.searchPlaceholder')}
            aria-label={t('clinic.appointments.searchLabel')}
            className="w-full ps-9 pe-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>
        <div role="group" aria-label={t('clinic.appointments.rangeLabel')} className="flex gap-2">
          {DATE_RANGES.map(range => (
            <button
              key={range}
              type="button"
              aria-pressed={filterDate === range}
              onClick={() => setFilterDate(range)}
              className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors ${filterDate === range ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {t(`clinic.appointments.range.${range}`)}
            </button>
          ))}
        </div>
        <select
          value={filterStatus}
          onChange={e => setFilterStatus(e.target.value)}
          aria-label={t('clinic.appointments.statusFilterLabel')}
          className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
        >
          <option value="all">{t('clinic.filters.allStatuses')}</option>
          {STATUS_FILTERS.map(status => <option key={status} value={status}>{appointmentStatusLabel(t, status)}</option>)}
        </select>
        <select
          value={filterDoctor}
          onChange={e => setFilterDoctor(e.target.value)}
          aria-label={t('clinic.appointments.doctorFilterLabel')}
          className="px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
        >
          <option value="all">{t('clinic.filters.allDoctors')}</option>
          {doctorFilterOptions([
            ...doctorOptions.map(d => ({ id: d.userId, name: d.name })),
            ...doctorNames,
          ]).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </div>

      <p className="text-xs text-slate-500">{t('clinic.appointments.estimateNote')}</p>

      {/* Table (QA-249: a card per visit on phones) */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
        {isPhone ? (
          <ul data-testid="clinic-appointment-cards" className="divide-y divide-slate-100">
            {filtered.map(a => {
              const s = statusStyle[a.status] ?? statusStyle.scheduled;
              return (
                <li key={a.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-900 text-sm" style={{ fontFamily: 'DM Mono, monospace' }}>{formatClinicTime(a.scheduledAt, lang)}</div>
                      <div className="text-xs text-slate-400">{formatClinicDate(a.scheduledAt, lang)}</div>
                      {renderRescheduled(a)}
                    </div>
                    <span className={`flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border w-fit ${s.color}`}>
                      <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />{appointmentStatusLabel(t, a.status)}
                    </span>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-800 text-sm">{patientLabel(a)}</div>
                    <div className="text-xs text-slate-400 flex items-center gap-1">
                      <Phone size={10} aria-hidden="true" />
                      <span dir="ltr">{a.patientPhone ? formatLocalePhoneDisplay(a.patientPhone, lang) : '—'}</span>
                    </div>
                  </div>
                  <div className="text-sm text-slate-600">
                    {doctorLabel(a)} <span className="text-xs text-slate-400">· {a.specialty ?? t('clinic.appointments.generalPractice')}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-600">{visitReasonLabel(t, a.type)}</span>
                    <span className="font-bold text-teal-700" style={{ fontFamily: 'DM Mono, monospace' }}>{money(feeFor(a))}</span>
                  </div>
                  {renderActions(a)}
                </li>
              );
            })}
          </ul>
        ) : (
        <table className="w-full min-w-[860px]">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/50">
              {columns.map(h => (
                <th key={h} scope="col" className="text-start text-xs font-semibold text-slate-500 uppercase tracking-wide px-5 py-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {filtered.map(a => {
              const s = statusStyle[a.status] ?? statusStyle.scheduled;
              return (
                <tr key={a.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900 text-sm" style={{ fontFamily: 'DM Mono, monospace' }}>{formatClinicTime(a.scheduledAt, lang)}</span>
                    </div>
                    <div className="text-xs text-slate-400">{formatClinicDate(a.scheduledAt, lang)}</div>
                    {renderRescheduled(a)}
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-semibold text-slate-800 text-sm">{patientLabel(a)}</div>
                    <div className="text-xs text-slate-400 flex items-center gap-1">
                      <Phone size={10} aria-hidden="true" />
                      <span dir="ltr">{a.patientPhone ? formatLocalePhoneDisplay(a.patientPhone, lang) : '—'}</span>
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="font-medium text-slate-700 text-sm">{doctorLabel(a)}</div>
                    <div className="text-xs text-slate-400">{a.specialty ?? t('clinic.appointments.generalPractice')}</div>
                  </td>
                  <td className="px-5 py-4 text-sm text-slate-600">{visitReasonLabel(t, a.type)}</td>
                  <td className="px-5 py-4 font-bold text-sm text-teal-700" style={{ fontFamily: 'DM Mono, monospace' }}>{money(feeFor(a))}</td>
                  <td className="px-5 py-4">
                    <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border w-fit ${s.color}`}>
                      <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />{appointmentStatusLabel(t, a.status)}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    {renderActions(a)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        )}
        {filtered.length === 0 && !list.loading && (
          <div className="text-center py-16 text-slate-400">
            <Calendar size={32} aria-hidden="true" className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">{filtersActive ? t('clinic.appointments.noMatch') : t('clinic.appointments.empty')}</p>
            {filtersActive ? (
              <button type="button" onClick={resetFilters} className="mt-3 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                {t('clinic.appointments.resetFilters')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      {filtered.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
          <span>{t('clinic.appointments.showing', { shown: list.rows.length, count: list.total })}</span>
          {left > 0 ? (
            <button
              type="button"
              onClick={list.loadMore}
              disabled={list.loadingMore}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.loadingMore ? t('clinic.appointments.loadingMore') : t('clinic.appointments.showMore', { count: left })}
            </button>
          ) : null}
        </div>
      ) : null}

      {cancelTarget && (
        <CancelAppointmentDialog
          appointment={cancelTarget}
          busy={busyId === cancelTarget.id}
          onClose={() => setCancelTarget(null)}
          onConfirm={(reason) => void changeStatus(cancelTarget.id, 'cancelled', reason)}
        />
      )}
      {showBook && (
        <ClinicBookAppointmentModal doctors={doctorOptions} onClose={() => setShowBook(false)} onBooked={handleBooked} />
      )}
    </div>
  );
}
