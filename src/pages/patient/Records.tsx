import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check, ChevronRight, Info, Plus, Stethoscope, Syringe, Trash2 } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { PathIcon } from '../../components/patient-ui/PathIcon';
import { BOX, EmptyBox } from '../../components/patient-ui/SectionParts';
import { glideTo, stripSurface } from '../../components/patient-ui/section-helpers';
import { ui, type StatusTone } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { usePatientRecords } from '../../hooks';
import { useIsPhone } from '../../hooks/use-is-phone';
import { useAuth } from '../../lib/auth-context';
import { dateTimeFormatWithNumerals, formatLocaleDigits, resolveLocale } from '../../lib/i18n-ui';
import { PATIENT_RECORD_FIELD_LIMITS } from '../../lib/patient-records';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { supabase } from '../../lib/supabase';
import type { AllergySeverity, ConditionStatus } from '../../types';
import { useAppLook } from '../../lib/app-look';
import { WhoopSection } from '../../components/patient-ui/WhoopSection';

type RecordCategoryFilter = 'all' | 'condition' | 'allergy' | 'vaccination';
type RecordCategory = Exclude<RecordCategoryFilter, 'all'>;

interface RecordEntry {
  id: string;
  category: RecordCategory;
  title: string;
  subtitle: string | null;
  description: string | null;
  statusLabel: string;
  displayStatus: string;
  sortValue: string | null;
  dateLabel: string | null;
  metadata: string[];
  searchText: string;
}

interface ConditionFormState {
  conditionName: string;
  icdCode: string;
  diagnosedDate: string;
  status: ConditionStatus;
  notes: string;
}

interface AllergyFormState {
  allergen: string;
  severity: AllergySeverity;
  reaction: string;
  confirmedByDoctor: boolean;
}

interface VaccinationFormState {
  vaccineName: string;
  doseNumber: string;
  administeredDate: string;
  administeredBy: string;
  nextDoseDue: string;
}

const initialConditionForm: ConditionFormState = {
  conditionName: '',
  icdCode: '',
  diagnosedDate: '',
  status: 'active',
  notes: '',
};

const initialAllergyForm: AllergyFormState = {
  allergen: '',
  severity: 'mild',
  reaction: '',
  confirmedByDoctor: false,
};

const initialVaccinationForm: VaccinationFormState = {
  vaccineName: '',
  doseNumber: '',
  administeredDate: '',
  administeredBy: '',
  nextDoseDue: '',
};

