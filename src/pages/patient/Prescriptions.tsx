import React, { useEffect, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Info,
  MapPin,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { MedicationNameDisplay } from '../../components/MedicationNameDisplay';
import { Skeleton } from '../../components/Skeleton';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { BOX, EmptyBox, LineMark, MINI_LABEL, MedicineFormIcon, Note, SectionTabs, StatCell, StatStrip, type MedicineForm } from '../../components/patient-ui/SectionParts';
import { medicineFormOf, plain } from '../../components/patient-ui/section-helpers';
import { initialsOf, medicationsUi as mui, medicationsGoldUi as goldUi, ui, type StatusTone } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import {
  allDosesMarked,
  lastSevenIsoDates,
  todayMedicationDate,
  useMedicationLogs,
} from '../../hooks/use-medication-logs';
import {
  assignPatientPrescriptionPharmacy,
  getPatientPrescriptionPharmacyContact,
  listActivePharmacies,
  markPatientPrescriptionPickedUp,
  usePatientPrescriptions,
  type PatientPrescriptionItem,
  type PatientPrescriptionRecord,
} from '../../hooks/use-patient-prescriptions';
import { usePatientPrimaryInsurance } from '../../hooks/use-patient-primary-insurance';
import { usePatientDashboardAlert } from '../../hooks/use-patient-dashboard-alert';
import {
  latestMedicationChangeBy,
  usePatientMedicationChanges,
} from '../../hooks/use-medication-change-requests';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import {
  estimateDaysOfSupplyRemaining,
  estimateDosesPerDay,
  markableDosesPerDay,
  isRefillDueSoon,
  isUrgentRefill,
  supplyBarPercent,
  urgencyFromDaysRemaining,
} from '../../lib/medication-schedule';
import {
  dateTimeFormatWithNumerals,
  formatLocaleDigits,
  formatLocaleGrouped,
  formatLocaleNumberText,
  localePercentSign,
  prescriptionStatusLabel,
  resolveLocale,
} from '../../lib/i18n-ui';
import { formatMedicationDetailLine, localizeMedicationDuration } from '../../lib/medication-display';
import type { PrescriptionItem } from '../../types/database';
import { useAppLook } from '../../lib/app-look';
import { PrescriptionScanCode } from '../../components/scan/PrescriptionScanCode';

type MedicationTab = 'active' | 'schedule' | 'reminders' | 'past' | 'costs';
type DoseSlotKey = 'morning' | 'afternoon' | 'evening' | 'bedtime';

type ActiveLine = { item: PatientPrescriptionItem; prescription: PatientPrescriptionRecord };
type ActiveLineWithDays = ActiveLine & { days: number | null };

interface ScheduleDose {
  row: ActiveLine;
  doseIndex: number;
}

interface ScheduleBlock {
  key: DoseSlotKey;
  time: string;
  labelKey: string;
  status: 'pending' | 'scheduled';
  noteKey?: string;
  doses: ScheduleDose[];
}

/** Short group names for the redesign ("Morning" instead of "Morning Cluster"). */
const SLOT_SHORT_KEY: Record<DoseSlotKey, string> = {
  morning: 'patientUi.meds.slotMorning',
  afternoon: 'patientUi.meds.slotAfternoon',
  evening: 'patientUi.meds.slotEvening',
  bedtime: 'patientUi.meds.slotBedtime',
};

/** "8:00 AM" or "20:00" -> "20:00" for the time field. */
function toTimeInputValue(value: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(value.trim());
  if (!match) return value;
  let hours = Number(match[1]);
  const suffix = match[3]?.toUpperCase();
  if (suffix === 'PM' && hours < 12) hours += 12;
  if (suffix === 'AM' && hours === 12) hours = 0;
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
}

/** "20:00" or "8:00 PM" -> ["8:00", "PM"] for the big time label. */
function splitClockTime(value: string): [string, string] {
  const normalized = toTimeInputValue(value);
  const match = /^(\d{2}):(\d{2})$/.exec(normalized);
  if (!match) return [value, ''];
  const hours = Number(match[1]);
  return [`${hours % 12 || 12}:${match[2]}`, hours < 12 ? 'AM' : 'PM'];
}

const SLOT_META: Record<DoseSlotKey, { time: string; labelKey: string; noteKey?: string }> = {
  morning: {
    time: '8:00 AM',
    labelKey: 'patient.prescriptions.scheduleMorning',
    noteKey: 'patient.prescriptions.scheduleMorningNote',
  },
  afternoon: {
    time: '2:00 PM',
    labelKey: 'patient.prescriptions.scheduleAfternoon',
  },
  evening: {
    time: '8:00 PM',
    labelKey: 'patient.prescriptions.scheduleEvening',
    noteKey: 'patient.prescriptions.scheduleEveningNote',
  },
  bedtime: {
    time: '10:00 PM',
    labelKey: 'patient.prescriptions.scheduleBedtime',
    noteKey: 'patient.prescriptions.scheduleBedtimeNote',
  },
};

function inferDoseSlots(item: PrescriptionItem): DoseSlotKey[] {
  const f = `${item.frequency ?? ''} ${item.instructions ?? ''}`.toLowerCase();
  // Fall back to 1/day for slot rendering when the frequency string is too
  // unstructured to parse — the per-day estimator now returns null in that
  // case to keep "days of supply" honest, but the dosing-slot grid still
  // needs a baseline so the row renders.
  // QA-586: the same dose count the patient marks one by one (1 to 4)
  const count = markableDosesPerDay(item.frequency);

  if (/(bed|night|nocte|sleep|evening|pm)/i.test(f) && count <= 1) {
    return ['bedtime'];
  }
  if (count >= 4) {
    return ['morning', 'afternoon', 'evening', 'bedtime'];
  }
  if (count === 3) {
    return ['morning', 'afternoon', 'evening'];
  }
  if (count === 2) {
    return ['morning', 'evening'];
  }
  return ['morning'];
}

export const PatientPrescriptions: React.FC = () => {
  const { t, i18n } = useTranslation('common');
  // Phone app only (Parnia's review): shorter page name in the top row, Request refill only with a prescription.
  const appMode = useAppLook().app;
  const navigate = useNavigate();
  const uiLang = i18n.language ?? 'en';
  const locale = resolveLocale(uiLang);
  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString(
      locale,
      dateTimeFormatWithNumerals(uiLang, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    );
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientPrescriptions(user?.id);
  const { data: primaryInsurance, loading: insuranceLoading } = usePatientPrimaryInsurance(user?.id);
  const { data: allergyRows } = usePatientDashboardAlert(user?.id);
  const [expandedLineIds, setExpandedLineIds] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<MedicationTab>('active');
  const [pharmacyModalPrescriptionId, setPharmacyModalPrescriptionId] = useState<string | null>(null);
  const [pharmacyList, setPharmacyList] = useState<Array<{ id: string; name: string; city: string }>>([]);
  const [loadingPharmacies, setLoadingPharmacies] = useState(false);
  const [sendingToPharmacy, setSendingToPharmacy] = useState(false);
  const [pharmacySentId, setPharmacySentId] = useState<string | null>(null);
  const [editingReminderId, setEditingReminderId] = useState<string | null>(null);
  const [editingReminderTime, setEditingReminderTime] = useState('');
  const [pausedReminderIds, setPausedReminderIds] = useState<Set<string>>(new Set());
  const [deletedReminderIds, setDeletedReminderIds] = useState<Set<string>>(new Set());
  const [undoReminderId, setUndoReminderId] = useState<string | null>(null);
  const [showMissedDoseAnalysis, setShowMissedDoseAnalysis] = useState(false);
  const [pickedUpIds, setPickedUpIds] = useState<Set<string>>(new Set());
  const [dbReminders, setDbReminders] = useState<Map<string, { time: string; isPaused: boolean; isDeleted: boolean }>>(new Map());
  const [pharmacyError, setPharmacyError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reportedMeds, setReportedMeds] = useState<Array<{
    id: string;
    medication_name: string;
    dosage: string | null;
    frequency: string | null;
    duration: string | null;
    instructions: string | null;
    is_current: boolean;
    review_status: string;
  }>>([]);
  const [loadingReportedMeds, setLoadingReportedMeds] = useState(true);
  // QA-549: a failed load, add or delete says so plainly instead of looking like "none" or "done".
  const [reportedLoadFailed, setReportedLoadFailed] = useState(false);
  const [reportedReloadKey, setReportedReloadKey] = useState(0);
  const [reportedDeleteFailed, setReportedDeleteFailed] = useState(false);
  const [addMedFailed, setAddMedFailed] = useState(false);
  // Phone app: Home's empty medications row opens this page with ?add=1 so "Add a medication" opens the form straight away.
  const [searchParams, setSearchParams] = useSearchParams();
  const [showAddModal, setShowAddModal] = useState(() => appMode && searchParams.get('add') === '1');
  useEffect(() => {
    if (!appMode || searchParams.get('add') !== '1') return;
    const next = new URLSearchParams(searchParams);
    next.delete('add');
    setSearchParams(next, { replace: true });
  }, [appMode, searchParams, setSearchParams]);
  const [savingMed, setSavingMed] = useState(false);
  const [deletingMedId, setDeletingMedId] = useState<string | null>(null);
  const [newMed, setNewMed] = useState({
    medication_name: '',
    dosage: '',
    frequency: '',
    duration: '',
    instructions: '',
    is_current: true,
  });
  const { data: medicationChanges, refetch: refetchMedicationChanges } = usePatientMedicationChanges(user?.id);
  const medicationChangeByMedId = useMemo(
    () => latestMedicationChangeBy(medicationChanges ?? [], 'patient_reported_medication_id'),
    [medicationChanges]
  );
  const pendingStops = useMemo(
    () =>
      (medicationChanges ?? []).filter(
        (change) =>
          change.change_kind === 'stop' &&
          change.status === 'pending' &&
          !reportedMeds.some((med) => med.id === change.patient_reported_medication_id)
      ),
    [medicationChanges, reportedMeds]
  );
  const {
    takenDosesByDate,
    takenDoses,
    isFullyTaken,
    error: medicationLogError,
    markTaken: markMedicationTaken,
    clearError: clearMedicationLogError,
  } = useMedicationLogs(user?.id);

  // QA-548 (A-007): the patient sees plain, translated messages; database details only go to the console.
  useEffect(() => {
    if (error) console.error('[PatientMedications] prescriptions failed to load:', error);
  }, [error]);
  useEffect(() => {
    if (medicationLogError) console.error('[PatientMedications] medication log failed:', medicationLogError);
  }, [medicationLogError]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    setLoadingReportedMeds(true);
    setReportedLoadFailed(false);
    const loadReportedMeds = async () => {
      const { data: medsData, error: medsError } = await supabase
        .from('patient_reported_medications')
        .select('id, medication_name, dosage, frequency, duration, instructions, is_current, review_status')
        .eq('patient_id', user.id)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });
      if (medsError) throw medsError;
      return medsData ?? [];
    };
    loadReportedMeds()
      .then((medsData) => {
        if (active) setReportedMeds(medsData);
      })
      .catch((err: unknown) => {
        console.error('[PatientMedications] reported medications failed to load:', err);
        if (active) {
          setReportedMeds([]);
          setReportedLoadFailed(true);
        }
      })
      .finally(() => {
        if (active) setLoadingReportedMeds(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, reportedReloadKey]);

  const handleAddMedication = async () => {
    if (!newMed.medication_name.trim() || !user?.id) return;
    setSavingMed(true);
    setAddMedFailed(false);
    try {
      const { data: inserted, error: insertError } = await supabase
        .from('patient_reported_medications')
        .insert({
          patient_id: user.id,
          medication_name: newMed.medication_name.trim(),
          dosage: newMed.dosage.trim() || null,
          frequency: newMed.frequency.trim() || null,
          duration: newMed.duration.trim() || null,
          instructions: newMed.instructions.trim() || null,
          is_current: newMed.is_current,
          review_status: 'pending_review',
        })
        .select()
        .single();
      if (insertError || !inserted) throw insertError ?? new Error('No row returned');
      refetchMedicationChanges();
      setReportedMeds((prev) => [inserted, ...prev]);
      setShowAddModal(false);
      setNewMed({ medication_name: '', dosage: '', frequency: '', duration: '', instructions: '', is_current: true });
    } catch (err) {
      console.error('[PatientMedications] add reported medication failed:', err);
      setAddMedFailed(true);
    } finally {
      setSavingMed(false);
    }
  };

  const handleDeleteMedication = async (medicationId: string) => {
    setDeletingMedId(medicationId);
    setReportedDeleteFailed(false);
    try {
      const { error: deleteError } = await supabase
        .from('patient_reported_medications')
        .update({ is_deleted: true, deleted_at: new Date().toISOString() })
        .eq('id', medicationId);
      if (deleteError) throw deleteError;
      setReportedMeds((prev) => prev.filter((med) => med.id !== medicationId));
      refetchMedicationChanges();
    } catch (err) {
      // Keep the medicine in the list: the doctor still sees it, so the patient must too.
      console.error('[PatientMedications] delete reported medication failed:', err);
      setReportedDeleteFailed(true);
    } finally {
      setDeletingMedId(null);
    }
  };

  const prescriptions = useMemo(() => data ?? [], [data]);

  const activePrescriptions = useMemo(
    () => prescriptions.filter((p) => p.status === 'active'),
    [prescriptions]
  );
  const pastPrescriptions = useMemo(
    () => prescriptions.filter((p) => p.status !== 'active'),
    [prescriptions]
  );

  const activeLineItems: ActiveLine[] = useMemo(() => {
    const rows: ActiveLine[] = [];
    for (const p of activePrescriptions) {
      for (const item of p.items) {
        rows.push({ item, prescription: p });
      }
    }
    return rows;
  }, [activePrescriptions]);

  const pastLineItems: ActiveLine[] = useMemo(() => {
    const rows: ActiveLine[] = [];
    for (const p of pastPrescriptions) {
      for (const item of p.items) {
        rows.push({ item, prescription: p });
      }
    }
    return rows;
  }, [pastPrescriptions]);

  const activeMedicationCount = activeLineItems.length;

  // Taken today used to be a fixed 0, "adherence" was the share of dispensed medicines, and the weekly bars were invented.
  const { totalMedsToday, takenMedsToday, weeklyDays, weeklyMarked, weeklySlots, weeklyMarkedPercent, fullyMarkedDays } = useMemo(() => {
    // QA-586 (A-025): a medicine counts as taken on a day only when every dose of that day is marked.
    const active = activeLineItems.map((row) => ({ id: row.item.id, perDay: markableDosesPerDay(row.item.frequency) }));
    const activeCount = active.length;
    const takenOn = (date: string) =>
      active.filter((med) => allDosesMarked(takenDosesByDate, med.id, med.perDay, date)).length;
    const weeklyDays = lastSevenIsoDates().map((date) => {
      const marked = takenOn(date);
      return {
        date,
        marked,
        percent: activeCount > 0 ? (marked / activeCount) * 100 : 0,
      };
    });
    const weeklyMarked = weeklyDays.reduce((sum, day) => sum + day.marked, 0);
    const weeklySlots = activeCount * 7;
    return {
      totalMedsToday: activeCount,
      takenMedsToday: takenOn(todayMedicationDate()),
      weeklyDays,
      weeklyMarked,
      weeklySlots,
      weeklyMarkedPercent: weeklySlots > 0 ? Math.round((weeklyMarked / weeklySlots) * 100) : 0,
      fullyMarkedDays: weeklyDays.filter((day) => activeCount > 0 && day.marked === activeCount).length,
    };
  }, [activeLineItems, takenDosesByDate]);

  const activeLinesWithDays: ActiveLineWithDays[] = useMemo(
    () =>
      activeLineItems.map((r) => ({
        ...r,
        days: estimateDaysOfSupplyRemaining(r.item.quantity, r.item.frequency),
      })),
    [activeLineItems]
  );

  const refillsDueSoon = useMemo(() => {
    return activeLinesWithDays.filter((r) => isRefillDueSoon(r.days, r.item.quantity, 14));
  }, [activeLinesWithDays]);

  const refillsDueCount = refillsDueSoon.length;

  const firstLowSupplyLine = useMemo((): ActiveLineWithDays | null => {
    if (activeLinesWithDays.length === 0) {
      return null;
    }
    const sorted = [...activeLinesWithDays].sort((a, b) => {
      if (a.days != null && b.days != null) {
        return a.days - b.days;
      }
      if (a.days != null) {
        return -1;
      }
      if (b.days != null) {
        return 1;
      }
      return (a.item.quantity ?? 999) - (b.item.quantity ?? 999);
    });
    return sorted[0] ?? null;
  }, [activeLinesWithDays]);

  const pendingMeds = Math.max(0, totalMedsToday - takenMedsToday);

  const todayProgress = totalMedsToday > 0 ? Math.min(100, (takenMedsToday / totalMedsToday) * 100) : 0;

  const handleRefillCta = () => {
    navigate('/patient/messages');
  };

  const handleOpenPharmacyModal = async (prescriptionId: string) => {
    setPharmacyModalPrescriptionId(prescriptionId);
    setLoadingPharmacies(true);
    setPharmacyError(null);
    try {
      const pharmacies = await listActivePharmacies();
      setPharmacyList(
        pharmacies.map((row) => ({
          id: row.id,
          name: row.name,
          city: row.city ?? '',
        }))
      );
    } catch (err) {
      console.error('[PatientMedications] pharmacy list failed:', err);
      setPharmacyError(t('patient.prescriptions.pharmacyListError'));
    } finally {
      setLoadingPharmacies(false);
    }
  };

  const handleMessagePharmacy = async (prescriptionId: string) => {
    setActionError(null);
    try {
      const contact = await getPatientPrescriptionPharmacyContact(prescriptionId);
      if (!contact?.user_id) {
        setActionError(t('patient.prescriptions.pharmacyContactMissing'));
        return;
      }
      navigate(`/patient/messages?pharmacy=${contact.user_id}`);
    } catch (err) {
      console.error('[PatientMedications] pharmacy contact failed:', err);
      setActionError(t('patient.prescriptions.pharmacyMessageError'));
    }
  };

  const handleSelectPharmacy = async (pharmacyId: string) => {
    if (!pharmacyModalPrescriptionId) return;
    setSendingToPharmacy(true);
    setPharmacyError(null);
    try {
      await assignPatientPrescriptionPharmacy(pharmacyModalPrescriptionId, pharmacyId);
      setPharmacySentId(pharmacyModalPrescriptionId);
      setPharmacyModalPrescriptionId(null);
      void refetch();
    } catch (err) {
      console.error('[PatientMedications] send to pharmacy failed:', err);
      setPharmacyError(t('patient.prescriptions.pharmacySendError'));
    } finally {
      setSendingToPharmacy(false);
    }
  };

  const handleMarkPickedUp = async (prescriptionId: string) => {
    if (!user?.id) return;
    setActionError(null);
    try {
      await markPatientPrescriptionPickedUp(prescriptionId);
      setPickedUpIds((prev) => new Set([...prev, prescriptionId]));
      void refetch();
    } catch (err) {
      // QA-256: a plain, translated message; the database error is only logged.
      console.warn(`[patient] pickup confirmation failed: ${err instanceof Error ? err.message : String(err)}`);
      setActionError(t('patient.prescriptions.pickedUpError'));
    }
  };

  const pharmacyStatusCopy = (
    status: PatientPrescriptionRecord['pharmacyStatus'],
    justSent: boolean
  ): { title: string; body: string } => {
    if (status === 'dispensed') {
      return {
        title: t('patient.prescriptions.pharmacyStatusDispensedTitle'),
        body: t('patient.prescriptions.pharmacyStatusDispensedBody'),
      };
    }
    if (status === 'in_progress') {
      return {
        title: t('patient.prescriptions.pharmacyStatusInProgressTitle'),
        body: t('patient.prescriptions.pharmacyStatusInProgressBody'),
      };
    }
    if (status === 'on_hold') {
      return {
        title: t('patient.prescriptions.pharmacyStatusOnHoldTitle'),
        body: t('patient.prescriptions.pharmacyStatusOnHoldBody'),
      };
    }
    if (status === 'cancelled') {
      return {
        title: t('patient.prescriptions.pharmacyStatusCancelledTitle'),
        body: t('patient.prescriptions.pharmacyStatusCancelledBody'),
      };
    }
    if (status === 'picked_up') {
      return {
        title: t('patient.prescriptions.pharmacyStatusPickedUpTitle'),
        body: t('patient.prescriptions.pharmacyStatusPickedUpBody'),
      };
    }
    if (status === 'new' || justSent) {
      return {
        title: t('patient.prescriptions.pharmacyStatusNewTitle'),
        body: t('patient.prescriptions.pharmacyStatusNewBody'),
      };
    }
    return {
      title: t('patient.prescriptions.pharmacyFollowUpTitle'),
      body: t('patient.prescriptions.pharmacyFollowUpBody'),
    };
  };

  const activePlanCount = activePrescriptions.length;
  const pastPlanCount = pastPrescriptions.length;
  const todayLabel = new Date().toLocaleDateString(
    locale,
    dateTimeFormatWithNumerals(uiLang, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  );

  const scheduleBlocks = useMemo<ScheduleBlock[]>(() => {
    const map = new Map<DoseSlotKey, ScheduleDose[]>();
    for (const key of Object.keys(SLOT_META) as DoseSlotKey[]) {
      map.set(key, []);
    }

    for (const row of activeLineItems) {
      inferDoseSlots(row.item).forEach((slot, doseIndex) => {
        map.get(slot)?.push({ row, doseIndex });
      });
    }

    let pendingAssigned = false;
    return (Object.keys(SLOT_META) as DoseSlotKey[])
      .map((key) => {
        const meta = SLOT_META[key];
        const doses = map.get(key) ?? [];
        const status: ScheduleBlock['status'] = !pendingAssigned && doses.length > 0 ? 'pending' : 'scheduled';
        if (doses.length > 0) {
          pendingAssigned = true;
        }
        return {
          key,
          time: meta.time,
          labelKey: meta.labelKey,
          noteKey: meta.noteKey,
          status,
          doses,
        };
      })
      .filter((block) => block.doses.length > 0);
  }, [activeLineItems]);

  const scheduleSummaryBlocks = useMemo(
    () =>
      scheduleBlocks.map((block) => ({
        ...block,
        count: block.doses.length,
      })),
    [scheduleBlocks]
  );

  const reminderRows = useMemo(
    () =>
      activeLineItems.flatMap((row) =>
        inferDoseSlots(row.item).map((slot, index) => ({
          id: `${row.item.id}-${slot}-${index}`,
          row,
          slot,
          time: SLOT_META[slot].time,
          doseLabel: `${t(SLOT_META[slot].labelKey)} ${index + 1}`,
        }))
      ),
    [activeLineItems, t]
  );

  const insuranceCoveragePercent =
    primaryInsurance?.coPayPercent == null ? null : Math.max(0, 100 - primaryInsurance.coPayPercent);
  const insuranceCoPayPercent = primaryInsurance?.coPayPercent ?? null;

  const handleMarkScheduleTaken = async (itemId: string, doseIndex: number) => {
    if (!user?.id) return;
    setActionError(null);
    try {
      // QA-586 (A-025): each dose is its own mark (dose 1 = first slot of the day)
      await markMedicationTaken(itemId, doseIndex + 1);
    } catch (err) {
      console.error('[PatientMedications] mark taken failed:', err);
      // The hook keeps the raw save error; this page shows its own plain message instead.
      clearMedicationLogError();
      setActionError(t('patient.prescriptions.medicationUpdateError'));
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleEditReminder = (reminderId: string, currentTime: string) => {
    setEditingReminderId(reminderId);
    setEditingReminderTime(currentTime);
  };

  const handleSaveReminderTime = async (reminderId: string) => {
    const reminder = reminderRows.find((r) => r.id === reminderId);
    if (!reminder) return;
    setDbReminders((prev) => {
      const next = new Map(prev);
      next.set(reminderId, { time: editingReminderTime, isPaused: false, isDeleted: false });
      return next;
    });
    setEditingReminderId(null);
    setEditingReminderTime('');
  };

  const handlePauseReminder = async (reminderId: string) => {
    const reminder = reminderRows.find((r) => r.id === reminderId);
    if (!reminder) return;
    const isPaused = !pausedReminderIds.has(reminderId);
    setPausedReminderIds((prev) => {
      const next = new Set(prev);
      if (next.has(reminderId)) {
        next.delete(reminderId);
      } else {
        next.add(reminderId);
      }
      return next;
    });
    setDbReminders((prev) => {
      const next = new Map(prev);
      next.set(reminderId, {
        time: prev.get(reminderId)?.time ?? reminder.time,
        isPaused,
        isDeleted: false,
      });
      return next;
    });
  };

  const handleDeleteReminder = (reminderId: string) => {
    setDeletedReminderIds((prev) => new Set([...prev, reminderId]));
    setUndoReminderId(reminderId);
    const timer = setTimeout(() => {
      setUndoReminderId(null);
      const reminder = reminderRows.find((r) => r.id === reminderId);
      if (!reminder) return;
      setDbReminders((prev) => {
        const next = new Map(prev);
        next.set(reminderId, {
          time: prev.get(reminderId)?.time ?? reminder.time,
          isPaused: false,
          isDeleted: true,
        });
        return next;
      });
    }, 5000);
    return () => clearTimeout(timer);
  };

  const handleUndoDeleteReminder = (reminderId: string) => {
    setDeletedReminderIds((prev) => {
      const next = new Set(prev);
      next.delete(reminderId);
      return next;
    });
    setUndoReminderId(null);
  };

  const digits = (value: number) => formatLocaleDigits(value, uiLang);
  // "8:00 AM" in English, "٨:٠٠ ص" in Arabic, like the times on Appointments.
  const clockParts = (value: string): [string, string] => {
    const [clock, meridiem] = splitClockTime(value);
    if (!uiLang.startsWith('ar')) return [clock, meridiem];
    return [formatLocaleNumberText(clock, uiLang), meridiem === 'AM' ? 'ص' : meridiem === 'PM' ? 'م' : meridiem];
  };
  const formLabel: Record<MedicineForm, string> = {
    tablet: t('patientUi.meds.formTablet'),
    capsule: t('patientUi.meds.formCapsule'),
    injection: t('patientUi.meds.formInjection'),
  };
  const formIcon = (dosageForm: string | null | undefined) => {
    const form = medicineFormOf(dosageForm);
    return <MedicineFormIcon form={form} label={formLabel[form]} />;
  };

  /** Pharmacy status as one coloured tag (green ready, blue in progress or picked up, amber question, red cancelled). */
  const pharmacyState = (rx: PatientPrescriptionRecord): { tone: StatusTone; title: string; body: string } => {
    const justSent = pharmacySentId === rx.id;
    if (rx.pharmacyStatus === 'picked_up' || pickedUpIds.has(rx.id)) {
      return {
        tone: 'blue',
        title: t('patient.prescriptions.pharmacyStatusPickedUpTitle'),
        body: t('patient.prescriptions.pharmacyStatusPickedUpBody'),
      };
    }
    if (rx.pharmacyStatus === 'not_sent' && !justSent) {
      return { tone: 'grey', title: t('patientUi.meds.notSentTitle'), body: t('patientUi.meds.notSentBody') };
    }
    const copy = pharmacyStatusCopy(rx.pharmacyStatus, justSent);
    const tone: StatusTone =
      rx.pharmacyStatus === 'dispensed'
        ? 'green'
        : rx.pharmacyStatus === 'on_hold'
          ? 'amber'
          : rx.pharmacyStatus === 'cancelled'
            ? 'red'
            : rx.pharmacyStatus === 'new' || rx.pharmacyStatus === 'in_progress' || justSent
              ? 'blue'
              : 'grey';
    return { tone, title: plain(copy.title), body: copy.body };
  };

  const medicineName = (item: PatientPrescriptionItem) => (
    <MedicationNameDisplay
      canonicalName={item.medication_name}
      localizedName={item.medication_name_ar}
      language={uiLang}
      variant="compact"
      primaryClassName="text-slate-900"
    />
  );

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        {/* Same title row as the loaded page, so nothing changes or pops in when the medicines arrive (review item 13). */}
        <div className={`${ui.pageHeaderGap} flex items-start justify-between gap-3 md:items-end md:gap-4`}>
          <div className="min-w-0">
            <h1 className={ui.pageTitle}>{t(appMode ? 'patient.prescriptions.titleMedicationsApp' : 'patient.prescriptions.titleMedications')}</h1>
            <p className={ui.pageSubtitle}>{t('patient.prescriptions.subtitleTrack')}</p>
          </div>
          {/* Phone app (Parnia's review #31): no Request refill while loading; the website keeps it. */}
          {appMode ? null : (
            <div className="flex shrink-0 items-center gap-2.5">
              <button type="button" onClick={handleRefillCta} className={ui.btnSmallSecondary}>
                <RefreshCw className="h-4 w-4" />
                {t('patientUi.meds.requestRefill')}
              </button>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <Skeleton className="h-28 w-full rounded-[20px]" />
          <Skeleton className="h-14 w-full rounded-[14px]" />
          <Skeleton className="h-40 w-full rounded-[20px]" />
        </div>
      </div>
    );
  }

  // ---------- Active medications ----------

  const renderMedicineCard = ({ item, prescription: rx }: ActiveLine) => {
    const open = expandedLineIds.has(item.id);
    const q = item.quantity;
    const daysRem = estimateDaysOfSupplyRemaining(q, item.frequency);
    const urgency = urgencyFromDaysRemaining(daysRem, q);
    const barPct = supplyBarPercent(daysRem, q, 30);
    const supplyBar = urgency === 'emerald' ? 'bg-[#059669]' : urgency === 'amber' ? 'bg-[#D97706]' : 'bg-[#DC2626]';
    const supplyText = urgency === 'emerald' ? 'text-[#047857]' : urgency === 'amber' ? 'text-[#B45309]' : 'text-[#B42318]';
    const supplyLabel =
      q == null
        ? t('patientUi.meds.supplyUnknown')
        : daysRem != null
          ? t('patient.prescriptions.daysEst', { days: digits(daysRem) })
          : `${digits(q)} ${t('patient.prescriptions.qtyUnit')}`;
    const slotCount = Math.max(1, estimateDosesPerDay(item.frequency) ?? 1);
    const slotNames = inferDoseSlots(item);
    const markedOrDispensed = item.is_dispensed || isFullyTaken(item.id, markableDosesPerDay(item.frequency));
    const ph = pharmacyState(rx);
    const pickedUp = rx.pharmacyStatus === 'picked_up' || pickedUpIds.has(rx.id);
    const detailLine =
      formatMedicationDetailLine(t, uiLang, {
        dosage: null,
        frequency: item.frequency,
        duration: item.duration,
        detail: '',
        emptyFallback: '',
      }) || t('patient.prescriptions.frequencyDosing');

    return (
      <article key={item.id} className={`${BOX} mb-3 p-4`} data-testid="medicine-card">
        <div className="flex flex-col gap-1.5 md:flex-row md:items-start md:justify-between md:gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold leading-snug text-slate-900">
              {formIcon(item.dosageForm)}
              {/* Name and dose stay one left-to-right piece, so Arabic still reads "Metformin 500 mg" (review item 24). */}
              <span dir="ltr">
                {medicineName(item)}
                {item.dosage ? (
                  <>
                    {' '}
                    <span className="text-[#B45309]">{item.dosage}</span>
                  </>
                ) : null}
              </span>
            </h3>
            <p className="mt-px text-sm text-slate-600">{detailLine}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-500 md:mt-2">
              <span
                aria-hidden="true"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] bg-gradient-to-br from-[#0A3558] via-[#0078A8] to-[#00B4CC] text-[11px] font-bold text-white"
              >
                {initialsOf(rx.doctorName)}
              </span>
              <b className="font-semibold text-slate-700">{rx.doctorName}</b>
              {rx.doctorSpecialty ? <span>· {specialtyLabel(t, uiLang, rx.doctorSpecialty)}</span> : null}
              <span className="basis-full ps-9 md:basis-auto md:ps-0">
                <span className="hidden md:inline">· </span>
                {t('patientUi.meds.prescribedOn', { date: formatDate(rx.prescribed_at) })}
              </span>
            </div>
          </div>
          <div className="shrink-0 self-start">
            <StatusPill tone={ph.tone}>{ph.title}</StatusPill>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-2.5 md:mt-3 md:pt-3">
          <div className="flex min-w-0 flex-[1_1_100%] items-center gap-2.5 md:flex-[1_1_auto] md:min-w-[200px]">
            <span className="text-[13px] font-medium text-slate-500">{t('patientUi.meds.supply')}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 md:max-w-[180px]">
              <i className={`block h-full rounded-full ${supplyBar}`} style={{ width: `${q == null ? 0 : barPct}%` }} />
            </span>
            <span className={`whitespace-nowrap text-[13px] font-semibold ${q == null ? 'text-slate-500' : supplyText}`}>
              {supplyLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={() => toggleExpanded(item.id)}
            aria-expanded={open}
            className={`${ui.link} inline-flex min-h-[32px] items-center gap-1 md:ms-auto`}
          >
            {open ? t('patient.prescriptions.collapse') : t('patientUi.meds.showDetails')}
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {open ? (
          <>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <div className="rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] p-3">
                <p className={`${MINI_LABEL} mb-1`}>{t('patient.prescriptions.dosingScheduleHeading')}</p>
                {Array.from({ length: Math.min(4, slotCount) }).map((_, index) => {
                  const slot = slotNames[index];
                  return (
                    <div
                      key={index}
                      className="flex items-center justify-between gap-2 border-b border-dashed border-slate-200 py-1.5 text-sm last:border-0"
                    >
                      <span className="min-w-0">
                        {slot
                          ? t('patientUi.meds.slotLabel', { n: digits(index + 1), slot: t(SLOT_SHORT_KEY[slot]) })
                          : t('patient.prescriptions.slotN', { n: digits(index + 1) })}
                      </span>
                      <StatusPill tone={markedOrDispensed ? 'green' : 'grey'} dot={false}>
                        {markedOrDispensed ? t('patient.prescriptions.pharmacyRecorded') : t('patient.prescriptions.scheduleTbd')}
                      </StatusPill>
                    </div>
                  );
                })}
                {item.instructions ? (
                  <p className="mt-1.5 text-[13px] text-slate-600" dir="auto">
                    {item.instructions}
                  </p>
                ) : null}
                <p className="mt-1 text-[13px] text-slate-500">{t('patient.prescriptions.timesPerDay', { n: digits(slotCount) })}</p>
                <p className="mt-1 text-[13px] text-slate-500">{t('patient.prescriptions.markedNote')}</p>
              </div>

              <div className="rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] p-3">
                <p className={`${MINI_LABEL} mb-1`}>{t('patient.prescriptions.refillStatusHeading')}</p>
                <div className={`text-lg font-bold leading-tight ${q == null ? 'text-slate-500' : supplyText}`}>
                  {q == null ? '—' : supplyLabel}
                </div>
                <p className="mt-1 text-[13px] text-slate-500">
                  {daysRem != null ? t('patient.prescriptions.daysEstHint') : t('patient.prescriptions.quantityOnPrescription')}
                </p>
                {q != null ? <p className="mt-1 text-[13px] text-slate-500">{t('patientUi.meds.quantityLine', { qty: digits(q) })}</p> : null}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <StatusPill tone={item.is_dispensed ? 'green' : 'amber'}>
                    {item.is_dispensed ? t('patient.prescriptions.dispensed') : t('patient.prescriptions.pendingItem')}
                  </StatusPill>
                  {isUrgentRefill(daysRem, q, 7) ? (
                    <StatusPill tone="red">{t('patient.prescriptions.reviewSupply')}</StatusPill>
                  ) : null}
                </div>
              </div>

              <div className="rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] p-3">
                <p className={`${MINI_LABEL} mb-1.5`}>{t('patient.prescriptions.rxStatus')}</p>
                <StatusPill tone={ph.tone}>{ph.title}</StatusPill>
                <p className="mt-1.5 text-[13px] text-slate-500">{ph.body}</p>
                {rx.pharmacyName ? (
                  <p className="mt-1.5 flex items-center gap-1 text-[13px] text-slate-600">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {t('patient.prescriptions.pharmacyAtName', { name: rx.pharmacyName })}
                  </p>
                ) : null}
                {rx.pharmacyStatus === 'not_sent' && pharmacySentId !== rx.id ? (
                  <button
                    type="button"
                    onClick={() => void handleOpenPharmacyModal(rx.id)}
                    className={`${mui.btnSmallPrimary} mt-2.5 w-full`}
                  >
                    <Send className="h-4 w-4" />
                    {t('patient.prescriptions.sendToPharmacy')}
                  </button>
                ) : null}
                {rx.pharmacyStatus === 'dispensed' && !pickedUpIds.has(rx.id) ? (
                  <button
                    type="button"
                    onClick={() => void handleMarkPickedUp(rx.id)}
                    className={`${mui.btnSmallPrimary} mt-2.5 w-full`}
                  >
                    <Check className="h-4 w-4" />
                    {t('patient.prescriptions.markPickedUp')}
                  </button>
                ) : null}
                {pickedUp ? (
                  <p className="mt-2 text-sm font-bold text-[#047857]">{t('patientUi.meds.pickedUpThanks')}</p>
                ) : (
                  // QA-626 (B-P01): the QR code the pharmacy scans.
                  <PrescriptionScanCode prescriptionId={rx.id} />
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={handleRefillCta} className={`${ui.btnSmallSecondary} max-sm:flex-1`}>
                <RefreshCw className="h-4 w-4" />
                {t('patient.prescriptions.refill')}
              </button>
              <button
                type="button"
                onClick={() => navigate(`/patient/messages?doctor=${rx.doctor_id}`)}
                className={`${ui.btnSmallSecondary} max-sm:flex-1`}
              >
                <MessageSquare className="h-4 w-4" />
                {t('patient.messages.messagePrescriber')}
              </button>
              {rx.pharmacyOrganizationId ? (
                <button
                  type="button"
                  onClick={() => void handleMessagePharmacy(rx.id)}
                  className={`${ui.btnSmallSecondary} max-sm:flex-1`}
                >
                  <MessageSquare className="h-4 w-4" />
                  {t('patient.prescriptions.messagePharmacy')}
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </article>
    );
  };

  const renderActiveTab = () => {
    if (activeLineItems.length === 0) {
      return (
        <EmptyBox
          icon="bottle"
          tone="amber"
          title={t('patientUi.meds.empty.active.title')}
          body={t('patientUi.meds.empty.active.body')}
        />
      );
    }
    return (
      <div>
        {activeLineItems.map((row) => renderMedicineCard(row))}
        {allergyRows && allergyRows.length > 0 ? (
          <Note tone="amber" icon={<AlertTriangle className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />}>
            {t('patient.prescriptions.allergyPrefix')}{' '}
            <b>
              {uiLang.startsWith('ar')
                ? allergyRows.map((a, i) => {
                    // Arabic: the typed allergen stays in <bdi> so its brackets keep their place, and the
                    // severity word uses the same Arabic words as My Health (English text is unchanged).
                    const sev = a.reaction && a.severity
                      ? a.severity === 'severe'
                        ? t('patient.records.severitySevere')
                        : a.severity === 'moderate'
                          ? t('patient.records.severityModerate')
                          : a.severity === 'mild'
                            ? t('patient.records.severityMild')
                            : a.severity
                      : '';
                    return (
                      <span key={`${a.allergen}-${i}`}>
                        {i > 0 ? ' · ' : null}
                        <bdi>{a.reaction ? `${a.allergen} (${a.reaction})` : a.allergen}</bdi>
                        {sev ? `، ${sev}` : null}
                      </span>
                    );
                  })
                : allergyRows
                    .map((a) =>
                      a.reaction ? `${a.allergen} (${a.reaction})${a.severity ? `, ${a.severity}` : ''}` : a.allergen
                    )
                    .join(' · ')}
            </b>{' '}
            <button
              type="button"
              onClick={() => navigate('/patient/records')}
              className="whitespace-nowrap font-bold text-[#0A6A96] hover:text-[#08587D]"
            >
              {plain(t('patient.prescriptions.allergyLink'))}
            </button>
          </Note>
        ) : null}
      </div>
    );
  };

  // ---------- Today's schedule ----------

  const renderScheduleTab = () => {
    if (activeLineItems.length === 0 || scheduleBlocks.length === 0) {
      return (
        <EmptyBox
          icon="sun"
          tone="amber"
          title={t('patientUi.meds.empty.schedule.title')}
          body={t('patientUi.meds.empty.schedule.body')}
        />
      );
    }
    const completion = totalMedsToday > 0 ? Math.round((takenMedsToday / totalMedsToday) * 100) : 0;

    return (
      <div>
        <div className={`${BOX} mb-3 flex items-center gap-3 p-4 md:gap-3.5`}>
          <LineMark name="check" tone="green" />
          <div className="min-w-0 flex-1">
            <b className={`block ${ui.itemTitle}`}>
              {t('patientUi.meds.scheduleProgress', {
                taken: digits(takenMedsToday),
                total: digits(totalMedsToday),
                percent: digits(completion),
              })}
            </b>
            <span className="text-sm text-slate-500">
              {todayLabel} ·{' '}
              {pendingMeds > 0
                ? t('patient.prescriptions.scheduleRemainingMeds', { count: digits(pendingMeds) })
                : t('patientUi.meds.allDoneToday')}
            </span>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
              <i
                className="block h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#059669] transition-all duration-500"
                style={{ width: `${completion}%` }}
              />
            </div>
          </div>
        </div>

        <div className="mb-1 flex flex-wrap gap-2">
          {scheduleSummaryBlocks.map((block) => (
            <StatusPill key={block.key} tone={block.status === 'pending' ? 'amber' : 'grey'}>
              {block.status === 'pending'
                ? t('patientUi.meds.blockPending', { time: clockParts(block.time).join(' ').trim(), count: digits(block.count) })
                : t('patientUi.meds.blockScheduled', { time: clockParts(block.time).join(' ').trim(), count: digits(block.count) })}
            </StatusPill>
          ))}
          <StatusPill tone="green">{t('patientUi.meds.overall', { percent: digits(completion) })}</StatusPill>
        </div>

        {scheduleBlocks.map((block) => (
          <div key={block.key}>
            <div className="mx-0.5 mb-2 mt-4 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-bold text-slate-500 after:order-1 after:h-px after:flex-1 after:bg-gradient-to-r after:from-slate-200 after:to-transparent md:flex-nowrap md:after:order-none">
              <span>{t(SLOT_SHORT_KEY[block.key])}</span>
              {block.noteKey ? (
                <span className="order-2 basis-full font-medium md:order-none md:basis-auto">
                  <span className="hidden md:inline">· </span>
                  {t(block.noteKey)}
                </span>
              ) : null}
            </div>
            <div className={`${BOX} divide-y divide-slate-100`}>
              {block.doses.map(({ row, doseIndex }) => {
                const isTaken = takenDoses(row.item.id).has(doseIndex + 1);
                const [clock, meridiem] = clockParts(block.time);
                return (
                  <div
                    key={`${row.item.id}-${doseIndex}`}
                    className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 py-3.5 md:grid-cols-[64px_minmax(0,1fr)_auto]"
                  >
                    <span className="text-base font-bold leading-tight text-slate-800" dir="ltr">
                      {clock}
                      <small className="block text-[13px] font-semibold text-slate-400">{meridiem}</small>
                    </span>
                    <span className="min-w-0">
                      <b className="text-base font-bold text-slate-900">
                        {medicineName(row.item)} {row.item.dosage ?? ''}
                      </b>
                      <span className="block text-[13px] text-slate-500">
                        {[
                          formatMedicationDetailLine(t, uiLang, {
                            dosage: null,
                            frequency: row.item.frequency,
                            duration: null,
                            detail: '',
                            emptyFallback: '',
                          }),
                          block.status === 'pending'
                            ? t('patient.prescriptions.scheduleNeedsConfirmation')
                            : t('patient.prescriptions.schedulePlanned'),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <span className="col-start-2 md:col-start-auto">
                      {isTaken ? (
                        <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[14px] bg-[#ECFDF5] px-3 text-sm font-semibold text-[#047857]">
                          <Check className="h-4 w-4" />
                          {t('patientUi.meds.takenToday')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleMarkScheduleTaken(row.item.id, doseIndex)}
                          className={goldUi.btnSmallPrimary}
                        >
                          {/* QA-586: each row is one dose, so it marks that dose only */}
                          {t('patient.prescriptions.markDoseTaken')}
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <Note className="mt-3">{t('patient.prescriptions.scheduleDataNote')}</Note>
      </div>
    );
  };

  // ---------- Reminders ----------

  const renderRemindersTab = () => {
    if (reminderRows.length === 0) {
      return (
        <EmptyBox
          icon="alarm"
          tone="amber"
          title={t('patientUi.meds.empty.reminders.title')}
          body={t('patientUi.meds.empty.reminders.body')}
        />
      );
    }

    const weeklyBars = weeklyDays.map((day) => ({
      key: day.date,
      label: new Intl.DateTimeFormat(resolveLocale(uiLang), { weekday: 'short', timeZone: 'UTC' }).format(
        new Date(`${day.date}T00:00:00Z`)
      ),
      percent: day.percent,
    }));

    return (
      <div>
        <div className={`${BOX} mb-3 flex items-center gap-3 p-4 md:gap-3.5`}>
          <LineMark name="trend" tone="amber" />
          <div className="min-w-0 flex-1">
            <b className={`block ${ui.itemTitle}`}>
              {t('patient.prescriptions.reminderMarkedTitle', { percent: digits(weeklyMarkedPercent) })}
            </b>
            <span className="text-sm text-slate-500">
              {t('patientUi.meds.reminderSummarySub', {
                configured: digits(reminderRows.length),
                active: digits(activeMedicationCount),
              })}
            </span>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
              <i
                className="block h-full rounded-full bg-gradient-to-r from-[#34D399] to-[#059669] transition-all duration-500"
                style={{ width: `${weeklyMarkedPercent}%` }}
              />
            </div>
          </div>
        </div>

        <div className={`${BOX} mb-3`}>
          <div className="flex flex-wrap items-center gap-3 px-4 pt-4">
            <h2 className={`${ui.sectionTitle} flex-1`}>{t('patient.prescriptions.activeReminders')}</h2>
            <button type="button" onClick={() => navigate('/patient/settings')} className={ui.btnSmallSecondary}>
              <Plus className="h-4 w-4" />
              {t('patientUi.meds.setNewReminder')}
            </button>
          </div>
          <div className="mt-2.5 divide-y divide-slate-100">
            {reminderRows.map((reminder) => {
              const isPaused = pausedReminderIds.has(reminder.id) || (dbReminders.get(reminder.id)?.isPaused ?? false);
              const isDeleted = deletedReminderIds.has(reminder.id);
              const time = dbReminders.get(reminder.id)?.time ?? reminder.time;
              const [clock, meridiem] = clockParts(time);

              if (isDeleted) {
                return undoReminderId === reminder.id ? (
                  <div key={reminder.id} className="flex items-center justify-between gap-2.5 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    <span>
                      {t('patientUi.meds.reminderDeletedLine', {
                        name: reminder.row.item.medication_name,
                        time: `${clock} ${meridiem}`.trim(),
                      })}
                    </span>
                    <button type="button" onClick={() => handleUndoDeleteReminder(reminder.id)} className={ui.link}>
                      {t('patient.prescriptions.reminderUndo')}
                    </button>
                  </div>
                ) : null;
              }

              const editing = editingReminderId === reminder.id;
              return (
                <div
                  key={reminder.id}
                  className="grid grid-cols-1 items-start gap-x-3.5 gap-y-1.5 px-4 py-3.5 md:grid-cols-[auto_minmax(0,1fr)_auto]"
                >
                  <span className={`min-w-[84px] leading-tight ${isPaused ? 'text-slate-400' : 'text-slate-800'}`}>
                    {editing ? (
                      <input
                        type="time"
                        value={toTimeInputValue(editingReminderTime)}
                        onChange={(event) => setEditingReminderTime(event.target.value)}
                        aria-label={t('patient.prescriptions.reminderEdit')}
                        className={`${ui.input} !w-auto !px-2.5`}
                      />
                    ) : (
                      <>
                        <span className="text-base font-bold" dir="ltr">
                          {clock} {meridiem}
                        </span>
                        <small className="ms-2 text-[13px] font-semibold text-slate-400 md:ms-0 md:block">
                          {t(SLOT_SHORT_KEY[reminder.slot])}
                        </small>
                      </>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <b className={`text-base font-bold ${isPaused ? 'text-slate-400' : 'text-slate-900'}`}>
                        {medicineName(reminder.row.item)} {reminder.row.item.dosage ?? ''}
                      </b>
                      <StatusPill tone={isPaused ? 'grey' : 'green'}>
                        {isPaused ? t('patientUi.meds.reminderPaused') : t('patientUi.meds.reminderActive')}
                      </StatusPill>
                    </span>
                    <span className="my-0.5 block text-[13px] text-slate-500">
                      “
                      {t('patient.prescriptions.reminderPreview', {
                        name: reminder.row.item.medication_name,
                        dose: reminder.row.item.dosage ?? t('patient.prescriptions.frequencyDosing'),
                        time: `${clock} ${meridiem}`.trim(),
                      })}
                      ”
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      <StatusPill tone="blue" dot={false}>
                        <Check className="h-3.5 w-3.5" />
                        {plain(t('patient.prescriptions.reminderAppOn'))}
                      </StatusPill>
                      <StatusPill tone="grey" dot={false}>
                        {t('patient.prescriptions.reminderSmsOff')}
                      </StatusPill>
                      <StatusPill tone="grey" dot={false}>
                        {t('patient.prescriptions.reminderWhatsAppOff')}
                      </StatusPill>
                    </span>
                  </span>
                  <span className="mt-1.5 flex flex-wrap gap-1.5 md:mt-0">
                    {editing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingReminderId(null)}
                          className={ui.btnSmallSecondary}
                        >
                          {t('patient.prescriptions.reminderTimeCancel')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveReminderTime(reminder.id)}
                          className={mui.btnSmallPrimary}
                        >
                          {t('patient.prescriptions.reminderTimeSave')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleEditReminder(reminder.id, toTimeInputValue(time))}
                          className={ui.btnSmallSecondary}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          {t('patient.prescriptions.reminderEdit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePauseReminder(reminder.id)}
                          className={ui.btnSmallSecondary}
                        >
                          {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                          {isPaused ? t('patient.prescriptions.reminderResume') : t('patient.prescriptions.reminderPause')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteReminder(reminder.id)}
                          className={ui.btnSmallSecondary}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t('patient.prescriptions.reminderDelete')}
                        </button>
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className={`${BOX} mb-3`}>
          <button
            type="button"
            onClick={() => setShowMissedDoseAnalysis((prev) => !prev)}
            aria-expanded={showMissedDoseAnalysis}
            className="flex w-full items-center gap-3 p-4 text-start"
          >
            <h2 className={`${ui.sectionTitle} flex-1`}>{t('patientUi.meds.markedAnalysisTitle')}</h2>
            <span className={`${ui.link} inline-flex items-center gap-1`}>
              {showMissedDoseAnalysis ? t('patientUi.meds.hide') : t('patientUi.meds.show')}
              <ChevronDown className={`h-4 w-4 transition-transform ${showMissedDoseAnalysis ? 'rotate-180' : ''}`} />
            </span>
          </button>
          {showMissedDoseAnalysis ? (
            <div className="px-4 pb-4">
              <div className="grid h-[120px] grid-cols-7 items-end gap-2">
                {weeklyBars.map((day) => (
                  <div key={day.key} className="flex h-full flex-col items-center justify-end gap-1.5">
                    <i
                      className={`block w-[70%] max-w-[34px] rounded-t-lg rounded-b ${
                        day.percent >= 99.5
                          ? 'bg-gradient-to-b from-[#34D399] to-[#059669]'
                          : day.percent > 0
                            ? 'bg-gradient-to-b from-[#FCD34D] to-[#D97706]'
                            : 'bg-slate-200'
                      }`}
                      style={{ height: `${Math.max(6, (day.percent / 100) * 90)}px` }}
                    />
                    <span className="text-[13px] font-semibold text-slate-500">{day.label}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
                {[
                  { key: 'statMarked', label: t('patient.prescriptions.statMarked'), value: digits(weeklyMarked) },
                  { key: 'statNotMarked', label: t('patient.prescriptions.statNotMarked'), value: digits(weeklySlots - weeklyMarked) },
                  { key: 'statFullDays', label: t('patient.prescriptions.statFullDays'), value: digits(fullyMarkedDays) },
                  { key: 'statRate', label: t('patient.prescriptions.statRate'), value: `${digits(weeklyMarkedPercent)}${localePercentSign(uiLang)}` },
                ].map((stat) => (
                  <div key={stat.key} className="rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] px-3 py-2.5">
                    <b className="block text-lg font-bold text-slate-900">{stat.value}</b>
                    <span className="text-[13px] text-slate-500">{stat.label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2.5 text-[13px] text-slate-500">{t('patient.prescriptions.markedNote')}</p>
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  // ---------- Past medications ----------

  const renderPastTab = () => {
    if (pastLineItems.length === 0) {
      return (
        <EmptyBox icon="history" tone="amber" title={t('patientUi.meds.empty.past.title')} body={t('patientUi.meds.empty.past.body')} />
      );
    }

    return (
      <div>
        <h3 className="sr-only">{t('patient.prescriptions.tabPast')}</h3>
        <p className="mx-0.5 mb-2.5 text-sm text-slate-500">{t('patientUi.meds.pastSubtitle')}</p>
        <div className={`${BOX} mb-3 divide-y divide-slate-100`}>
          {pastLineItems.map(({ item, prescription }) => (
            <div
              key={item.id}
              className="grid grid-cols-1 items-center gap-x-3 gap-y-2 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_auto]"
            >
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  <b className="text-base font-bold text-slate-900">
                    {formIcon(item.dosageForm)}
                    {medicineName(item)} {item.dosage ?? ''}
                  </b>
                  <StatusPill tone={prescription.status === 'completed' ? 'green' : 'grey'}>
                    {prescriptionStatusLabel(t, prescription.status)}
                  </StatusPill>
                </span>
                <span className="block text-[13px] text-slate-500">
                  {t('patientUi.meds.pastLine', {
                    date: formatDate(prescription.prescribed_at),
                    duration: item.duration
                      ? uiLang.startsWith('ar')
                        ? localizeMedicationDuration(t, item.duration)
                        : item.duration
                      : t('patient.prescriptions.durationNotRecorded'),
                    doctor: prescription.doctorName,
                  })}
                </span>
              </span>
              <button
                type="button"
                onClick={() => navigate(`/patient/messages?doctor=${prescription.doctor_id}`)}
                className={`${ui.btnSmallSecondary} justify-self-start`}
              >
                <RefreshCw className="h-4 w-4" />
                {t('patient.prescriptions.requestAgain')}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // ---------- Costs and coverage ----------

  const renderCostsTab = () => {
    const planName = primaryInsurance?.planName ?? t('patient.prescriptions.coverageNoPlan');
    const coveredPercent = insuranceCoveragePercent ?? 0;
    const patientPercent = insuranceCoPayPercent ?? 0;
    const hasCoverage = Boolean(primaryInsurance);
    const circumference = 2 * Math.PI * 46;
    const coveredText = hasCoverage
      ? t('patient.prescriptions.costCoveragePercent', { percent: digits(Math.round(coveredPercent)) })
      : t('patient.prescriptions.costNotPriced');
    const shareText = hasCoverage
      ? t('patient.prescriptions.costCoveragePercent', { percent: digits(Math.round(patientPercent)) })
      : t('patient.prescriptions.costNotPriced');

    return (
      <div>
        <div className={`${BOX} mb-3 grid gap-4 p-4 md:grid-cols-2`}>
          <div>
            <p className={MINI_LABEL}>{t('patient.prescriptions.costMonthlyTitle')}</p>
            <div className="mb-0.5 mt-1.5 text-[22px] font-extrabold leading-tight tracking-[-0.01em] text-slate-900">
              {hasCoverage && insuranceCoPayPercent != null
                ? `${digits(Math.round(insuranceCoPayPercent))}${localePercentSign(uiLang)}`
                : t('patient.prescriptions.kpiCostPlaceholder')}
            </div>
            <p className="mb-3 text-sm text-slate-500">
              {hasCoverage
                ? t('patient.prescriptions.costMonthlySubWithPlan', { name: planName })
                : t('patient.prescriptions.costMonthlySubNoPlan')}
            </p>
            <div className="flex justify-between gap-2.5 border-t border-slate-100 py-2 text-sm">
              <span className="text-slate-500">{t('patientUi.meds.costWithoutInsurance')}</span>
              <b className="font-bold text-slate-900">{t('patient.prescriptions.costNotPriced')}</b>
            </div>
            <div className="flex justify-between gap-2.5 border-t border-slate-100 py-2 text-sm">
              <span className="text-slate-500">{t('patientUi.meds.costCoverageRule')}</span>
              <b className="font-bold text-[#0A6A96]">
                {hasCoverage ? `${coveredText} ${t('patient.prescriptions.costPlanApplies')}` : coveredText}
              </b>
            </div>
            {!hasCoverage ? (
              <button type="button" onClick={() => navigate('/patient/insurance')} className={`${ui.link} mt-2 inline-flex items-center gap-1`}>
                {t('patientUi.meds.linkInsurance')}
              </button>
            ) : null}
          </div>
          <div>
            <p className={MINI_LABEL}>{t('patient.prescriptions.coverageBreakdown')}</p>
            <div className="mt-2 flex items-center gap-3 md:gap-4">
              <svg viewBox="0 0 120 120" className="h-[104px] w-[104px] shrink-0 md:h-32 md:w-32" aria-hidden="true">
                <circle cx="60" cy="60" r="46" fill="none" stroke="#EEF2F6" strokeWidth="16" />
                {hasCoverage ? (
                  <>
                    <circle
                      cx="60"
                      cy="60"
                      r="46"
                      fill="none"
                      stroke="#1D4ED8"
                      strokeWidth="16"
                      strokeDasharray={`${(coveredPercent / 100) * circumference} ${circumference}`}
                      transform="rotate(-90 60 60)"
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="46"
                      fill="none"
                      stroke="#D97706"
                      strokeWidth="16"
                      strokeDasharray={`${(patientPercent / 100) * circumference} ${circumference}`}
                      strokeDashoffset={-(coveredPercent / 100) * circumference}
                      transform="rotate(-90 60 60)"
                    />
                  </>
                ) : null}
                <text x="60" y="58" textAnchor="middle" fontSize="20" fontWeight="800" fill="#0F172A">
                  {hasCoverage ? `${digits(Math.round(patientPercent))}${localePercentSign(uiLang)}` : t('patient.prescriptions.kpiCostPlaceholder')}
                </text>
                <text x="60" y="76" textAnchor="middle" fontSize="11" fill="#64748B">
                  {t('patient.prescriptions.yourShare')}
                </text>
              </svg>
              <div className="grid min-w-0 flex-1 gap-2">
                <div className="flex items-center gap-2 rounded-xl border border-[#EEF2F6] bg-[#FAFBFC] px-2.5 py-2 text-sm leading-snug">
                  <i className={`h-2.5 w-2.5 shrink-0 rounded-full ${hasCoverage ? 'bg-[#1D4ED8]' : 'bg-slate-300'}`} />
                  <span className="min-w-0 flex-1">
                    {hasCoverage ? t('patientUi.meds.planCovers', { name: planName }) : planName}
                  </span>
                  <b>{digits(Math.round(coveredPercent))}{localePercentSign(uiLang)}</b>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-[#EEF2F6] bg-[#FAFBFC] px-2.5 py-2 text-sm leading-snug">
                  <i className={`h-2.5 w-2.5 shrink-0 rounded-full ${hasCoverage ? 'bg-[#D97706]' : 'bg-slate-300'}`} />
                  <span className="min-w-0 flex-1">{t('patient.prescriptions.youPay')}</span>
                  <b>{digits(Math.round(patientPercent))}{localePercentSign(uiLang)}</b>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className={`${BOX} mb-3`}>
          <h2 className={`${ui.sectionTitle} px-4 pt-4`}>{t('patient.prescriptions.coverageTableTitle')}</h2>
          <div className="px-4 pb-4 pt-3">
            {activeLineItems.length === 0 ? (
              <p className="py-3 text-center text-sm text-slate-500">{t('patientUi.meds.noMedsToPrice')}</p>
            ) : (
              <>
                {/* Phone: one small stacked row per medicine so nothing is cut off. */}
                <div className="divide-y divide-slate-100 md:hidden">
                  {activeLineItems.map(({ item }) => (
                    <div key={item.id} className="grid grid-cols-2 gap-x-2.5 gap-y-1 py-2.5 text-[13px]">
                      <b className="col-span-2 text-base font-bold text-slate-900">
                        {medicineName(item)} {item.dosage ?? ''}
                      </b>
                      <span>
                        <span className="text-slate-500">{t('patient.prescriptions.coverageFullPrice')}: </span>
                        {t('patient.prescriptions.costNotPriced')}
                      </span>
                      <span>
                        <span className="text-slate-500">{t('patient.prescriptions.coveragePlanCovers')}: </span>
                        {coveredText}
                      </span>
                      <span>
                        <span className="text-slate-500">{t('patient.prescriptions.coverageYouPay')}: </span>
                        <b>{shareText}</b>
                      </span>
                      <span className="col-span-2">
                        <StatusPill tone={hasCoverage ? 'blue' : 'amber'} dot={false}>
                          {hasCoverage
                            ? t('patient.prescriptions.coveragePlanRule', { name: planName })
                            : t('patient.prescriptions.coveragePlanMissing')}
                        </StatusPill>
                      </span>
                    </div>
                  ))}
                </div>
                <table className="hidden w-full border-collapse text-sm md:table">
                  <thead>
                    <tr className="text-start text-[13px] font-bold text-slate-500">
                      <th className="rounded-s-[10px] bg-slate-50 px-3 py-2.5 text-start">{t('patient.prescriptions.coverageMedication')}</th>
                      <th className="bg-slate-50 px-3 py-2.5 text-start">{t('patient.prescriptions.coverageFullPrice')}</th>
                      <th className="bg-slate-50 px-3 py-2.5 text-start">{t('patient.prescriptions.coveragePlanCovers')}</th>
                      <th className="bg-slate-50 px-3 py-2.5 text-start">{t('patient.prescriptions.coverageYouPay')}</th>
                      <th className="rounded-e-[10px] bg-slate-50 px-3 py-2.5 text-start">{t('patient.prescriptions.coverageType')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeLineItems.map(({ item }) => (
                      <tr key={item.id}>
                        <td className="p-3">
                          <b className="font-bold text-slate-900">
                            {medicineName(item)} {item.dosage ?? ''}
                          </b>
                        </td>
                        <td className="p-3">{t('patient.prescriptions.costNotPriced')}</td>
                        <td className="p-3">{coveredText}</td>
                        <td className="p-3">
                          <b>{shareText}</b>
                        </td>
                        <td className="p-3">
                          <StatusPill tone={hasCoverage ? 'blue' : 'amber'} dot={false}>
                            {hasCoverage
                              ? t('patient.prescriptions.coveragePlanRule', { name: planName })
                              : t('patient.prescriptions.coveragePlanMissing')}
                          </StatusPill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="mt-2.5 text-[13px] text-slate-500">{t('patient.prescriptions.coverageNote')}</p>
          </div>
        </div>

        <div className={`${BOX} mb-3`}>
          <div className="flex items-center gap-3 px-4 pt-4">
            <LineMark name="wallet" tone="navy" />
            <h2 className={`${ui.sectionTitle}`}>{t('patient.prescriptions.annualProjection')}</h2>
          </div>
          <div className="grid gap-2.5 p-4 md:grid-cols-3">
            {[
              {
                key: 'without',
                label: t('patient.prescriptions.withoutInsurance'),
                value: t('patient.prescriptions.costNotPriced'),
                hint: t('patient.prescriptions.perYear'),
                accent: false,
              },
              {
                key: 'with',
                label: t('patient.prescriptions.withPlan', { name: planName }),
                value: hasCoverage ? `${digits(Math.round(patientPercent))}${localePercentSign(uiLang)}` : t('patient.prescriptions.costNotPriced'),
                hint: t('patient.prescriptions.coPayEstimate'),
                accent: true,
              },
              {
                key: 'benefit',
                label: t('patient.prescriptions.planBenefit'),
                value: primaryInsurance?.annualLimit
                  ? `AED ${formatLocaleGrouped(primaryInsurance.annualLimit, uiLang)}`
                  : t('patient.prescriptions.costNotPriced'),
                hint: t('patient.prescriptions.annualLimit'),
                accent: false,
              },
            ].map((cell) => (
              <div key={cell.key} className="rounded-[14px] border border-[#EEF2F6] bg-[#FAFBFC] px-3.5 py-3">
                <small className="text-[13px] font-semibold text-slate-500">{cell.label}</small>
                <b className={`my-0.5 block text-[22px] font-bold ${cell.accent ? 'text-[#0A6A96]' : 'text-slate-900'}`}>
                  {cell.value}
                </b>
                <span className="text-[13px] text-slate-500">{cell.hint}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // ---------- Page ----------

  const tabs = [
    { id: 'active' as const, label: t('patient.prescriptions.tabActive'), count: activeMedicationCount },
    { id: 'schedule' as const, label: t('patient.prescriptions.tabSchedule') },
    { id: 'reminders' as const, label: t('patient.prescriptions.tabReminders') },
    { id: 'past' as const, label: t('patient.prescriptions.tabPast'), count: pastPlanCount },
    { id: 'costs' as const, label: t('patient.prescriptions.tabCosts') },
  ];

  const refillName = firstLowSupplyLine
    ? (firstLowSupplyLine.item.medication_name.split(/\s+/)[0] ?? firstLowSupplyLine.item.medication_name)
    : '';

  const closeAddModal = () => {
    setShowAddModal(false);
    setAddMedFailed(false);
  };
  const closePharmacyModal = () => {
    setPharmacyModalPrescriptionId(null);
    setPharmacyError(null);
  };

  return (
    <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
      {error ? (
        <div className="mb-4 rounded-[14px] border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <p>{t('patient.prescriptions.loadError')}</p>
          <button type="button" onClick={() => void refetch()} className="mt-2 font-semibold text-red-800 underline">
            {t('shared.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      ) : null}

      {actionError || medicationLogError ? (
        <div className="mb-4 rounded-[14px] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
          {actionError ?? t('patient.prescriptions.medicationLogsLoadError')}
        </div>
      ) : null}

      {/* Title row: on a phone Request Refill sits next to the title and the taken-today pill is hidden (the Taken Today box shows the same numbers). */}
      <div className={`${ui.pageHeaderGap} flex items-start justify-between gap-3 md:items-end md:gap-4`}>
        <div className="min-w-0">
          <h1 className={ui.pageTitle}>{t(appMode ? 'patient.prescriptions.titleMedicationsApp' : 'patient.prescriptions.titleMedications')}</h1>
          <p className={ui.pageSubtitle}>{t('patient.prescriptions.subtitleTrack')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className="hidden min-h-[40px] items-center gap-2.5 rounded-[14px] border border-slate-200 bg-white pe-3.5 ps-2 text-sm font-semibold text-slate-800 shadow-[0_2px_4px_-2px_rgba(15,23,42,0.12)] transition hover:bg-slate-50 md:inline-flex"
          >
            <svg viewBox="0 0 26 26" className="h-[26px] w-[26px] shrink-0" aria-hidden="true">
              <circle cx="13" cy="13" r="10" fill="none" stroke="#E2E8F0" strokeWidth="3.5" />
              <circle
                cx="13"
                cy="13"
                r="10"
                fill="none"
                stroke="#059669"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={`${(todayProgress / 100) * 2 * Math.PI * 10} ${2 * Math.PI * 10}`}
                transform="rotate(-90 13 13)"
              />
            </svg>
            <span>
              {t('patient.prescriptions.medsTakenPill', { taken: digits(takenMedsToday), total: digits(totalMedsToday) })}
            </span>
          </button>
          {/* Parnia's review #31 (phone app): Request refill shows once there is a prescription to refill */}
          {!appMode || prescriptions.length > 0 ? (
            <button
              type="button"
              onClick={handleRefillCta}
              className={ui.btnSmallSecondary}
            >
              <RefreshCw className="h-4 w-4" />
              {t('patientUi.meds.requestRefill')}
            </button>
          ) : null}
        </div>
      </div>

      <StatStrip tone="amber">
        <StatCell
          icon="bottle"
          tone="amber"
          value={digits(activeMedicationCount)}
          empty={activeMedicationCount === 0}
          label={t('patient.prescriptions.kpiActiveMeds')}
          sub={t('patient.prescriptions.kpiForCarePlans', { count: activePlanCount })}
          subTone="link"
          onClick={() => setActiveTab('active')}
        />
        <StatCell
          icon="check"
          tone="amber"
          value={`${digits(takenMedsToday)}/${digits(totalMedsToday)}`}
          empty={totalMedsToday === 0}
          label={t('patient.prescriptions.kpiTakenToday')}
          sub={
            pendingMeds > 0
              ? t('patient.prescriptions.medsNotMarked', { count: digits(pendingMeds) })
              : totalMedsToday === 0
                ? t('patientUi.meds.noDosesToday')
                : t('patient.prescriptions.allMedsMarked')
          }
          subTone={pendingMeds > 0 ? 'amber' : totalMedsToday === 0 ? 'muted' : 'green'}
          bar={todayProgress}
          onClick={() => setActiveTab('schedule')}
        />
        <StatCell
          icon="trend"
          tone="amber"
          value={`${digits(weeklyMarkedPercent)}${localePercentSign(uiLang)}`}
          empty={weeklyMarkedPercent === 0}
          label={t('patient.prescriptions.kpiMarkedWeek')}
          sub={t('patient.prescriptions.kpiMarkedWeekSub')}
          onClick={() => setActiveTab('reminders')}
        />
        <StatCell
          icon="refresh"
          tone="amber"
          value={digits(refillsDueCount)}
          empty={refillsDueCount === 0}
          label={t('patient.prescriptions.kpiRefillSoon')}
          sub={
            // Name a medicine only when a refill is actually due; with 0 due, say so plainly.
            refillsDueCount > 0 && firstLowSupplyLine
              ? firstLowSupplyLine.days != null
                ? t('patientUi.meds.refillSubDays', { name: refillName, days: digits(firstLowSupplyLine.days) })
                : t('patientUi.meds.refillSub', {
                    name: refillName,
                    qty: firstLowSupplyLine.item.quantity == null ? '—' : digits(firstLowSupplyLine.item.quantity),
                  })
              : t('patient.prescriptions.kpiRefillNone')
          }
          subTone={refillsDueCount > 0 ? 'amber' : firstLowSupplyLine || activeLineItems.length === 0 ? 'muted' : 'green'}
          onClick={() => setActiveTab('active')}
        />
        <StatCell
          icon="wallet"
          tone="amber"
          value={
            insuranceLoading ? (
              <span className="inline-block h-6 w-14 animate-pulse rounded bg-slate-200 align-middle" />
            ) : primaryInsurance && primaryInsurance.coPayPercent != null ? (
              `${digits(Math.round(primaryInsurance.coPayPercent))}${localePercentSign(uiLang)}`
            ) : (
              t('patient.prescriptions.kpiCostPlaceholder')
            )
          }
          label={
            primaryInsurance && primaryInsurance.coPayPercent != null
              ? t('patient.prescriptions.kpiCoPay')
              : t('patient.prescriptions.kpiMonthlyCost')
          }
          sub={
            insuranceLoading
              ? undefined
              : primaryInsurance
                ? t('patient.prescriptions.kpiAfterPlan', { name: primaryInsurance.planName })
                : t('patient.prescriptions.kpiCostHint')
          }
          subTone={primaryInsurance ? 'muted' : 'link'}
          extra={
            !insuranceLoading && primaryInsurance?.annualLimit != null && primaryInsurance.annualLimit > 0 ? (
              <span className="text-[13px] leading-snug text-slate-500">
                {t('patient.prescriptions.kpiAnnualUsage', {
                  used: formatLocaleGrouped(primaryInsurance.annualLimitUsed ?? 0, uiLang),
                  limit: formatLocaleGrouped(primaryInsurance.annualLimit, uiLang),
                })}
              </span>
            ) : null
          }
          // rezhina 12-11: opens Costs & coverage, like the other boxes open their tabs
          onClick={() => setActiveTab('costs')}
        />
      </StatStrip>

      <SectionTabs
        tabs={tabs}
        active={activeTab}
        onChange={setActiveTab}
        label={t('patientUi.meds.tabsLabel')}
        formatCount={digits}
        moreLabel={t('patientUi.sections.moreTabs')}
        earlierLabel={t('patientUi.sections.earlierTabs')}
      />

      <div role="tabpanel">
        {activeTab === 'active' ? renderActiveTab() : null}
        {activeTab === 'schedule' ? renderScheduleTab() : null}
        {activeTab === 'reminders' ? renderRemindersTab() : null}
        {activeTab === 'past' ? renderPastTab() : null}
        {activeTab === 'costs' ? renderCostsTab() : null}
      </div>

      <section className={BOX} aria-labelledby="reported-medications-title">
        {/* On a phone the Add button sits centred under the title, above the list or empty message (rezhina 2026-12-02). */}
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 pt-4 md:flex md:items-center md:gap-3">
          <LineMark name="bottle" tone="amber" className="mt-[2px] md:mt-0" />
          <div className="min-w-0 md:flex-1">
            <h2 id="reported-medications-title" className={`${ui.sectionTitle}`}>
              {t('patient.prescriptions.reportedTitle')}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">{plain(t('patient.prescriptions.reportedSubtitle').replace(' — ', i18n.language.startsWith('ar') ? '، ' : ', '))}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className={`${goldUi.btnSmallPrimary} col-span-2 mt-2 justify-self-center md:mt-0`}
          >
            <Plus className="h-4 w-4" />
            {t('patient.prescriptions.reportedAdd')}
          </button>
        </div>

        {reportedDeleteFailed ? (
          <div className="mx-4 mt-3 rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {t('patient.prescriptions.reportedDeleteError')}
          </div>
        ) : null}
        <div className="mt-2 divide-y divide-slate-100">
          {loadingReportedMeds ? (
            <div className="px-4 py-4 text-sm text-slate-400">{t('patient.prescriptions.reportedLoading')}</div>
          ) : reportedLoadFailed ? (
            <div className="mx-4 mb-4 mt-2 rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
              <p>{t('patient.prescriptions.reportedLoadError')}</p>
              <button
                type="button"
                onClick={() => setReportedReloadKey((key) => key + 1)}
                className="mt-2 font-semibold text-red-800 underline"
              >
                {t('patientUi.tryAgain')}
              </button>
            </div>
          ) : reportedMeds.length === 0 ? (
            <div className="px-4 pb-5 pt-4 text-center md:pb-7 md:pt-6">
              <b className={`block ${ui.itemTitle}`}>{t('patient.prescriptions.reportedEmptyTitle')}</b>
              <p className="mx-auto mt-2 max-w-[560px] text-sm leading-normal text-slate-500 [text-wrap:balance]">{t('patient.prescriptions.reportedEmptyBody')}</p>
            </div>
          ) : (
            reportedMeds.map((med) => {
              const change = medicationChangeByMedId.get(med.id);
              return (
                <div key={med.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                  <span className="min-w-0">
                    <b className="text-base font-bold text-slate-900" dir="auto">
                      {formIcon(null)}
                      {med.medication_name}
                      {med.dosage ? ` ${med.dosage}` : ''}
                    </b>
                    {/* The patient types these in either language; dir="auto" keeps "1000 IU" in order in the Arabic layout. */}
                    <span dir="auto" className="mb-1 mt-px block text-[13px] text-slate-500">
                      {[med.frequency, med.duration, med.instructions].filter(Boolean).join(' · ') ||
                        t('patient.prescriptions.reportedNoDetails')}
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {change ? (
                        <span data-testid="medication-change-status" className="inline-flex">
                          <StatusPill tone={change.status === 'approved' ? 'green' : change.status === 'rejected' ? 'red' : 'amber'}>
                            {change.status === 'approved'
                              ? t('medicationChanges.patient.approved')
                              : change.status === 'rejected'
                                ? t('medicationChanges.patient.rejected')
                                : t('medicationChanges.patient.waiting')}
                          </StatusPill>
                        </span>
                      ) : (
                        <StatusPill tone={med.review_status === 'reviewed' ? 'green' : 'amber'}>
                          {med.review_status === 'reviewed'
                            ? t('patient.prescriptions.reportedReviewed')
                            : t('patient.prescriptions.reportedPendingReview')}
                        </StatusPill>
                      )}
                      {med.is_current ? (
                        <StatusPill tone="blue" dot={false}>
                          {t('patient.prescriptions.reportedCurrentlyTaking')}
                        </StatusPill>
                      ) : null}
                    </span>
                    {change?.status === 'rejected' && change.decision_note ? (
                      <span dir="auto" className="mt-1 block text-[13px] text-[#B42318]">
                        {t('medicationChanges.patient.doctorNote', { note: change.decision_note })}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMedication(med.id)}
                    disabled={deletingMedId === med.id}
                    aria-label={t('patient.prescriptions.reportedDelete')}
                    className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-red-200 hover:bg-red-50 hover:text-[#B42318] disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
        {pendingStops.length > 0 ? (
          <div className="border-t border-slate-100 px-4 py-3.5" data-testid="pending-medication-stops">
            <p className={MINI_LABEL}>{t('medicationChanges.patient.pendingStopsTitle')}</p>
            <ul className="mt-2 space-y-1">
              {pendingStops.map((change) => (
                <li key={change.id} dir="auto" className="text-sm text-[#B45309]">
                  {t('medicationChanges.patient.stopWaiting', { name: change.medication_name })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="h-1" />
      </section>

      {/* Where the data comes from: a quiet footnote at the very bottom of the page. */}
      <p className="mx-1 mt-3.5 flex items-start justify-center gap-1.5 text-center text-[13px] text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        <span>{t('patient.prescriptions.footerNoteData')}</span>
      </p>

      {/* QA-104: sheets are portalled to the top of the page, so an animated section can't trap them. */}
      {pharmacyModalPrescriptionId ? (
        <BottomSheet
          title={t('patient.prescriptions.pharmacyAssignTitle')}
          onClose={closePharmacyModal}
          footer={
            <button type="button" onClick={closePharmacyModal} className={`${ui.btnSecondary} w-full`}>
              {t('patient.prescriptions.pharmacyAssignCancel')}
            </button>
          }
        >
          <p className="mb-2 text-sm text-slate-500">{t('patient.prescriptions.pharmacyAssignSubtitle')}</p>
          {pharmacyError ? (
            <div className="mb-3 rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{pharmacyError}</div>
          ) : null}
          {loadingPharmacies ? (
            <div className="py-8 text-center text-sm text-slate-400">{t('patient.prescriptions.pharmacyAssignLoading')}</div>
          ) : pharmacyList.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400">{t('patient.prescriptions.pharmacyAssignEmpty')}</div>
          ) : (
            <div className="divide-y divide-slate-100 pb-2">
              {pharmacyList.map((pharmacy) => (
                <div key={pharmacy.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <b className="block text-base font-bold text-slate-900">{pharmacy.name}</b>
                    <span className="text-[13px] text-slate-500">
                      {pharmacy.city
                        ? t('patient.prescriptions.pharmacyCityCountry', { city: pharmacy.city })
                        : t('patient.prescriptions.pharmacyCountry')}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={sendingToPharmacy}
                    onClick={() => void handleSelectPharmacy(pharmacy.id)}
                    className={ui.btnSmallSecondary}
                  >
                    {sendingToPharmacy
                      ? t('patient.prescriptions.pharmacyAssignSending')
                      : t('patient.prescriptions.pharmacyAssignSelect')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </BottomSheet>
      ) : null}

      {showAddModal ? (
        <BottomSheet
          title={t('patient.prescriptions.reportedAdd')}
          onClose={closeAddModal}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={closeAddModal} className={ui.btnSecondary}>
                {t('patient.prescriptions.reportedCancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleAddMedication()}
                disabled={savingMed || !newMed.medication_name.trim()}
                className={goldUi.btnPrimary}
              >
                {savingMed ? t('patient.prescriptions.reportedSaving') : t('patient.prescriptions.reportedAdd')}
              </button>
            </div>
          }
        >
          <div className="grid gap-3 pb-3">
            {addMedFailed ? (
              <div className="rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
                {t('patient.prescriptions.reportedAddError')}
              </div>
            ) : null}
            <label className="grid gap-1.5 text-sm font-semibold text-slate-800">
              <span>
                {t('patient.prescriptions.reportedFieldName')} <em className="not-italic text-[#B42318]">*</em>
              </span>
              <input
                type="text"
                value={newMed.medication_name}
                onChange={(e) => setNewMed((prev) => ({ ...prev, medication_name: e.target.value }))}
                placeholder={t('patient.prescriptions.reportedPlaceholderName')}
                className={ui.input}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1.5 text-sm font-semibold text-slate-800">
                {t('patient.prescriptions.reportedFieldDosage')}
                <input
                  type="text"
                  value={newMed.dosage}
                  onChange={(e) => setNewMed((prev) => ({ ...prev, dosage: e.target.value }))}
                  placeholder={t('patient.prescriptions.reportedPlaceholderDosage')}
                  className={ui.input}
                />
              </label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-800">
                {t('patient.prescriptions.reportedFieldFrequency')}
                <input
                  type="text"
                  value={newMed.frequency}
                  onChange={(e) => setNewMed((prev) => ({ ...prev, frequency: e.target.value }))}
                  placeholder={t('patient.prescriptions.reportedPlaceholderFrequency')}
                  className={ui.input}
                />
              </label>
            </div>
            <label className="grid gap-1.5 text-sm font-semibold text-slate-800">
              {t('patient.prescriptions.reportedFieldDuration')}
              <input
                type="text"
                value={newMed.duration}
                onChange={(e) => setNewMed((prev) => ({ ...prev, duration: e.target.value }))}
                placeholder={t('patient.prescriptions.reportedPlaceholderDuration')}
                className={ui.input}
              />
            </label>
            <label className="grid gap-1.5 text-sm font-semibold text-slate-800">
              {t('patient.prescriptions.reportedFieldInstructions')}
              <textarea
                value={newMed.instructions}
                onChange={(e) => setNewMed((prev) => ({ ...prev, instructions: e.target.value }))}
                placeholder={t('patient.prescriptions.reportedPlaceholderInstructions')}
                rows={2}
                className={ui.textarea}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800">
              <input
                type="checkbox"
                checked={newMed.is_current}
                onChange={(e) => setNewMed((prev) => ({ ...prev, is_current: e.target.checked }))}
                className="h-5 w-5 rounded border-slate-300 accent-[#0078A8]"
              />
              {t('patient.prescriptions.reportedCurrentCheckbox')}
            </label>
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
};