const formatDate = (value: string | null | undefined, language: string) => {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toLocaleDateString(
    resolveLocale(language),
    dateTimeFormatWithNumerals(language, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  );
};

/** Status colours are for status only (approved demo v16): green = fine, amber = needs attention, red = severe, soft blue = active / dose. */
const statusTone = (category: RecordCategory, statusLabel: string): StatusTone => {
  if (category === 'allergy') {
    if (statusLabel === 'severe') return 'red';
    if (statusLabel === 'moderate') return 'amber';
    return 'green';
  }
  if (category === 'vaccination') return 'blue';
  if (statusLabel === 'chronic') return 'amber';
  if (statusLabel === 'resolved') return 'green';
  return 'blue';
};

/**
 * Type colours "by meaning" (rezhina, round 12 pick A): only the small icons are coloured.
 * Conditions ocean blue, allergies rose, vaccinations green. None repeats a side-menu icon.
 */
const TYPE_LOOK: Record<RecordCategory, { icon: string; tile: string }> = {
  condition: { icon: 'text-[#0A6A96]', tile: 'bg-[#E8F4FA]' },
  allergy: { icon: 'text-[#E11D48]', tile: 'bg-[#FFF1F3]' },
  vaccination: { icon: 'text-[#059669]', tile: 'bg-[#ECFDF5]' },
};

const TypeIcon = ({ category, className = '' }: { category: RecordCategory; className?: string }) => {
  const cls = `shrink-0 ${TYPE_LOOK[category].icon} ${className}`;
  if (category === 'condition') return <Stethoscope aria-hidden="true" className={cls} />;
  if (category === 'allergy') return <AlertCircle aria-hidden="true" className={cls} />;
  return <Syringe aria-hidden="true" className={cls} />;
};

/** Form fields: same height and edge everywhere; 16px text so iPhone does not zoom in. */
const FIELD = ui.input;
const FIELD_LABEL = ui.fieldLabel;
const OPTIONAL = 'text-[13px] font-normal text-slate-400';

/**
 * Text of the type names (Conditions, Allergies, Vaccinations) and of "Total entries" in the At a glance box.
 * Kept in one place: rezhina is still choosing this size (demo thread, 4 Dec).
 */
const GLANCE_LABEL = 'text-sm font-semibold text-slate-900';

export const PatientRecords: React.FC = () => {
  const { t, i18n } = useTranslation();
  // Phone app only (Parnia's review fixes); the website keeps design-principles' look.
  const appMode = useAppLook().app;
  /** Phones get a short search hint so it is not cut off; desktop keeps the full one (rezhina 12-08). */
  const isPhone = useIsPhone();
  const recordCategoryLabel = (c: RecordCategory) =>
    c === 'condition'
      ? t('patient.records.categoryCondition')
      : c === 'allergy'
        ? t('patient.records.categoryAllergy')
        : t('patient.records.categoryVax');

  const { user } = useAuth();
  const {
    data,
    loading,
    error,
    refetch,
  } = usePatientRecords(user?.id);
  useEffect(() => {
    if (error) console.error('[PatientRecords] records failed to load:', error);
  }, [error]);
  const [filterType, setFilterType] = useState<RecordCategoryFilter>('all');
  // A tap on the glance box fades the list in and, if it is below the screen, glides to the toolbar.
  const [revealKey, setRevealKey] = useState(0);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Which section heading lights up after a glance tap (the counter restarts the flash).
  const [flash, setFlash] = useState<{ id: RecordCategory; n: number } | null>(null);
  useEffect(() => {
    // Clear the flash once it has played, so it does not replay when a section re-mounts (filter, search).
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash((current) => (current?.n === flash.n ? null : current)), 1600);
    return () => window.clearTimeout(timer);
  }, [flash]);
  const pickGlance = (type: RecordCategoryFilter) => {
    // The top never hides anything: show every type again, then glide to the toolbar or to that type's section.
    setFilterType('all');
    if (type === 'all') {
      setRevealKey((key) => key + 1);
      glideTo(() => toolbarRef.current);
      return;
    }
    setFlash((prev) => ({ id: type, n: (prev?.n ?? 0) + 1 }));
    glideTo(() => document.getElementById(`records-sec-${type}`));
  };
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'alphabetical'>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeForm, setActiveForm] = useState<RecordCategory | null>(null);
  const [conditionForm, setConditionForm] = useState<ConditionFormState>(initialConditionForm);
  const [allergyForm, setAllergyForm] = useState<AllergyFormState>(initialAllergyForm);
  const [vaccinationForm, setVaccinationForm] = useState<VaccinationFormState>(initialVaccinationForm);
  const [submittingForm, setSubmittingForm] = useState<RecordCategory | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  // Edit opens the same window and form as Add, filled in (approved new item 5).
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [editSnapshot, setEditSnapshot] = useState<string | null>(null);
  const [confirmDeleteRecord, setConfirmDeleteRecord] = useState<RecordEntry | null>(null);
  const [showFormSwitchWarning, setShowFormSwitchWarning] = useState(false);
  const [pendingForm, setPendingForm] = useState<RecordCategory | null>(null);

  useEffect(() => {
    if (!feedback) return;
    if (feedback.type !== 'success') return;
    const timer = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const conditions = useMemo(() => data?.conditions ?? [], [data?.conditions]);
  const allergies = useMemo(() => data?.allergies ?? [], [data?.allergies]);
  const vaccinations = useMemo(() => data?.vaccinations ?? [], [data?.vaccinations]);

  const records = useMemo<RecordEntry[]>(() => {
    const cat = (c: RecordCategory) =>
      c === 'condition'
        ? t('patient.records.categoryCondition')
        : c === 'allergy'
          ? t('patient.records.categoryAllergy')
          : t('patient.records.categoryVax');

    const conditionStatusDisplay = (status: string) => {
      if (status === 'active') {
        return t('patient.records.statusActive');
      }
      if (status === 'chronic') {
        return t('patient.records.statusChronic');
      }
      if (status === 'resolved') {
        return t('patient.records.statusResolved');
      }
      return status.replace(/_/g, ' ');
    };

    const allergySeverityDisplay = (severity: string) => {
      if (severity === 'severe') {
        return t('patient.records.severitySevere');
      }
      if (severity === 'moderate') {
        return t('patient.records.severityModerate');
      }
      return t('patient.records.severityMild');
    };

    const conditionEntries = conditions.map((condition) => ({
      id: condition.id,
      category: 'condition' as const,
      title: condition.condition_name,
      subtitle: condition.icd_code ? t('patient.records.icdPrefix', { code: condition.icd_code }) : null,
      description: condition.notes ?? null,
      statusLabel: condition.status,
      displayStatus: conditionStatusDisplay(condition.status),
      sortValue: condition.diagnosed_date ?? condition.created_at,
      dateLabel: formatDate(condition.diagnosed_date, i18n.language) ?? formatDate(condition.created_at, i18n.language),
      metadata: [cat('condition'), conditionStatusDisplay(condition.status)],
      searchText: [
        condition.condition_name,
        condition.icd_code,
        condition.notes,
        condition.status,
        conditionStatusDisplay(condition.status),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    }));

    const allergyEntries = allergies.map((allergy) => ({
      id: allergy.id,
      category: 'allergy' as const,
      title: allergy.allergen,
      subtitle: allergy.reaction ? t('patient.records.reactionPrefix', { reaction: allergy.reaction }) : null,
      description: allergy.confirmed_by_doctor
        ? t('patient.records.allergyDetailDoctor')
        : t('patient.records.allergyDetailSelf'),
      statusLabel: allergy.severity,
      displayStatus: allergySeverityDisplay(allergy.severity),
      sortValue: allergy.created_at,
      dateLabel: formatDate(allergy.created_at, i18n.language),
      metadata: [
        cat('allergy'),
        allergy.confirmed_by_doctor ? t('patient.records.doctorConfirmed') : t('patient.records.selfReported'),
      ],
      searchText: [
        allergy.allergen,
        allergy.reaction,
        allergy.severity,
        allergy.confirmed_by_doctor ? t('patient.records.doctorConfirmed') : t('patient.records.selfReported'),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    }));

    const vaccinationEntries = vaccinations.map((vaccination) => {
      const nextFormatted = formatDate(vaccination.next_dose_due, i18n.language);
      return {
        id: vaccination.id,
        category: 'vaccination' as const,
        title: vaccination.vaccine_name,
        subtitle: vaccination.administered_by
          ? t('patient.records.givenByPrefix', { name: vaccination.administered_by })
          : null,
        description: vaccination.next_dose_due
          ? t('patient.records.nextDoseLine', {
              date: nextFormatted ?? t('patient.records.nextDoseSoon'),
            })
          : t('patient.records.noNextDose'),
        statusLabel:
          vaccination.dose_number !== null ? `dose-${vaccination.dose_number}` : 'recorded',
        displayStatus:
          vaccination.dose_number !== null
            ? t('patient.records.doseN', { n: vaccination.dose_number })
            : t('patient.records.recorded'),
        sortValue: vaccination.administered_date ?? vaccination.created_at,
        dateLabel:
          formatDate(vaccination.administered_date, i18n.language) ??
          formatDate(vaccination.created_at, i18n.language),
        metadata: [
          cat('vaccination'),
          vaccination.next_dose_due ? t('patient.records.followUpDue') : t('patient.records.courseLogged'),
        ],
        searchText: [
          vaccination.vaccine_name,
          vaccination.administered_by,
          vaccination.next_dose_due,
          vaccination.dose_number?.toString(),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      };
    });

    return [...conditionEntries, ...allergyEntries, ...vaccinationEntries];
  }, [allergies, conditions, i18n.language, t, vaccinations]);

  const filteredRecords = useMemo(
    () =>
      records.filter((record) => {
        const matchesType = filterType === 'all' || record.category === filterType;
        const matchesSearch =
          searchQuery.trim().length === 0 || record.searchText.includes(searchQuery.trim().toLowerCase());
        return matchesType && matchesSearch;
      }),
    [filterType, records, searchQuery]
  );

  const sortedRecords = useMemo(() => {
    const entries = [...filteredRecords];

    entries.sort((left, right) => {
      if (sortOrder === 'alphabetical') {
        return left.title.localeCompare(right.title);
      }

      const leftDate = left.sortValue ? new Date(left.sortValue).getTime() : 0;
      const rightDate = right.sortValue ? new Date(right.sortValue).getTime() : 0;

      if (sortOrder === 'oldest') {
        return leftDate - rightDate;
      }

      return rightDate - leftDate;
    });

    return entries;
  }, [filteredRecords, sortOrder]);

  const totalRecords = records.length;

  const resetForms = () => {
    setConditionForm(initialConditionForm);
    setAllergyForm(initialAllergyForm);
    setVaccinationForm(initialVaccinationForm);
    setActiveForm(null);
    setEditingRecordId(null);
    setEditSnapshot(null);
  };

  const currentFormJson = (form: RecordCategory | null) =>
    form === 'condition'
      ? JSON.stringify(conditionForm)
      : form === 'allergy'
        ? JSON.stringify(allergyForm)
        : form === 'vaccination'
          ? JSON.stringify(vaccinationForm)
          : '';

  const hasUnsavedFormData = () => {
    if (editingRecordId) {
      return editSnapshot !== null && currentFormJson(activeForm) !== editSnapshot;
    }
    if (activeForm === 'condition') {
      return (
        conditionForm.conditionName.trim() !== '' ||
        conditionForm.icdCode.trim() !== '' ||
        conditionForm.diagnosedDate !== '' ||
        conditionForm.notes.trim() !== ''
      );
    }
    if (activeForm === 'allergy') {
      return (
        allergyForm.allergen.trim() !== '' ||
        allergyForm.reaction.trim() !== ''
      );
    }
    if (activeForm === 'vaccination') {
      return (
        vaccinationForm.vaccineName.trim() !== '' ||
        vaccinationForm.administeredBy.trim() !== '' ||
        vaccinationForm.administeredDate !== '' ||
        vaccinationForm.nextDoseDue !== ''
      );
    }
    return false;
  };

  const handleSwitchForm = (form: RecordCategory) => {
    if (activeForm && (activeForm !== form || editingRecordId) && hasUnsavedFormData()) {
      setPendingForm(form);
      setShowFormSwitchWarning(true);
    } else {
      resetForms();
      setActiveForm(form);
    }
  };

  const handleCreateCondition = async () => {
    if (!user?.id) {
      return;
    }

    setFeedback(null);
    setSubmittingForm('condition');

    const { error: insertError } = await supabase.from('medical_conditions').insert({
      patient_id: user.id,
      condition_name: conditionForm.conditionName.trim(),
      icd_code: conditionForm.icdCode.trim() || null,
      diagnosed_date: conditionForm.diagnosedDate || null,
      status: conditionForm.status,
      notes: conditionForm.notes.trim() || null,
    });

    setSubmittingForm(null);

    if (insertError) {
      saveFailed(insertError);
      return;
    }

    setFeedback({ type: 'success', message: t('patient.records.successCondition') });
    resetForms();
    refetch();
  };

  const handleCreateAllergy = async () => {
    if (!user?.id) {
      return;
    }

    setFeedback(null);
    setSubmittingForm('allergy');

    const { error: insertError } = await supabase.from('allergies').insert({
      patient_id: user.id,
      allergen: allergyForm.allergen.trim(),
      severity: allergyForm.severity,
      reaction: allergyForm.reaction.trim() || null,
      confirmed_by_doctor: allergyForm.confirmedByDoctor,
    });

    setSubmittingForm(null);

    if (insertError) {
      saveFailed(insertError);
      return;
    }

    setFeedback({ type: 'success', message: t('patient.records.successAllergy') });
    resetForms();
    refetch();
  };

  /** Empty is fine; anything else must be a positive whole number (the same check for Add and Edit). */
  const parseDoseNumber = (raw: string): { ok: boolean; value: number | null } => {
    const value = raw.trim() ? Number(raw) : null;
    if (value !== null && (!Number.isFinite(value) || value <= 0)) {
      return { ok: false, value: null };
    }
    return { ok: true, value };
  };

  // QA-557: a plain message for the patient; the database error only goes to the console.
  const saveFailed = (dbError: unknown) => {
    console.error('[PatientRecords] save failed:', dbError);
    setFeedback({ type: 'error', message: t('patient.records.saveError') });
  };

  const doseError = () =>
    setFeedback({
      type: 'error',
      message: t('patient.records.errDoseNumber', { defaultValue: 'Dose number must be a positive whole number.' }),
    });

  const handleCreateVaccination = async () => {
    if (!user?.id) {
      return;
    }

    setFeedback(null);
    setSubmittingForm('vaccination');

    const dose = parseDoseNumber(vaccinationForm.doseNumber);
    if (!dose.ok) {
      setSubmittingForm(null);
      doseError();
      return;
    }

    const { error: insertError } = await supabase.from('vaccinations').insert({
      patient_id: user.id,
      vaccine_name: vaccinationForm.vaccineName.trim(),
      dose_number: dose.value,
      administered_date: vaccinationForm.administeredDate || null,
      administered_by: vaccinationForm.administeredBy.trim() || null,
      next_dose_due: vaccinationForm.nextDoseDue || null,
    });

    setSubmittingForm(null);

    if (insertError) {
      saveFailed(insertError);
      return;
    }

    setFeedback({ type: 'success', message: t('patient.records.successVax') });
    resetForms();
    refetch();
  };

  const handleDeleteRecord = async (record: RecordEntry) => {
    if (!user?.id) {
      return;
    }

    const tableName =
      record.category === 'condition'
        ? 'medical_conditions'
        : record.category === 'allergy'
          ? 'allergies'
          : 'vaccinations';

    setFeedback(null);
    setBusyDeleteId(record.id);

    const { error: deleteError } = await supabase
      .from(tableName)
      .update({
        is_deleted: true,
        deleted_at: new Date().toISOString(),
      })
      .eq('id', record.id)
      .eq('patient_id', user.id);

    setBusyDeleteId(null);

    if (deleteError) {
      // QA-557: a plain message for the patient; the database error only goes to the console.
      console.error('[PatientRecords] remove failed:', deleteError);
      setFeedback({ type: 'error', message: t('patient.records.removeError') });
      return;
    }

    setFeedback({
      type: 'success',
      message: t('patient.records.removed', { category: recordCategoryLabel(record.category) }),
    });
    refetch();
  };

  const handleStartEdit = (record: RecordEntry) => {
    let snapshot: string | null = null;
    if (record.category === 'condition') {
      const condition = conditions.find((c) => c.id === record.id);
      if (!condition) return;
      const next: ConditionFormState = {
        conditionName: condition.condition_name,
        icdCode: condition.icd_code ?? '',
        diagnosedDate: condition.diagnosed_date ?? '',
        status: condition.status,
        notes: condition.notes ?? '',
      };
      setConditionForm(next);
      snapshot = JSON.stringify(next);
    } else if (record.category === 'allergy') {
      const allergy = allergies.find((a) => a.id === record.id);
      if (!allergy) return;
      const next: AllergyFormState = {
        allergen: allergy.allergen,
        severity: allergy.severity,
        reaction: allergy.reaction ?? '',
        confirmedByDoctor: allergy.confirmed_by_doctor,
      };
      setAllergyForm(next);
      snapshot = JSON.stringify(next);
    } else {
      const vaccination = vaccinations.find((v) => v.id === record.id);
      if (!vaccination) return;
      const next: VaccinationFormState = {
        vaccineName: vaccination.vaccine_name,
        doseNumber: vaccination.dose_number?.toString() ?? '',
        administeredDate: vaccination.administered_date ?? '',
        administeredBy: vaccination.administered_by ?? '',
        nextDoseDue: vaccination.next_dose_due ?? '',
      };
      setVaccinationForm(next);
      snapshot = JSON.stringify(next);
    }
    setFeedback(null);
    setEditingRecordId(record.id);
    setEditSnapshot(snapshot);
    setActiveForm(record.category);
  };

  const handleSaveEdit = async (category: RecordCategory, recordId: string) => {
    if (!user?.id) return;
    setFeedback(null);
    setSubmittingForm(category);

    let updateError: { message: string } | null = null;
    if (category === 'condition') {
      ({ error: updateError } = await supabase
        .from('medical_conditions')
        .update({
          condition_name: conditionForm.conditionName.trim(),
          icd_code: conditionForm.icdCode.trim() || null,
          diagnosed_date: conditionForm.diagnosedDate || null,
          status: conditionForm.status,
          notes: conditionForm.notes.trim() || null,
        })
        .eq('id', recordId)
        .eq('patient_id', user.id));
    } else if (category === 'allergy') {
      ({ error: updateError } = await supabase
        .from('allergies')
        .update({
          allergen: allergyForm.allergen.trim(),
          severity: allergyForm.severity,
          reaction: allergyForm.reaction.trim() || null,
          confirmed_by_doctor: allergyForm.confirmedByDoctor,
        })
        .eq('id', recordId)
        .eq('patient_id', user.id));
    } else {
      const dose = parseDoseNumber(vaccinationForm.doseNumber);
      if (!dose.ok) {
        setSubmittingForm(null);
        doseError();
        return;
      }
      ({ error: updateError } = await supabase
        .from('vaccinations')
        .update({
          vaccine_name: vaccinationForm.vaccineName.trim(),
          dose_number: dose.value,
          administered_date: vaccinationForm.administeredDate || null,
          administered_by: vaccinationForm.administeredBy.trim() || null,
          next_dose_due: vaccinationForm.nextDoseDue || null,
        })
        .eq('id', recordId)
        .eq('patient_id', user.id));
    }

    setSubmittingForm(null);
    if (updateError) {
      saveFailed(updateError);
      return;
    }

    resetForms();
    setFeedback({ type: 'success', message: t('patient.records.updateSuccess') });
    refetch();
  };

  const handleSubmitForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeForm) return;
    if (editingRecordId) {
      void handleSaveEdit(activeForm, editingRecordId);
      return;
    }
    if (activeForm === 'condition') void handleCreateCondition();
    else if (activeForm === 'allergy') void handleCreateAllergy();
    else void handleCreateVaccination();
  };

  /** Closing the window (X, Cancel or the dark area) asks first when something was typed. */
  const tryCloseForm = () => {
    if (hasUnsavedFormData()) {
      setShowFormSwitchWarning(true);
      setPendingForm(null);
    } else {
      resetForms();
    }
  };

  const digits = (value: number) => formatLocaleDigits(value, i18n.language);

  const glanceTypes: Array<{ id: RecordCategory; label: string; names: string[] }> = [
    { id: 'condition', label: t('patient.records.conditions'), names: conditions.map((c) => c.condition_name) },
    { id: 'allergy', label: t('patient.records.allergies'), names: allergies.map((a) => a.allergen) },
    { id: 'vaccination', label: t('patient.records.vaccinations'), names: vaccinations.map((v) => v.vaccine_name) },
  ];

  const countPill = (value: number, on: boolean) => (
    <em
      className={`inline-flex h-[22px] min-w-[24px] items-center justify-center rounded-full px-[7px] text-[13px] font-bold not-italic ${
        on ? 'bg-white text-[#0A3558]' : 'bg-slate-100 text-slate-600'
      }`}
    >
      {digits(value)}
    </em>
  );

  const addButtons: Array<{ id: RecordCategory; full: string; short: string }> = [
    { id: 'condition', full: t('patient.records.addCondition'), short: t('patient.records.categoryCondition') },
    { id: 'allergy', full: t('patient.records.addAllergy'), short: t('patient.records.categoryAllergy') },
    { id: 'vaccination', full: t('patient.records.addVax'), short: t('patient.records.categoryVax') },
  ];

  const formTitles: Record<RecordCategory, { add: string; addSub: string; save: string; edit: string }> = {
    condition: {
      add: t('patient.records.addCondition'),
      addSub: t('patient.records.addConditionSub'),
      save: t('patient.records.saveCondition'),
      edit: t('patient.records.editCondition'),
    },
    allergy: {
      add: t('patient.records.addAllergy'),
      addSub: t('patient.records.addAllergySub'),
      save: t('patient.records.saveAllergy'),
      edit: t('patient.records.editAllergy'),
    },
    vaccination: {
      add: t('patient.records.addVax'),
      addSub: t('patient.records.addVaxSub'),
      save: t('patient.records.saveVax'),
      edit: t('patient.records.editVax'),
    },
  };

  const optional = <span aria-hidden className={OPTIONAL}>({t('shared.optional')})</span>;
  const required = <span aria-hidden className="text-[#D92D20]">*</span>;

  const selectWrap = (select: React.ReactNode) => (
    <span className="relative flex items-center">
      {select}
    </span>
  );

  const renderFormFields = () => {
    if (activeForm === 'condition') {
      return (
        <>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.conditionName')} {required}</span>
            <input
              required
              type="text"
              maxLength={PATIENT_RECORD_FIELD_LIMITS.conditionName}
              value={conditionForm.conditionName}
              onChange={(event) => setConditionForm((current) => ({ ...current, conditionName: event.target.value }))}
              className={FIELD}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.icdCode')} {optional}</span>
            <input
              type="text"
              maxLength={PATIENT_RECORD_FIELD_LIMITS.icdCode}
              value={conditionForm.icdCode}
              onChange={(event) => setConditionForm((current) => ({ ...current, icdCode: event.target.value }))}
              className={FIELD}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.diagnosedDate')} {optional}</span>
            <input
              type="date"
              value={conditionForm.diagnosedDate}
              onChange={(event) => setConditionForm((current) => ({ ...current, diagnosedDate: event.target.value }))}
              className={`${FIELD} appearance-none`}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.status')} {required}</span>
            {selectWrap(
              <select
                value={conditionForm.status}
                onChange={(event) =>
                  setConditionForm((current) => ({ ...current, status: event.target.value as ConditionStatus }))
                }
                className={ui.select}
              >
                <option value="active">{t('patient.records.statusActive')}</option>
                <option value="chronic">{t('patient.records.statusChronic')}</option>
                <option value="resolved">{t('patient.records.statusResolved')}</option>
              </select>
            )}
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 md:col-span-2">
            <span className={FIELD_LABEL}>{t('patient.records.notes')} {optional}</span>
            <textarea
              rows={3}
              maxLength={PATIENT_RECORD_FIELD_LIMITS.notes}
              value={conditionForm.notes}
              onChange={(event) => setConditionForm((current) => ({ ...current, notes: event.target.value }))}
              className={ui.textarea}
            />
          </label>
        </>
      );
    }
    if (activeForm === 'allergy') {
      return (
        <>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.allergen')} {required}</span>
            <input
              required
              type="text"
              maxLength={PATIENT_RECORD_FIELD_LIMITS.allergen}
              value={allergyForm.allergen}
              onChange={(event) => setAllergyForm((current) => ({ ...current, allergen: event.target.value }))}
              className={FIELD}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={FIELD_LABEL}>{t('patient.records.severity')} {required}</span>
            {selectWrap(
              <select
                value={allergyForm.severity}
                onChange={(event) =>
                  setAllergyForm((current) => ({ ...current, severity: event.target.value as AllergySeverity }))
                }
                className={ui.select}
              >
                <option value="mild">{t('patient.records.severityMild')}</option>
                <option value="moderate">{t('patient.records.severityModerate')}</option>
                <option value="severe">{t('patient.records.severitySevere')}</option>
              </select>
            )}
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 md:col-span-2">
            <span className={FIELD_LABEL}>{t('patient.records.reaction')} {optional}</span>
            <textarea
              rows={3}
              maxLength={PATIENT_RECORD_FIELD_LIMITS.reaction}
              value={allergyForm.reaction}
              onChange={(event) => setAllergyForm((current) => ({ ...current, reaction: event.target.value }))}
              className={ui.textarea}
            />
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700 md:col-span-2">
            <input
              type="checkbox"
              checked={allergyForm.confirmedByDoctor}
              onChange={(event) => setAllergyForm((current) => ({ ...current, confirmedByDoctor: event.target.checked }))}
              className="h-[18px] w-[18px] shrink-0 accent-[#0A6A96]"
            />
            {t('patient.records.confirmAllergyDoctor')}
          </label>
        </>
      );
    }
    return (
      <>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('patient.records.vaccineName')} {required}</span>
          <input
            required
            type="text"
            maxLength={PATIENT_RECORD_FIELD_LIMITS.vaccineName}
            value={vaccinationForm.vaccineName}
            onChange={(event) => setVaccinationForm((current) => ({ ...current, vaccineName: event.target.value }))}
            className={FIELD}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('patient.records.doseNumber')} {optional}</span>
          <input
            type="number"
            min={1}
            max={PATIENT_RECORD_FIELD_LIMITS.doseNumberMax}
            inputMode="numeric"
            value={vaccinationForm.doseNumber}
            onChange={(event) => setVaccinationForm((current) => ({ ...current, doseNumber: event.target.value }))}
            className={FIELD}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('patient.records.administeredDate')} {optional}</span>
          <input
            type="date"
            value={vaccinationForm.administeredDate}
            onChange={(event) =>
              setVaccinationForm((current) => ({ ...current, administeredDate: event.target.value }))
            }
            className={`${FIELD} appearance-none`}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('patient.records.administeredBy')} {optional}</span>
          <input
            type="text"
            maxLength={PATIENT_RECORD_FIELD_LIMITS.administeredBy}
            value={vaccinationForm.administeredBy}
            onChange={(event) =>
              setVaccinationForm((current) => ({ ...current, administeredBy: event.target.value }))
            }
            className={FIELD}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 md:col-span-2">
          <span className={FIELD_LABEL}>{t('patient.records.nextDose')} {optional}</span>
          <input
            type="date"
            value={vaccinationForm.nextDoseDue}
            onChange={(event) => setVaccinationForm((current) => ({ ...current, nextDoseDue: event.target.value }))}
            className={`${FIELD} appearance-none`}
          />
        </label>
      </>
    );
  };

  /** One line of quiet details under a record name: who confirmed it / follow-up, then the recorded date. */
  const metaParts = (record: RecordEntry): React.ReactNode[] => {
    const parts: React.ReactNode[] = [];
    if (record.category === 'allergy') {
      const allergy = allergies.find((a) => a.id === record.id);
      parts.push(allergy?.confirmed_by_doctor ? t('patient.records.doctorConfirmed') : t('patient.records.selfReported'));
    }
    if (record.category === 'vaccination') {
      const vaccination = vaccinations.find((v) => v.id === record.id);
      parts.push(
        vaccination?.next_dose_due ? (
          <span key="due" className="font-semibold text-[#B45309]">
            {t('patient.records.followUpDue')}
          </span>
        ) : (
          t('patient.records.courseLogged')
        )
      );
    }
    if (record.dateLabel) parts.push(t('patient.records.recordedOn', { date: record.dateLabel }));
    return parts;
  };

  const removeBodyParts = confirmDeleteRecord
    ? t('patient.records.removeBody', { title: '\u0000' }).split('\u0000')
    : [];

  return (
    <>
      <div className={ui.pageHeaderGap}>
        <h1 className={ui.pageTitle}>{t('patient.records.title')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.records.subtitle')}</p>
      </div>

      {/* !mt-0: the page frame spaces its children 24px apart; the title block's own 16/18px gap is the rule on every page. */}
      <div className="!mt-0 space-y-3 md:space-y-4">
        {/* Parnia's review #30 (phone app): with no records at all, only the empty state with the three Add buttons shows;
            the summary, search and filters appear once there is something to find. */}
        {!appMode || loading || totalRecords > 0 ? (
        <>
        {/* "At a glance" (layout B): Total entries on the right of the title, then one column per type with its first names. Every tap filters, as the four number cards did. */}
        <section
          data-testid="records-glance"
          className={`rounded-[20px] border border-[#DCE3EC] shadow-[0_1px_2px_rgba(15,23,42,0.05),0_8px_18px_-10px_rgba(15,23,42,0.22)] ${stripSurface('ocean')}`}
        >
          <div className="flex min-h-[52px] items-center justify-between gap-2 border-b border-[#CBD5E1] px-4 py-1.5 md:px-5">
            <h2 className={ui.sectionTitle}>{t('patient.records.atAGlance')}</h2>
            <button
              type="button"
              onClick={() => pickGlance('all')}
              aria-pressed={filterType === 'all'}
              className={`group -me-1.5 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl pe-3 ps-3.5 ${GLANCE_LABEL} transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
                filterType === 'all' ? 'bg-[#CFE6F3] !text-[#0A3558]' : 'hover:bg-white/70'
              }`}
            >
              {t('patient.records.totalEntries')}
              {countPill(totalRecords, filterType === 'all')}
              <ChevronRight
                aria-hidden="true"
                className={`h-4 w-4 transition group-hover:text-[#0A6A96] rtl:rotate-180 ${
                  filterType === 'all' ? 'text-[#0A6A96]' : 'text-slate-400'
                }`}
              />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3">
            {glanceTypes.map((type, index) => {
              const on = filterType === type.id;
              const shown = type.names.slice(0, 3);
              const more = type.names.length - shown.length;
              return (
                <button
                  key={type.id}
                  type="button"
                  onClick={() => pickGlance(type.id)}
                  aria-pressed={on}
                  className={`group flex min-w-0 flex-col gap-1 px-4 py-2.5 text-start transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7] md:gap-2 md:px-5 md:pb-3.5 md:pt-3 ${
                    index > 0 ? 'border-t border-[#CBD5E1] md:border-s md:border-t-0' : ''
                  } ${on ? 'bg-[#E8F4FA]' : 'hover:bg-white/60'}`}
                >
                  <span className={`flex w-full items-center gap-1.5 ${GLANCE_LABEL}`}>
                    <TypeIcon category={type.id} className="h-4 w-4" />
                    <span className="min-w-0 truncate">{type.label}</span>
                    {countPill(type.names.length, on)}
                    <ChevronRight
                      aria-hidden="true"
                      className="ms-auto h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-[#0A6A96] rtl:rotate-180"
                    />
                  </span>
                  {shown.length === 0 ? (
                    <span className="text-[13px] text-slate-400 md:text-sm">{t('patient.records.noneAdded')}</span>
                  ) : (
                    <>
                      {/* Phone: one line, names joined by a dot. */}
                      <span className="flex w-full min-w-0 text-[13px] md:hidden">
                        <span className="min-w-0 truncate text-slate-600">{shown.join(' · ')}</span>
                        {more > 0 ? (
                          <span className="ms-1.5 shrink-0 text-slate-500">{t('patient.records.moreCount', { count: digits(more) })}</span>
                        ) : null}
                      </span>
                      {/* Website: one name per line. */}
                      <span className="hidden min-w-0 flex-col gap-[3px] text-sm leading-snug text-slate-700 md:flex">
                        {shown.map((name, nameIndex) => (
                          <span key={`${type.id}-${nameIndex}`} className="truncate">
                            {name}
                          </span>
                        ))}
                        {more > 0 ? (
                          <span className="text-[13px] text-slate-500">{t('patient.records.moreCount', { count: digits(more) })}</span>
                        ) : null}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Toolbar: search, type filter, sort, count and the three Add buttons in one white box. */}
        <div ref={toolbarRef} className={`${BOX} scroll-mt-3 p-4`}>
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <label className="relative flex min-w-0 flex-1 items-center">
              <PathIcon name="search" size={16} className={ui.searchIcon} />
              <input
                type="text"
                placeholder={isPhone ? t('patient.records.searchPhShort') : t('patient.records.searchPh')}
                aria-label={t('patient.records.searchPh')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                maxLength={FORM_FIELD_LIMITS.searchQuery}
                className={`${ui.input} ${ui.inputSearch}`}
              />
            </label>
            <div className="grid grid-cols-2 gap-2 md:flex">
              {selectWrap(
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value as RecordCategoryFilter)}
                  aria-label={t('patient.records.filterAllRecords')}
                  className={`${ui.select} md:min-w-[160px]`}
                >
                  <option value="all">{t('patient.records.filterAllRecords')}</option>
                  <option value="condition">{t('patient.records.filterCondition')}</option>
                  <option value="allergy">{t('patient.records.filterAllergy')}</option>
                  <option value="vaccination">{t('patient.records.filterVax')}</option>
                </select>
              )}
              {selectWrap(
                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'alphabetical')}
                  aria-label={t('patient.records.sortNewest')}
                  className={`${ui.select} md:min-w-[160px]`}
                >
                  <option value="newest">{t('patient.records.sortNewest')}</option>
                  <option value="oldest">{t('patient.records.sortOldest')}</option>
                  <option value="alphabetical">{t('patient.records.sortAlpha')}</option>
                </select>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
            <p className="min-w-0 text-[13px] text-slate-500">
              {t('patient.records.showing', { shown: sortedRecords.length, total: totalRecords })}
            </p>
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-slate-500 md:hidden">{t('patient.records.addToRecord')}</p>
              <div className="grid grid-cols-3 gap-1.5 md:flex md:gap-2">
                {addButtons.map((button) => (
                  <button
                    key={button.id}
                    type="button"
                    onClick={() => handleSwitchForm(button.id)}
                    aria-label={button.full}
                    className={`${ui.btnSmallSecondary} min-w-0 !px-1 md:!px-3.5`}
                  >
                    <Plus aria-hidden="true" className="hidden h-4 w-4 text-[#0A6A96] md:block" />
                    <span className="truncate md:hidden">{button.short}</span>
                    <span className="hidden md:inline">{button.full}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        </>
        ) : null}

        {feedback ? (
          <div
            className={`flex items-start gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
            role="alert"
          >
            {feedback.type === 'success' ? <Check aria-hidden="true" className="mt-px h-4 w-4 shrink-0" /> : null}
            <span className="min-w-0">{feedback.message}</span>
          </div>
        ) : null}

        {error ? (
          <div role="alert" className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
            {t('patient.records.loadError')}
            <button type="button" onClick={() => void refetch()} className="ms-2 font-semibold underline">
              {t('shared.retry')}
            </button>
          </div>
        ) : null}

        <div key={revealKey} ref={listRef} className={revealKey > 0 ? 'list-reveal' : undefined}>
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-24 w-full rounded-[20px]" />
            <Skeleton className="h-24 w-full rounded-[20px]" />
            <Skeleton className="h-24 w-full rounded-[20px]" />
          </div>
        ) : totalRecords === 0 ? (
          <EmptyBox
            icon="file"
            tone="ocean"
            art="heart"
            title={t('patient.records.emptyStateTitle')}
            body={t('patient.records.emptyStateBody')}
            action={
              appMode ? (
              <div className="grid w-full max-w-[320px] gap-2 sm:flex sm:w-auto sm:max-w-none sm:flex-wrap sm:justify-center">
                {addButtons.map((button) => (
                  <button
                    key={button.id}
                    type="button"
                    onClick={() => handleSwitchForm(button.id)}
                    className={`${ui.btnSmallSecondary} w-full sm:w-auto`}
                  >
                    <Plus aria-hidden="true" className="h-4 w-4 text-[#0A6A96]" />
                    {button.full}
                  </button>
                ))}
              </div>
              ) : (
                <button type="button" onClick={() => handleSwitchForm('condition')} className={ui.btnPrimary}>
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  {t('patient.records.emptyStateCta')}
                </button>
              )
            }
          />
        ) : (
          <div data-testid="records-list" className="space-y-3">
            {glanceTypes
              .filter((type) => filterType === 'all' || filterType === type.id)
              .map((type) => {
                const rows = sortedRecords.filter((record) => record.category === type.id);
                const flashing = flash?.id === type.id;
                return (
                  <section
                    key={type.id}
                    id={`records-sec-${type.id}`}
                    data-testid={`records-section-${type.id}`}
                    aria-labelledby={`records-sec-${type.id}-title`}
                    className={`${BOX} scroll-mt-3 overflow-hidden`}
                  >
                    <div
                      key={flashing && flash ? `flash-${flash.n}` : 'still'}
                      className={`flex items-center gap-2 border-b border-[#EEF2F6] bg-[linear-gradient(180deg,#F4FAFD_0%,#fff_100%)] px-4 py-3 md:px-5 ${
                        flashing ? 'section-flash' : ''
                      }`}
                    >
                      <TypeIcon category={type.id} className="h-[18px] w-[18px]" />
                      <h2 id={`records-sec-${type.id}-title`} className={ui.sectionTitle}>
                        {type.label}
                      </h2>
                      <span className="inline-flex h-[22px] min-w-[24px] items-center justify-center rounded-full bg-[#F1F5F9] px-[7px] text-[13px] font-bold text-slate-600">
                        {digits(rows.length)}
                      </span>
                    </div>
                    {rows.length === 0 ? (
                      <p className="px-4 py-4 text-sm text-slate-500 md:px-5">
                        {type.names.length > 0
                          ? t(`patient.records.sectionNoMatch.${type.id}`)
                          : t(`patient.records.sectionEmpty.${type.id}`)}
                      </p>
                    ) : (
                      <div className="px-4 py-1 md:px-5">
            {rows.map((record) => {
              const tone = statusTone(record.category, record.statusLabel);
              const status = (
                <StatusPill tone={tone} dot={false}>
                  {record.displayStatus}
                </StatusPill>
              );
              const meta = metaParts(record);
              const actions = (
                <span className="flex gap-2 max-md:mt-2.5 max-md:[&>*]:flex-1">
                  <button type="button" onClick={() => handleStartEdit(record)} className={ui.btnSmallSecondary}>
                    <PathIcon name="pen" size={15} className="text-[#0A6A96]" />
                    {t('patient.records.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteRecord(record)}
                    disabled={busyDeleteId === record.id}
                    className={ui.btnSmallDanger}
                  >
                    <Trash2 aria-hidden="true" className="h-[15px] w-[15px]" />
                    {busyDeleteId === record.id ? t('patient.records.removing') : t('patient.records.remove')}
                  </button>
                </span>
              );
              return (
                <div key={record.id} className="border-t border-[#EEF2F6] py-3.5 first:border-t-0">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className={`${ui.itemTitle} min-w-0 break-words`}>{record.title}</h3>
                        <span className="md:hidden">{status}</span>
                      </div>
                      {record.subtitle ? <p className="mt-0.5 text-sm text-slate-700">{record.subtitle}</p> : null}
                      {meta.length ? (
                        <p className="mt-0.5 text-[13px] text-slate-500">
                          {meta.map((part, index) => (
                            <React.Fragment key={index}>
                              {index > 0 ? ' · ' : null}
                              <span className="whitespace-nowrap">{part}</span>
                            </React.Fragment>
                          ))}
                        </p>
                      ) : null}
                    </div>
                    <span className="hidden shrink-0 flex-col items-end gap-2.5 md:flex">
                      {status}
                      {actions}
                    </span>
                  </div>
                  {record.description ? (
                    <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm leading-snug text-slate-600">
                      {record.description}
                    </p>
                  ) : null}
                  <div className="md:hidden">{actions}</div>
                </div>
              );
            })}
                      </div>
                    )}
                  </section>
                );
              })}
          </div>
        )}
        </div>

        {/* QA-592: WHOOP (patients only, behind the whoop_integration flag; renders nothing when off). */}
        <WhoopSection />

        {!loading && totalRecords > 0 ? (
          <p className="flex items-start justify-center gap-1.5 px-2 pt-1 text-center text-[13px] leading-snug text-slate-500">
            <Info aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>{t('patient.records.footerDisclaimer')}</span>
          </p>
        ) : null}
      </div>

      {activeForm ? (
        <BottomSheet
          size="xl"
          title={editingRecordId ? formTitles[activeForm].edit : formTitles[activeForm].add}
          subtitle={editingRecordId ? t('patient.records.editSub') : formTitles[activeForm].addSub}
          onClose={tryCloseForm}
          closeLabel={t('patient.records.closeForm')}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button type="button" onClick={tryCloseForm} className={ui.btnSecondary}>
                {t('patient.records.cancel')}
              </button>
              <button type="submit" form="record-form" disabled={submittingForm !== null} className={ui.btnPrimary}>
                <Check aria-hidden="true" className="h-4 w-4" />
                {submittingForm !== null
                  ? t('patient.records.saving')
                  : editingRecordId
                    ? t('patient.records.saveChanges')
                    : formTitles[activeForm].save}
              </button>
            </div>
          }
        >
          <form
            id="record-form"
            onSubmit={handleSubmitForm}
            className="grid grid-cols-1 gap-x-3.5 gap-y-3 pb-3 md:grid-cols-2"
          >
            {renderFormFields()}
          </form>
        </BottomSheet>
      ) : null}

      {confirmDeleteRecord ? (
        <BottomSheet
          title={t('patient.records.removeTitle', { category: recordCategoryLabel(confirmDeleteRecord.category).toLocaleLowerCase() })}
          onClose={() => setConfirmDeleteRecord(null)}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button type="button" onClick={() => setConfirmDeleteRecord(null)} className={ui.btnSecondary}>
                {t('shared.cancel')}
              </button>
              <button
                type="button"
                disabled={busyDeleteId === confirmDeleteRecord.id}
                onClick={async () => {
                  await handleDeleteRecord(confirmDeleteRecord);
                  setConfirmDeleteRecord(null);
                }}
                className={ui.btnDangerSolid}
              >
                {busyDeleteId === confirmDeleteRecord.id ? t('patient.records.removing') : t('patient.records.remove')}
              </button>
            </div>
          }
        >
          <p className="pb-3 text-sm leading-normal text-slate-600">
            {removeBodyParts[0]}
            <b className="font-semibold text-slate-800">{confirmDeleteRecord.title}</b>
            {removeBodyParts[1]}
          </p>
        </BottomSheet>
      ) : null}

      {showFormSwitchWarning ? (
        <BottomSheet
          title={t('patient.records.discardTitle')}
          onClose={() => {
            setShowFormSwitchWarning(false);
            setPendingForm(null);
          }}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowFormSwitchWarning(false);
                  setPendingForm(null);
                }}
                className={ui.btnSecondary}
              >
                {t('shared.keepEditing')}
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForms();
                  if (pendingForm) setActiveForm(pendingForm);
                  setShowFormSwitchWarning(false);
                  setPendingForm(null);
                }}
                className={ui.btnDangerSolid}
              >
                {t('shared.discard')}
              </button>
            </div>
          }
        >
          <p className="pb-3 text-sm leading-normal text-slate-600">{t('patient.records.discardBody')}</p>
        </BottomSheet>
      ) : null}
    </>
  );
};
