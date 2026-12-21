import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Heart,
  MapPin,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Video,
  X,
} from 'lucide-react';
import { MedicationNameDisplay } from '../../components/MedicationNameDisplay';
import { Skeleton } from '../../components/Skeleton';
import { useAuth } from '../../lib/auth-context';
import {
  BP_LIMITS,
  useMedicationLogs,
  usePatientDashboard,
  usePatientVitals,
  validateBloodPressure,
  type BloodPressureValidationError,
} from '../../hooks';
import {
  patientAppointmentStatusLabel,
  dateTimeFormatWithNumerals,
  formatLocaleDecimal,
  formatLocaleDigits,
  formatLocaleGrouped,
  formatRelativeTime,
  localePercentSign,
  localeUnit,
  resolveLocale,
} from '../../lib/i18n-ui';
import {
  type ChartBox,
  chartAreaPath,
  chartLinePath,
  chartPoints,
  chartY,
  fitChartDomain,
} from '../../lib/dashboard-charts';
import { ToneIcon, type ToneHue, type ToneIconName } from '../../components/patient-ui/ToneIcon';
import { AppArt } from '../../components/app-shell/AppArt';
import type { AppArtName } from '../../components/app-shell/app-art-data';
import { DateTile } from '../../components/patient-ui/DateTile';
import { DirectionsSheet } from '../../components/patient-ui/AppointmentSheets';
import { useAppLook } from '../../lib/app-look';
import { appointmentUi, ui } from '../../components/patient-ui/ui';
import { InitialsAvatar, SectionHeader, StatusPill } from '../../components/patient-ui/ui-parts';
import { useStartBooking } from '../../components/patient-ui/use-start-booking';
import { BOOKING_PATH } from '../../lib/booking-draft';
import { profileCompletion } from '../../lib/profile-completion';
import { careTeamCountLabel } from '../../lib/care-team-count';
import { formatMedicationDetailLine, normalizeMedicationDosageValue } from '../../lib/medication-display';
import { markableDosesPerDay } from '../../lib/medication-schedule';
import { DEFAULT_CARE_CONVERSATION_SUBJECT, getMessagePreviewText } from '../../lib/messaging';

// QA-010 chart settings. The right padding leaves room for the reference-line labels.
const CARE_TEAM_PREVIEW_COUNT = 3;

const HBA1C_TARGET = 6.5;
const BP_SYSTOLIC_LIMIT = 130;
const BP_DIASTOLIC_LIMIT = 85;
const HBA1C_CHART_BOX: ChartBox = { width: 600, height: 160, padLeft: 24, padRight: 64, padTop: 34, padBottom: 14 };
const BP_CHART_BOX: ChartBox = { width: 600, height: 150, padLeft: 24, padRight: 64, padTop: 30, padBottom: 30 };

const getDisplayName = (fullName: string | null | undefined, firstName: string | null | undefined, email?: string) => {
  if (firstName?.trim()) {
    return firstName.trim();
  }

  if (fullName?.trim()) {
    return fullName.trim().split(/\s+/)[0] ?? fullName.trim();
  }

  if (email) {
    return email.split('@')[0];
  }

  return '';
};

// General, fixed wellness tips.
const AI_HEALTH_TIPS_EN = [
  'Staying hydrated helps regulate blood pressure. Aim for at least 8 glasses of water throughout the day.',
  'Even a 20-minute walk after meals can meaningfully lower your post-meal blood sugar levels over time.',
  'Consistent sleep of 7–8 hours per night supports both blood pressure control and metabolic health.',
  'Reducing sodium intake to under 2,300 mg per day can help bring systolic blood pressure down by up to 5 mmHg.',
  'Stress hormones directly raise blood sugar. Short breathing exercises or mindfulness can help manage daily spikes.',
];

const AI_HEALTH_TIPS_AR = [
  'يساعد شرب كميات كافية من الماء في تنظيم ضغط الدم. احرص على تناول ٨ أكواب على مدار اليوم.',
  'المشي لمدة ٢٠ دقيقة بعد الوجبات يقلل بشكل ملحوظ من مستوى السكر في الدم بعد الأكل.',
  'النوم المنتظم من ٧ إلى ٨ ساعات يومياً يدعم صحة ضغط الدم والتمثيل الغذائي.',
  'تقليل تناول الصوديوم إلى أقل من ٢٬٣٠٠ ملغ يومياً قد يخفض الضغط الانقباضي بمقدار ٥ ملم زئبق.',
  'هرمونات التوتر ترفع نسبة السكر في الدم مباشرة. تمارين التنفس أو التأمل تساعد في التحكم بالارتفاعات اليومية.',
];

export const PatientDashboard: React.FC = () => {
  const navigate = useNavigate();
  const appLook = useAppLook();
  // Phone app only (Parnia's review #4-#10, rezhina 12-11); the website keeps design-principles' Home.
  const appMode = appLook.app;
  // One icon style on Home (rezhina 12-11, second pick): the detailed drawn pictures from the app's Menu, in the app and on
  // the website alike (Parnia's #25: one style).
  const homeArt = (art: AppArtName, size: number) => (
    <span className="cx-home-art shrink-0">
      <AppArt name={art} size={size} />
    </span>
  );
  const { startBooking, bookingSheet } = useStartBooking();
  const { t, i18n } = useTranslation('common');
  const locale = resolveLocale(i18n.language);
  const dtOpts = useCallback(
    (options: Intl.DateTimeFormatOptions) => dateTimeFormatWithNumerals(i18n.language, options),
    [i18n.language]
  );
  const { profile, patientProfile, user } = useAuth();
  const {
    data: dashboardData,
    loading: dashboardLoading,
    error: dashboardError,
    refetch: refetchDashboard,
  } = usePatientDashboard(user?.id, i18n.language);

  const {
    takenDoses,
    isFullyTaken,
    error: medicationLogError,
    markTaken: markMedicationTaken,
  } = useMedicationLogs(user?.id);
  const {
    saving: bpSaving,
    error: bpSaveError,
    clearError: clearBpError,
    recordBloodPressure,
  } = usePatientVitals(user?.id);

  // QA-538: a failed save shows a plain message; the raw error goes to the console only, and nothing is left unhandled.
  const [markTakenFailed, setMarkTakenFailed] = useState(false);
  const handleMarkTaken = async (medicationId: string, doseNumber: number) => {
    setMarkTakenFailed(false);
    try {
      await markMedicationTaken(medicationId, doseNumber);
    } catch {
      setMarkTakenFailed(true);
    }
  };

  useEffect(() => {
    if (dashboardError) console.error('[PatientDashboard] load failed:', dashboardError);
  }, [dashboardError]);
  useEffect(() => {
    if (medicationLogError) console.error('[PatientDashboard] medication log failed:', medicationLogError);
  }, [medicationLogError]);

  const [bpModalOpen, setBpModalOpen] = useState(false);
  const [bpSystolic, setBpSystolic] = useState('');
  const [bpDiastolic, setBpDiastolic] = useState('');
  const [bpValidationError, setBpValidationError] = useState<BloodPressureValidationError | null>(null);
  const bpFieldId = useId();

  const [aiTipIndex, setAiTipIndex] = useState(0);

  const handleRefreshTip = () => {
    setAiTipIndex((prev) => {
      const tips = isArabic ? AI_HEALTH_TIPS_AR : AI_HEALTH_TIPS_EN;
      let next = Math.floor(Math.random() * tips.length);
      if (next === prev && tips.length > 1) next = (prev + 1) % tips.length;
      return next;
    });
  };

  const closeBpModal = () => {
    setBpModalOpen(false);
    setBpSystolic('');
    setBpDiastolic('');
    setBpValidationError(null);
    clearBpError();
  };

  const handleBpSave = async () => {
    const systolic = Number.parseInt(bpSystolic, 10);
    const diastolic = Number.parseInt(bpDiastolic, 10);
    if (!Number.isFinite(systolic) || !Number.isFinite(diastolic)) {
      return;
    }

    const problem = validateBloodPressure(systolic, diastolic);
    if (problem) {
      setBpValidationError(problem);
      return;
    }

    setBpValidationError(null);
    const saved = await recordBloodPressure(systolic, diastolic);
    if (saved) {
      closeBpModal();
      await refetchDashboard();
    }
  };

  // QA-540: Escape closes the blood pressure pop-up, like the page's other pop-ups.
  useEffect(() => {
    if (!bpModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeBpModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // closeBpModal only resets state, so the listener does not need to follow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bpModalOpen]);

  const bpIsComplete =
    Number.isFinite(Number.parseInt(bpSystolic, 10)) && Number.isFinite(Number.parseInt(bpDiastolic, 10));

  const displayName =
    getDisplayName(profile?.full_name, profile?.first_name, user?.email) || t('patient.dashboard.greetingFallback');
  const nextAppointment = dashboardData?.nextAppointment ?? null;
  const medications = dashboardData?.medications ?? [];
  const displayedMedications = medications.slice(0, 3);
  const recentMessages = dashboardData?.recentMessages ?? [];
  const careTeam = dashboardData?.careTeam ?? [];
  // QA-013: three doctors by default, the rest behind "Show all"; the count always covers everyone.
  const [showAllCareTeam, setShowAllCareTeam] = useState(false);
  const visibleCareTeam = showAllCareTeam ? careTeam : careTeam.slice(0, CARE_TEAM_PREVIEW_COUNT);
  const insurance = dashboardData?.insurance ?? null;
  const latestHba1c = dashboardData?.latestHba1c ?? null;
  const previousHba1c = dashboardData?.previousHba1c ?? null;
  const hba1cHistory = dashboardData?.hba1cHistory ?? [];
  const latestBloodPressure = dashboardData?.latestBloodPressure ?? null;
  const bloodPressureHistory = dashboardData?.bloodPressureHistory ?? [];
  const labsSummary = dashboardData?.labsSummary ?? {
    latestResultCount: 0,
    latestStatus: 'none' as const,
    latestRecordedAt: null,
  };
  const isArabic = i18n.language.startsWith('ar');
  const hour = new Date().getHours();
  const greetingEn = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const greetingAr = hour < 12 ? 'صباح الخير' : hour < 18 ? 'مساء الخير' : 'مساء الخير';
  const localCopy = useMemo(
    () =>
      isArabic
        ? {
            greeting: greetingAr,
            dateLocation: 'دبي، الإمارات',
            healthScore: 'مؤشر الصحة',
            adherence: 'المستلمة',
            adherenceSub: 'من إجمالي الوصفات',
            scoreGood: 'جيد',
            scoreFair: 'مقبول',
            scoreAttention: 'يحتاج إلى متابعة',
            noData: '—',
            hba1c: 'HbA1c',
            bloodPressure: 'ضغط الدم',
            lastLabs: 'آخر الفحوصات',
            medicationsLabel: 'الأدوية',
            prediabetic: 'ما قبل السكري',
            diabetesRange: 'نطاق السكري',
            attention: 'تحتاج مراجعة',
            improving: 'يتحسن',
            controlled: 'مسيطر عليه',
            stable: 'مستقر',
            normal: 'طبيعي',
            testsCount: '6 فحوصات',
            todayBadge: 'اليوم',
            mainMedicationsTitle: 'أدوية اليوم',
            takenOf: 'تم أخذ {{taken}} من {{total}}',
            askMore: 'اسأل أكثر',
            quickActions: 'إجراءات سريعة',
            nextDays: '{{count}} أيام',
            insuranceActive: 'نشط',
            insuranceTitle: 'التأمين',
            annualLimitUsed: 'المستخدم من الحد السنوي',
            remaining: 'متبقٍ',
            viewFullDetails: 'عرض التفاصيل ←',
            viewLabResults: 'عرض نتائج المختبر',
            messagesTitle: 'الرسائل',
            newMessages: '{{count}} جديدة',
            newMessage: '+ رسالة جديدة',
            aiTipTitle: 'نصيحة صحية',
            details: 'التفاصيل',
            directions: 'الاتجاهات',
            bookApptShort: 'حجز موعد',
            bookPhoneShort: 'حجز موعد',
            bookDesktop: 'حجز موعد',
            messageShort: 'رسالة',
            labsShort: 'نتائج المختبر',
            aiAssistantShort: 'المساعد الذكي',
            noRecent: 'لا نشاط حديث بعد',
            noMessages: 'لا رسائل جديدة',
            medicationsTitle: 'أدوية اليوم',
            recentTitle: 'النشاط الحديث',
            shortcutsTitle: 'اختصارات سريعة',
            careTeamTitle: 'فريق الرعاية',
            nextLabel: 'التالي',
            lastLabel: 'آخر زيارة',
            noCareTeam: 'سيظهر أعضاء فريق الرعاية بعد مواعيدك ورسائلك مع الأطباء.',
            locationPending: 'سيظهر الموقع داخل تفاصيل الموعد',
            unavailable: 'غير متاح حالياً',
          }
        : {
            greeting: greetingEn,
            dateLocation: 'Dubai, UAE',
            healthScore: 'Health score',
            adherence: 'Collected',
            adherenceSub: 'Of all prescriptions',
            scoreGood: 'Good',
            scoreFair: 'Fair',
            scoreAttention: 'Needs attention',
            noData: '—',
            hba1c: 'HbA1c trend',
            bloodPressure: 'Blood pressure log',
            lastLabs: 'Last labs',
            medicationsLabel: 'Medications',
            prediabetic: 'Pre-diabetic',
            diabetesRange: 'Diabetes range',
            attention: 'Needs review',
            improving: 'Improving',
            controlled: 'Controlled',
            stable: 'Stable',
            normal: 'Normal',
            testsCount: '6 tests',
            todayBadge: 'Today',
            mainMedicationsTitle: "Today's medications",
            takenOf: '{{taken}} of {{total}} taken',
            askMore: 'Ask more',
            quickActions: 'Quick actions',
            nextDays: '{{count}} days',
            insuranceActive: 'Active',
            insuranceTitle: 'Insurance',
            annualLimitUsed: 'Annual limit used',
            remaining: 'remaining',
            viewFullDetails: 'View details →',
            viewLabResults: 'View lab results',
            messagesTitle: 'Messages',
            newMessages: '{{count}} new',
            newMessage: '+ New message',
            aiTipTitle: 'Health tip',
            details: 'Details',
            directions: 'Directions',
            bookApptShort: 'Book',
            bookPhoneShort: 'Book',
            bookDesktop: 'Book appointment',
            messageShort: 'Message',
            labsShort: 'Lab Results',
            aiAssistantShort: 'AI Assistant',
            noRecent: 'No recent activity yet',
            noMessages: 'No new messages',
            medicationsTitle: "Today's medications",
            recentTitle: 'Recent activity',
            shortcutsTitle: 'Quick shortcuts',
            careTeamTitle: appMode ? 'Care team' : 'My care team',
            nextLabel: 'Next',
            lastLabel: 'Last',
            noCareTeam: 'Your care team will appear here once you have doctor appointments or message threads.',
            locationPending: 'Location available in appointment details',
            unavailable: 'Not available yet',
          },
    [isArabic, greetingAr, greetingEn, appMode]
  );
  // English shows the dose as it is written on the prescription ("500 mg"), like the Medications page.
  const medicationLine = (medication: {
    dosage: string | null;
    frequency: string | null;
    duration: string | null;
    detail: string;
    frequencyFromVocab?: string | null;
    durationFromVocab?: string | null;
  }) => {
    const line = formatMedicationDetailLine(t, i18n.language, {
      dosage: medication.dosage,
      frequency: medication.frequency,
      duration: medication.duration,
      detail: medication.detail,
      frequencyFromVocab: medication.frequencyFromVocab ?? undefined,
      durationFromVocab: medication.durationFromVocab ?? undefined,
    });
    if (isArabic || !medication.dosage) return line;
    const canonical = normalizeMedicationDosageValue(medication.dosage);
    return line.startsWith(canonical) ? `${medication.dosage.trim()}${line.slice(canonical.length)}` : line;
  };
  const todayLabel = new Date().toLocaleDateString(
    locale,
    dtOpts({
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  );
  const healthScoreValue = dashboardData?.healthScore ?? null;
  // The score is an unapproved formula, so it is hidden until a clinically approved method exists. Set to true to show it again.
  const SHOW_HEALTH_SCORE = false;
  const adherenceValue = dashboardData?.adherencePercentage ?? null;
  // The label now follows the score.
  const scoreBand =
    healthScoreValue === null
      ? null
      : healthScoreValue >= 80
        ? { label: localCopy.scoreGood, className: 'text-emerald-600' }
        : healthScoreValue >= 60
          ? { label: localCopy.scoreFair, className: 'text-amber-600' }
          : { label: localCopy.scoreAttention, className: 'text-rose-600' };
  // Taken means marked taken today, not dispensed. QA-586 (A-025): every dose of the day, not just one.
  const takenCount = medications.filter((medication) =>
    isFullyTaken(medication.id, markableDosesPerDay(medication.frequency))
  ).length;
  const insuranceProgress =
    insurance?.annualLimit && insurance.annualLimit > 0
      ? Math.min(100, Math.round(((insurance.annualLimitUsed ?? 0) / insurance.annualLimit) * 100))
      : 0;
  const latestHba1cDelta =
    latestHba1c && previousHba1c ? Number((latestHba1c.value - previousHba1c.value).toFixed(1)) : null;
  // Compare the last two readings so the card can report a real direction.
  const previousBloodPressure =
    bloodPressureHistory.length > 1 ? bloodPressureHistory[bloodPressureHistory.length - 2] : null;
  const systolicDelta =
    latestBloodPressure && previousBloodPressure
      ? latestBloodPressure.systolic - previousBloodPressure.systolic
      : null;

  // Redesign: the countdown reads as "Today", "Tomorrow" or "In N days" (calendar days, not 24h blocks).
  const nextAppointmentDayGap = nextAppointment
    ? Math.round(
        (new Date(new Date(nextAppointment.scheduledAt).toDateString()).getTime() -
          new Date(new Date().toDateString()).getTime()) /
          86_400_000
      )
    : 0;
  const nextAppointmentWhen =
    nextAppointmentDayGap <= 0
      ? t('patientUi.when.today', { defaultValue: 'Today' })
      : nextAppointmentDayGap === 1
        ? t('patientUi.when.tomorrow', { defaultValue: 'Tomorrow' })
        : t('patientUi.when.inDays', {
            value: formatLocaleDigits(nextAppointmentDayGap, i18n.language),
            defaultValue: 'In {{value}} days',
          });

  // Shared by the phone and desktop layouts of the Next Appointment card.
  const nextAppointmentDate = nextAppointment ? new Date(nextAppointment.scheduledAt) : new Date();
  const nextAppointmentTime = nextAppointmentDate.toLocaleTimeString(locale, dtOpts({ hour: 'numeric', minute: '2-digit' }));
  const nextAppointmentSpecialty = nextAppointment?.specialty
    ? specialtyLabel(t, i18n.language, nextAppointment.specialty)
    : t('shared.careVisit');
  const nextAppointmentStatusTone = nextAppointment?.status === 'confirmed' ? 'green' : 'teal';
  // QA-537: the place is the doctor's city or "to be confirmed", never the patient's own city or a default city,
  // and Directions only shows when there is a real place to go to.
  const nextAppointmentCity = nextAppointment?.doctorCity?.trim() || null;
  const nextAppointmentPlace =
    nextAppointment?.type === 'virtual'
      ? t('patient.appointments.filterTeleconsult')
      : `${t('patient.appointments.filterInPerson')} · ${
          nextAppointmentCity ?? t('shared.clinicTbd', { defaultValue: 'Clinic location to be confirmed' })
        }`;
  const showNextAppointmentDirections = nextAppointment?.type !== 'virtual' && nextAppointmentCity !== null;
  // QA-536: an active policy does not mean this visit is covered (nothing checks the doctor, network or service),
  // so the line says only what is on file.
  const nextAppointmentCoverage = !insurance
    ? t('patientUi.dashboard.insuranceNone', { defaultValue: 'No insurance linked' })
    : insurance.isActive
      ? t('patientUi.dashboard.insuranceOnFile', {
          insurer: insurance.providerCompany,
          defaultValue: 'Insurance on file: {{insurer}}',
        })
      : t('patientUi.dashboard.insuranceExpired', { defaultValue: 'Insurance expired' });

  const [directionsOpen, setDirectionsOpen] = useState(false);
  const completion = profileCompletion(profile, patientProfile);
  const firstMissing = completion.missing[0] ?? null;
  const avatarInitial = (displayName.trim()[0] ?? '?').toUpperCase();

  // Phone shows a shorter label where one is set (rezhina 2026-12-04: "Book" on iPhone, "Book Appointment" in full on desktop).
  const quickActions: Array<{ icon: ToneIconName; hue: ToneHue; label: string; phoneLabel?: string; to: string }> = [
    {
      icon: 'calendar',
      hue: 'teal',
      label: localCopy.bookDesktop,
      phoneLabel: localCopy.bookPhoneShort,
      to: '/patient/appointments/book',
    },
    { icon: 'chat', hue: 'sky', label: localCopy.messageShort, to: '/patient/messages' },
    { icon: 'lab', hue: 'violet', label: localCopy.labsShort, to: '/patient/lab-results' },
    // Arabic phone: "المساعد" (the full "المساعد الذكي" does not fit the tile below xl).
    { icon: 'bot', hue: 'slate', label: localCopy.aiAssistantShort, phoneLabel: isArabic ? 'المساعد' : undefined, to: '/patient/ai-chat' },
  ];

  const hba1cBadge = latestHba1c
    ? latestHba1c.value >= 6.5
      ? { label: localCopy.diabetesRange, tone: 'red' as const }
      : latestHba1c.value >= 5.7
        ? { label: localCopy.prediabetic, tone: 'amber' as const }
        : { label: localCopy.normal, tone: 'green' as const }
    : null;
  // QA-539: "improving" only when the result went down; an unchanged result says so.
  const hba1cImproved = latestHba1cDelta !== null && latestHba1cDelta < 0;
  const hba1cTrendLabel =
    latestHba1cDelta === 0
      ? t('patientUi.dashboard.hba1cNoChange', { defaultValue: 'No change vs last' })
      : latestHba1cDelta !== null
        ? `${latestHba1cDelta > 0 ? '+' : '−'}${formatLocaleDecimal(Math.abs(latestHba1cDelta), i18n.language)}${localePercentSign(i18n.language)} ${
            isArabic ? 'عن السابق' : 'vs last'
          }`
        : isArabic
          ? 'لا توجد مقارنة سابقة'
          : 'No prior comparison';
  const bpControlled =
    latestBloodPressure !== null &&
    latestBloodPressure.systolic <= BP_SYSTOLIC_LIMIT &&
    latestBloodPressure.diastolic <= BP_DIASTOLIC_LIMIT;
  const bpTrendLabel =
    systolicDelta !== null
      ? `${systolicDelta > 0 ? '+' : ''}${formatLocaleDigits(systolicDelta, i18n.language)} ${isArabic ? 'عن السابق' : 'vs last'}`
      : isArabic
        ? 'لا توجد مقارنة سابقة'
        : 'No prior comparison';
  const insuranceState: { label: string; tone: 'green' | 'grey' | 'amber' } = !insurance
    ? { label: t('patientUi.insurance.notLinked', { defaultValue: 'Not linked' }), tone: 'grey' }
    : insurance.isActive
      ? { label: localCopy.insuranceActive, tone: 'green' }
      : { label: isArabic ? 'منتهي' : 'Expired', tone: 'amber' };
  const aiTip = (isArabic ? AI_HEALTH_TIPS_AR : AI_HEALTH_TIPS_EN)[aiTipIndex] ?? '';
  // QA-010: each chart's range fits its readings (and its reference lines), so nothing is drawn past the edge,
  // and systolic and diastolic share one scale. Reference lines sit at their real values.
  const hba1cValues = hba1cHistory.slice(-6).map((point) => point.value);
  // Phone app (Parnia's review #7): a chart only once there are 2 results to draw a line between.
  const showHba1cChart = !appMode || hba1cValues.length >= 2;
  const hba1cDomain = fitChartDomain(hba1cValues, [HBA1C_TARGET], 0.5, 0.5);
  const hba1cPoints = chartPoints(hba1cValues, HBA1C_CHART_BOX, hba1cDomain);
  const hba1cLinePath = hba1cPoints.length > 1 ? chartLinePath(hba1cPoints) : '';
  const hba1cAreaPath = chartAreaPath(hba1cPoints, HBA1C_CHART_BOX);
  const hba1cTargetY = chartY(HBA1C_TARGET, HBA1C_CHART_BOX, hba1cDomain);
  const bpRecent = bloodPressureHistory.slice(-7);
  const bpDomain = fitChartDomain(
    [...bpRecent.map((point) => point.systolic), ...bpRecent.map((point) => point.diastolic)],
    [BP_SYSTOLIC_LIMIT, BP_DIASTOLIC_LIMIT],
    10,
    10
  );
  const systolicPoints = chartPoints(bpRecent.map((point) => point.systolic), BP_CHART_BOX, bpDomain);
  const showBpChart = !appMode || bpRecent.length >= 2;
  const diastolicPoints = chartPoints(bpRecent.map((point) => point.diastolic), BP_CHART_BOX, bpDomain);
  const systolicChartPath = systolicPoints.length > 1 ? chartLinePath(systolicPoints) : '';
  const diastolicChartPath = diastolicPoints.length > 1 ? chartLinePath(diastolicPoints) : '';
  const systolicLimitY = chartY(BP_SYSTOLIC_LIMIT, BP_CHART_BOX, bpDomain);
  const diastolicLimitY = chartY(BP_DIASTOLIC_LIMIT, BP_CHART_BOX, bpDomain);
  const chartNumber = (value: number) => formatLocaleDecimal(value, i18n.language);
  const formatCompactDate = (value: string) =>
    new Date(value).toLocaleDateString(locale, dtOpts({ month: 'short', day: 'numeric', year: 'numeric' }));
  const genericConversationSubjects = new Set([DEFAULT_CARE_CONVERSATION_SUBJECT.toLowerCase(), 'محادثة رعاية']);


  return (
    <div className="pb-4">
      {dashboardError ? (
        <div className="mb-4 rounded-[14px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800" role="alert">
          <p>{t('patient.dashboard.loadError')}</p>
          <button
            type="button"
            onClick={() => void refetchDashboard()}
            className="mt-2 font-semibold text-amber-900 underline"
          >
            {t('patient.dashboard.tryAgain', { defaultValue: 'Try again' })}
          </button>
        </div>
      ) : null}

      {medicationLogError ? (
        <div className="mb-4 rounded-[14px] border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700" role="alert">
          {markTakenFailed
            ? t('patient.dashboard.markTakenError')
            : t('patient.dashboard.medicationLogsLoadError')}
        </div>
      ) : null}

      {/* Greeting: a light band that fades into the page, fine logo-cyan arcs top-right, profile ring around the initial. */}
      <section className={`cx-home-hero relative isolate -mx-4 -mt-4 overflow-x-clip px-4 ${appMode ? 'pb-2' : 'pb-8'} pt-6 sm:-mx-6 sm:-mt-6 sm:px-6`}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-20 bg-[radial-gradient(90%_120%_at_100%_0%,rgba(165,235,247,0.45)_0%,rgba(207,250,254,0.22)_38%,rgba(255,255,255,0)_70%),linear-gradient(180deg,#fff_0%,rgba(255,255,255,0.6)_45%,rgba(255,255,255,0)_100%)] rtl:scale-x-[-1]"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 400 200"
          preserveAspectRatio="xMaxYMin slice"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-full opacity-[0.82] lg:h-[calc(100%+150px)] w-full [mask-image:linear-gradient(to_bottom,#000_calc(100%_-_80px),transparent_100%),linear-gradient(to_left,#000_50%,transparent_92%)] [mask-composite:intersect] [-webkit-mask-composite:source-in] rtl:scale-x-[-1]"
        >
          <circle cx="372" cy="-30" r="150" fill="none" stroke="#CFFAFE" strokeWidth="22" opacity=".8" />
          <circle cx="372" cy="-30" r="105" fill="none" stroke="#BAE6FD" strokeWidth="10" opacity=".5" />
          <circle cx="372" cy="-30" r="128" fill="none" stroke="#0891B2" strokeWidth="1.5" opacity=".16" />
          <circle cx="372" cy="-30" r="72" fill="none" stroke="#0891B2" strokeWidth="1.5" opacity=".16" />
          <path d="M318 36h12M324 30v12M362 58h7M365.5 54.5v7M352 128h8M356 124v8" stroke="#0078A8" strokeWidth="1.6" strokeLinecap="round" opacity=".38" />
          <circle cx="276" cy="30" r="2" fill="#0891B2" opacity=".4" />
          <circle cx="322" cy="112" r="2" fill="#0891B2" opacity=".4" />
          <circle cx="384" cy="96" r="2" fill="#0891B2" opacity=".4" />
        </svg>

        <div className="relative flex items-center gap-3.5">
          {/* App look: the top-right profile circle is gone there, so this circle opens Profile. */}
          <div
            className={`relative h-[60px] w-[60px] shrink-0 ${appLook.app ? 'cursor-pointer' : ''}`}
            {...(appLook.app
              ? {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': t('nav.profile'),
                  'data-testid': 'app-home-profile',
                  onClick: () => navigate('/patient/profile'),
                  onKeyDown: (event: React.KeyboardEvent) => {
                    if (event.key === 'Enter' || event.key === ' ') navigate('/patient/profile');
                  },
                }
              : {})}
          >
            {/* Phone app: profile progress shows once, on the "Profile % complete" card below (rezhina 12-11). */}
            {appMode ? null : (
              <svg viewBox="0 0 64 64" className="absolute inset-0 h-full w-full" aria-hidden="true">
                <defs>
                  <linearGradient id="dash-profile-ring" x1="0" y1="0" x2="1" y2="1">
                    <stop stopColor="#22D3EE" />
                    <stop offset="1" stopColor="#0078A8" />
                  </linearGradient>
                </defs>
                <circle cx="32" cy="32" r="27" fill="none" stroke="#E0EEF3" strokeWidth="5" />
                <circle
                  cx="32"
                  cy="32"
                  r="27"
                  fill="none"
                  stroke="url(#dash-profile-ring)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeDasharray={`${2 * Math.PI * 27 * (completion.percent / 100)} ${2 * Math.PI * 27}`}
                  transform="rotate(-90 32 32)"
                />
              </svg>
            )}
            <span className={`absolute ${appMode ? 'inset-1' : 'inset-2'} grid place-items-center rounded-full bg-[linear-gradient(145deg,#00B4CC,#005B8E)] text-xl font-bold text-white shadow-[0_0_0_2px_#fff,0_6px_12px_-6px_rgba(0,120,168,0.55)]`}>
              {avatarInitial}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-base text-slate-600">{localCopy.greeting},</p>
            <h1 className={`break-words ${ui.pageTitle}`}>{displayName}</h1>
            <p className="mt-1 break-words text-sm text-slate-600">
              {todayLabel} · {profile?.city?.trim() || localCopy.dateLocation}
            </p>
          </div>
          {SHOW_HEALTH_SCORE ? (
            <div className="hidden rounded-xl border border-slate-100 bg-white px-5 py-3 text-center shadow-sm sm:block">
              <p className="text-[13px] font-medium tracking-wide text-slate-500">{localCopy.healthScore}</p>
              <span className="text-3xl font-bold text-[#0A6A96]">
                {healthScoreValue === null ? localCopy.noData : formatLocaleDigits(healthScoreValue, i18n.language)}
              </span>
              {scoreBand ? <p className={`mt-0.5 text-[13px] font-semibold ${scoreBand.className}`}>{scoreBand.label}</p> : null}
            </div>
          ) : null}
        </div>

        {completion.percent < 100 ? (
          <button
            type="button"
            onClick={() => navigate('/patient/profile')}
            className="relative mt-4 flex min-h-[56px] w-full items-center gap-2.5 rounded-2xl border border-[#D9EEF5] bg-white px-3.5 py-2.5 text-start text-sm text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05),0_12px_22px_-14px_rgba(0,120,168,0.4)] transition hover:border-[#BAE6FD] lg:max-w-xl"
          >
            {/* A progress ring around the number, the same in the app and on the website (rezhina 12-11). */}
            {(
              <span className="relative grid h-11 w-11 shrink-0 place-items-center text-[11px] font-bold text-[#0A3558]">
                <svg viewBox="0 0 44 44" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
                  <circle cx="22" cy="22" r="18" fill="none" strokeWidth="4" className="stroke-[#DCEBF3]" />
                  <circle
                    cx="22"
                    cy="22"
                    r="18"
                    fill="none"
                    stroke="#0078A8"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={`${(2 * Math.PI * 18 * Math.max(0, Math.min(100, completion.percent))) / 100} 200`}
                  />
                </svg>
                <span className="relative">
                  {formatLocaleDigits(completion.percent, i18n.language)}{localePercentSign(i18n.language)}
                </span>
              </span>
            )}
            <span className="min-w-0 flex-1">
              <b className="block font-semibold">
                {t('patientUi.dashboard.profileComplete', {
                  value: formatLocaleDigits(completion.percent, i18n.language),
                  defaultValue: 'Profile {{value}}% complete',
                })}
              </b>
              {firstMissing ? (
                <span className="block text-slate-600">
                  {t(`patientUi.dashboard.profileMissing.${firstMissing}`, { defaultValue: 'Add the missing details to finish' })}
                </span>
              ) : null}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-slate-400 rtl:rotate-180" />
          </button>
        ) : null}
      </section>

      {bookingSheet}
      {/* App look: the four shortcut boxes are left out, because each one repeats something a thumb away:
          Ask CeenAI is in the bar, Book is beside "Next appointment", New message and View lab results are in their own sections below,
          and Messages and Lab results are on the Menu page. Nothing is removed, only not shown twice. */}
      {appLook.look ? null : (
      <>
      <h2 className="sr-only">{localCopy.quickActions}</h2>
      <div className="relative -mt-2 grid grid-cols-4 gap-2.5 sm:gap-3 lg:w-[calc((100%_-_3rem)*2/3_+_1.5rem)]">
        {quickActions.map((action) => (
          <button
            key={action.to}
            type="button"
            onClick={() => (action.to === BOOKING_PATH ? startBooking() : navigate(action.to))}
            className="grid min-h-[100px] content-center justify-items-center gap-2 rounded-[20px] border border-slate-900/[0.04] bg-white px-0.5 py-3 text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05),0_10px_22px_-12px_rgba(15,23,42,0.24)] transition active:translate-y-0.5"
          >
            <ToneIcon name={action.icon} hue={action.hue} size={52} />
            <span className="whitespace-nowrap text-sm font-semibold leading-tight tracking-[-0.01em]">
              {action.phoneLabel ? (
                <>
                  <span className="xl:hidden">{action.phoneLabel}</span>
                  <span className="hidden xl:inline">{action.label}</span>
                </>
              ) : (
                action.label
              )}
            </span>
          </button>
        ))}
      </div>
      </>
      )}

      <div className={`${appMode ? 'relative ' : ''}grid gap-x-6 lg:grid-cols-3`}>
        <div className="cx-home-main min-w-0 lg:col-span-2">
          <SectionHeader
            title={t('patient.dashboard.nextAppointment')}
            action={
              <span className="flex items-baseline gap-4">
                {/* Phone app (Parnia's review #4): one action per section header; booking lives in the card and the Appointments tab */}
                {appLook.look && !appMode && nextAppointment ? (
                  <button
                    type="button"
                    onClick={startBooking}
                    data-testid="app-home-book"
                    className={appointmentUi.link}
                  >
                    {/* the plus sits inside the line of text, so Book and View all share one baseline */}
                    <Plus className="me-1 inline-block h-4 w-4 align-[-2.5px]" />
                    <span className="lg:hidden">{localCopy.bookPhoneShort}</span>
                    <span className="hidden lg:inline">{localCopy.bookDesktop}</span>
                  </button>
                ) : null}
                <button type="button" onClick={() => navigate('/patient/appointments')} className={appointmentUi.link}>
                  {t('patient.dashboard.viewAll')}
                </button>
              </span>
            }
          />
          {dashboardLoading ? (
            <Skeleton className="h-52 w-full rounded-[20px]" />
          ) : nextAppointment ? (
            <div
              className={`${ui.card} px-4 py-3 xl:grid xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center xl:gap-x-4`}
            >
              {/* rezhina 2026-12-04: the same slim card as the Appointments list, no green wash.
                  Phone and narrow desktop: buttons under a thin line. Wide desktop: buttons on the right of the same row, about half the old height.
                  Same button order everywhere, main button last: directions, Reschedule, View details (as on the Appointments list). */}
              <div className="flex min-w-0 items-start gap-3">
                <DateTile date={nextAppointmentDate} language={i18n.language} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-[17px] font-bold leading-tight text-slate-900">{nextAppointmentTime}</p>
                    <span className="ms-auto shrink-0">
                      <StatusPill tone={nextAppointmentStatusTone}>{patientAppointmentStatusLabel(t, nextAppointment.status)}</StatusPill>
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-sm text-slate-600">
                    <b className="font-semibold text-slate-900">{nextAppointment.doctorName}</b>
                    {' · '}
                    {nextAppointmentSpecialty}
                  </p>
                  <p className="mt-0.5 truncate text-[13px] text-slate-500">
                    <span className="font-semibold text-teal-700">{nextAppointmentWhen}</span>
                    {' · '}
                    {nextAppointment.type === 'virtual' ? (
                      <Video className="me-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
                    ) : (
                      <MapPin className="me-1 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
                    )}
                    {nextAppointmentPlace}
                  </p>
                  <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[13px] text-slate-500">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{nextAppointmentCoverage}</span>
                  </p>
                </div>
              </div>
              <div
                className={`mt-2.5 grid ${showNextAppointmentDirections ? 'grid-cols-[40px_1fr_1fr]' : 'grid-cols-2'} gap-2 border-t border-slate-100 pt-2.5 xl:mt-0 xl:flex xl:items-center xl:border-0 xl:pt-0`}
              >
                {showNextAppointmentDirections ? (
                  <button
                    type="button"
                    onClick={() => setDirectionsOpen(true)}
                    aria-label={localCopy.directions}
                    title={localCopy.directions}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-[14px] border border-[#35746E] bg-white text-teal-700 outline-none transition hover:bg-teal-50 focus-visible:ring-[3px] focus-visible:ring-teal-200"
                  >
                    <MapPin className="h-4 w-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => navigate(`/patient/appointments/book?reschedule=${nextAppointment.id}`)}
                  className={`${ui.btnSmallSecondary} whitespace-nowrap`}
                >
                  {t('patient.appointments.reschedule')}
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/patient/appointments/${nextAppointment.id}`)}
                  className={`${appointmentUi.btnSmallPrimary} whitespace-nowrap`}
                >
                  {t('patient.appointments.viewDetails', { defaultValue: 'View details' })}
                </button>
              </div>

            </div>
          ) : (
            <div className={`${ui.cardDashed} flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center`}>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {homeArt('cal', 48)}
                <div className="min-w-0">
                  <b className="block text-base text-slate-900">{t('patientUi.dashboard.noApptTitle', { defaultValue: 'No appointments yet' })}</b>
                  <p className="text-sm text-slate-600">{t('patient.dashboard.noUpcomingBody')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={startBooking}
                className={`${appointmentUi.btnSmallPrimary} w-full shrink-0 sm:w-auto`}
              >
                <Plus className="h-4 w-4" />
                {t('patient.appointments.book')}
              </button>
            </div>
          )}

          {/* App look: on the phone app, Today's medications comes before Health overview (order set in app-look.css). */}
          <div className="cx-home-health">
          <SectionHeader
            title={t('patientUi.dashboard.healthOverview', { defaultValue: 'Health overview' })}
            action={
              <button type="button" onClick={() => navigate('/patient/lab-results')} className={ui.link}>
                {localCopy.viewLabResults}
              </button>
            }
          />
          <div className="grid gap-3 xl:grid-cols-2">
            <div className={ui.card}>
              <div className="flex items-start gap-2.5">
                {homeArt('trend', 48)}
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-slate-900">{localCopy.hba1c}</h3>
                  <p className="text-sm text-slate-600">
                    {isArabic ? `الهدف: أقل من ${formatLocaleDecimal(HBA1C_TARGET, i18n.language, 1)}٪` : 'Target: under 6.5%'}
                  </p>
                </div>
                {/* Phone app (Parnia's review #7): with no result, the one line under the card says so (no extra "No results" chip) */}
                {hba1cBadge ? (
                  <StatusPill tone={hba1cBadge.tone} dot={false}>{hba1cBadge.label}</StatusPill>
                ) : appMode ? null : (
                  <StatusPill tone="grey" dot={false}>{t('patientUi.dashboard.noResults', { defaultValue: 'No results' })}</StatusPill>
                )}
              </div>
              {/* Same row as the Blood Pressure legend, so both cards line up side by side.
                  Phone app (Parnia's review #7): the chart and its legend show only once there are 2 results. */}
              {latestHba1c || showHba1cChart ? (
              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                {latestHba1c ? (
                <span className="flex items-baseline gap-2">
                  <span className="text-lg font-bold text-slate-900">{`${formatLocaleDecimal(latestHba1c.value, i18n.language)}${localePercentSign(i18n.language)}`}</span>
                  <span className="inline-flex items-center gap-1 text-[13px] text-slate-600">
                    {hba1cImproved ? (
                      <TrendingDown className="h-3.5 w-3.5 text-emerald-600" />
                    ) : latestHba1cDelta !== null && latestHba1cDelta > 0 ? (
                      <TrendingUp className="h-3.5 w-3.5" />
                    ) : (
                      <Minus className="h-3.5 w-3.5" />
                    )}
                    {hba1cTrendLabel}
                    {hba1cImproved ? ` · ${localCopy.improving}` : ''}
                  </span>
                </span>
                ) : (
                  <span />
                )}
                {showHba1cChart ? (
                <span className="flex gap-2.5 whitespace-nowrap text-[13px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block h-[3px] w-3.5 rounded bg-[#7C5CDB]" />
                    {isArabic ? 'نتائجك' : 'Your results'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block w-3.5 border-t-2 border-dashed border-[#E39A3B]" />
                    {isArabic ? 'الهدف' : 'Target'}
                  </span>
                </span>
                ) : null}
              </div>
              ) : null}
              {showHba1cChart ? (
              <div className="cx-home-chart my-2.5 h-36 rounded-[14px] bg-gradient-to-b from-[#F3F0FF] to-[#FAF8FF] p-2">
                {/* Time runs left to right in both languages, like the page's other charts. */}
                <svg
                  viewBox={`0 0 ${HBA1C_CHART_BOX.width} ${HBA1C_CHART_BOX.height}`}
                  className="h-full w-full"
                  direction="ltr"
                  role="img"
                  aria-label={localCopy.hba1c}
                >
                  <defs>
                    <linearGradient id="hba1c-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#7C5CDB" stopOpacity="0.18" />
                      <stop offset="100%" stopColor="#7C5CDB" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  {hba1cAreaPath ? <path d={hba1cAreaPath} fill="url(#hba1c-fill)" /> : null}
                  <line
                    x1={HBA1C_CHART_BOX.padLeft}
                    y1={hba1cTargetY}
                    x2={HBA1C_CHART_BOX.width - HBA1C_CHART_BOX.padRight}
                    y2={hba1cTargetY}
                    stroke="#E39A3B"
                    strokeDasharray="6 6"
                    strokeWidth="2"
                  />
                  <text
                    x={HBA1C_CHART_BOX.width - HBA1C_CHART_BOX.padRight + 8}
                    y={hba1cTargetY + 7}
                    fontSize="20"
                    fontWeight="700"
                    fill="#B4641B"
                  >
                    {`${chartNumber(HBA1C_TARGET)}${localePercentSign(i18n.language)}`}
                  </text>
                  {hba1cLinePath ? <path d={hba1cLinePath} fill="none" stroke="#7C5CDB" strokeWidth="3" /> : null}
                  {hba1cPoints.map((point, index) => (
                    <g key={index}>
                      <circle cx={point.x} cy={point.y} r="6" fill="#ffffff" stroke="#7C5CDB" strokeWidth="3" />
                      <text x={point.x} y={point.y - 14} fontSize="20" fontWeight="600" fill="#0f766e" textAnchor="middle">
                        {chartNumber(point.value)}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
              ) : null}
              <p className={`${appMode ? 'mt-3 ' : ''}flex min-h-[40px] items-center text-sm leading-snug text-slate-600`}>
                {latestHba1c
                  ? isArabic
                    ? `آخر قراءة هي ${formatLocaleDecimal(latestHba1c.value, i18n.language)}${localeUnit(latestHba1c.unit ?? '%', i18n.language)}${
                        hba1cImproved ? ' مع تحسن مقارنة بالقراءة السابقة.' : '.'
                      }`
                    : `Latest reading is ${formatLocaleDecimal(latestHba1c.value, i18n.language)}${latestHba1c.unit ?? '%'}${
                        hba1cImproved ? ', improving versus the previous result.' : '.'
                      }`
                  : isArabic
                    ? 'لا توجد نتائج HbA1c بعد.'
                    : 'No HbA1c results yet.'}
              </p>
            </div>

            <div className={ui.card}>
              <div className="flex items-start gap-2.5">
                {homeArt('bp', 48)}
                <div className="min-w-0 flex-1">
                  <h3 className="whitespace-nowrap text-base font-semibold text-slate-900">{localCopy.bloodPressure}</h3>
                  <p className="text-sm text-slate-600">
                    {isArabic ? 'أحدث القراءات · متابعة منزلية' : 'Recent readings · home monitoring'}
                  </p>
                </div>
                {latestBloodPressure ? (
                  <StatusPill tone={bpControlled ? 'green' : 'amber'} dot={false}>
                    {bpControlled ? localCopy.controlled : localCopy.attention}
                  </StatusPill>
                ) : null}
              </div>
              {/* Phone app (Parnia's review #7): like HbA1c, the chart and its legend show only once there are 2 readings. */}
              {latestBloodPressure || showBpChart ? (
              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                {latestBloodPressure ? (
                  <span className="flex items-baseline gap-2">
                    <span className="text-lg font-bold text-slate-900">
                      {`${formatLocaleDigits(latestBloodPressure.systolic, i18n.language)}/${formatLocaleDigits(
                        latestBloodPressure.diastolic,
                        i18n.language
                      )}`}
                    </span>
                    <span className="text-[13px] text-slate-600">{bpTrendLabel}</span>
                  </span>
                ) : (
                  <span />
                )}
                {showBpChart ? (
                <span className="flex gap-2.5 whitespace-nowrap text-[13px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block h-[3px] w-3.5 rounded bg-[#E5484D]" />
                    {isArabic ? 'انقباضي' : 'Systolic'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="inline-block h-[3px] w-3.5 rounded bg-[#2E6BD6]" />
                    {isArabic ? 'انبساطي' : 'Diastolic'}
                  </span>
                </span>
                ) : null}
              </div>
              ) : null}
              {showBpChart ? (
              <div className="cx-home-chart my-2.5 h-36 rounded-[14px] bg-slate-50 p-2">
                {/* One scale for both lines; dashed lines mark 130 and 85, the limits used for "within the controlled range" below.
                    The latest reading is labelled to the left of its dot so it never runs into the 130/85 labels. */}
                <svg
                  viewBox={`0 0 ${BP_CHART_BOX.width} ${BP_CHART_BOX.height}`}
                  className="h-full w-full"
                  direction="ltr"
                  role="img"
                  aria-label={localCopy.bloodPressure}
                >
                  {[
                    { y: systolicLimitY, value: BP_SYSTOLIC_LIMIT },
                    { y: diastolicLimitY, value: BP_DIASTOLIC_LIMIT },
                  ].map((limit) => (
                    <g key={limit.value}>
                      <line
                        x1={BP_CHART_BOX.padLeft}
                        y1={limit.y}
                        x2={BP_CHART_BOX.width - BP_CHART_BOX.padRight}
                        y2={limit.y}
                        stroke="#E39A3B"
                        strokeDasharray="6 6"
                        strokeWidth="2"
                      />
                      <text x={BP_CHART_BOX.width - BP_CHART_BOX.padRight + 8} y={limit.y + 7} fontSize="20" fontWeight="700" fill="#B4641B">
                        {formatLocaleDigits(limit.value, i18n.language)}
                      </text>
                    </g>
                  ))}
                  {systolicChartPath ? <path d={systolicChartPath} fill="none" stroke="#f43f5e" strokeWidth="3" /> : null}
                  {diastolicChartPath ? <path d={diastolicChartPath} fill="none" stroke="#3b82f6" strokeWidth="3" /> : null}
                  {systolicPoints.map((point, index) => (
                    <circle key={`s${index}`} cx={point.x} cy={point.y} r="5" fill="#ffffff" stroke="#f43f5e" strokeWidth="3" />
                  ))}
                  {diastolicPoints.map((point, index) => (
                    <circle key={`d${index}`} cx={point.x} cy={point.y} r="5" fill="#ffffff" stroke="#3b82f6" strokeWidth="3" />
                  ))}
                  {systolicPoints.length > 0 ? (
                    <text
                      x={systolicPoints[systolicPoints.length - 1].x - 10}
                      y={systolicPoints[systolicPoints.length - 1].y - 12}
                      fontSize="20"
                      fontWeight="600"
                      fill="#e11d48"
                      textAnchor="end"
                    >
                      {formatLocaleDigits(systolicPoints[systolicPoints.length - 1].value, i18n.language)}
                    </text>
                  ) : null}
                  {diastolicPoints.length > 0 ? (
                    <text
                      x={diastolicPoints[diastolicPoints.length - 1].x - 10}
                      y={diastolicPoints[diastolicPoints.length - 1].y + 26}
                      fontSize="20"
                      fontWeight="600"
                      fill="#2563eb"
                      textAnchor="end"
                    >
                      {formatLocaleDigits(diastolicPoints[diastolicPoints.length - 1].value, i18n.language)}
                    </text>
                  ) : null}
                </svg>
              </div>
              ) : null}
              <div className={`${appMode ? 'mt-3 ' : ''}flex items-center justify-between gap-2.5`}>
                {/* The line describes the latest reading, so with none there is nothing to say, and green is reserved for the controlled case. */}
                {latestBloodPressure ? (
                  <span className={`text-sm font-semibold ${bpControlled ? 'text-emerald-600' : 'text-amber-700'}`}>
                    {bpControlled
                      ? isArabic
                        ? 'آخر قراءة ضمن النطاق المتحكم به'
                        : 'Latest reading is within the controlled range'
                      : isArabic
                        ? 'آخر قراءة تحتاج متابعة'
                        : 'Latest reading needs follow-up'}
                  </span>
                ) : (
                  <span className="text-sm text-slate-600">
                    {isArabic ? 'لا توجد قراءات ضغط دم مسجلة بعد.' : 'No readings recorded yet.'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setBpModalOpen(true)}
                  // Phone app (Parnia's review #8): a normal action is never pink-red (red is for errors and out-of-range values)
                  className={
                    appMode
                      ? `${appointmentUi.btnSmallSecondary} shrink-0 whitespace-nowrap`
                      : 'inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[14px] border border-[#F3C5CF] bg-[#FDECEF] px-3 text-sm font-semibold text-[#B3284B] transition hover:bg-[#FBDDE3]'
                  }
                >
                  <Plus className="h-4 w-4" />
                  {isArabic ? 'إضافة قراءة' : 'Add reading'}
                </button>
              </div>
            </div>

            <div className={`${ui.card} xl:col-span-2`}>
              <div className="flex items-start gap-2.5">
                {homeArt('tube', 48)}
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-slate-900">{localCopy.lastLabs}</h3>
                  <p className="text-sm text-slate-600">
                    {labsSummary.latestRecordedAt
                      ? `${formatCompactDate(labsSummary.latestRecordedAt)}${
                          labsSummary.latestResultCount > 0
                            ? ` · ${t('patient.labResults.shareTestCount', { count: labsSummary.latestResultCount }).replace(
                                String(labsSummary.latestResultCount),
                                formatLocaleDigits(labsSummary.latestResultCount, i18n.language),
                              )}`
                            : ''
                        }`
                      : t('patientUi.dashboard.labsEmpty', {
                          defaultValue: 'Your latest lab results will show here when your lab sends them.',
                        })}
                  </p>
                </div>
                {labsSummary.latestStatus === 'attention' ? (
                  <StatusPill tone="amber" dot={false}>{localCopy.attention}</StatusPill>
                ) : labsSummary.latestStatus === 'normal' ? (
                  <StatusPill tone="green" dot={false}>{localCopy.normal}</StatusPill>
                ) : appMode ? null : (
                  <StatusPill tone="grey" dot={false}>{t('patientUi.dashboard.noResults', { defaultValue: 'No results' })}</StatusPill>
                )}
              </div>
            </div>
          </div>

          </div>
          <div className="cx-home-meds">
          <SectionHeader
            title={localCopy.mainMedicationsTitle}
            action={
              <button type="button" onClick={() => navigate('/patient/prescriptions')} className={ui.link}>
                {t('patient.dashboard.viewAll')}
              </button>
            }
          />
          {/* Phone app (Parnia's review #5): no lone amber stripe; #6: with no medications the card is one compact row
              with one action, instead of three ways of saying "none". The website keeps its card. */}
          {appMode && !dashboardLoading && medications.length === 0 ? (
            <div className={`${ui.card} grid gap-3`}>
              <div className="flex min-w-0 items-center gap-3">
                {homeArt('pill', 48)}
                <b className="min-w-0 flex-1 text-base text-slate-900">
                  {t('patientUi.dashboard.noMedsYet', { defaultValue: 'No medications yet' })}
                </b>
              </div>
              <button
                type="button"
                onClick={() => navigate('/patient/prescriptions?add=1')}
                className={`${appointmentUi.btnSmallPrimary} w-full`}
              >
                <Plus className="h-4 w-4" />
                {t('patient.prescriptions.reportedAdd')}
              </button>
            </div>
          ) : (
          <div className={appMode ? ui.card : `${ui.card} border-s-4 border-s-[#F5C07C]`}>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="grid gap-px rounded-[14px] border border-slate-200 bg-slate-50 px-3 py-2.5">
                <span className="text-[13px] font-semibold text-slate-600">{t('patientUi.dashboard.takenToday', { defaultValue: 'Taken today' })}</span>
                <b className="text-lg font-bold leading-tight text-slate-900">
                  {medications.length > 0
                    ? `${formatLocaleDigits(takenCount, i18n.language)}/${formatLocaleDigits(medications.length, i18n.language)}`
                    : formatLocaleDigits(0, i18n.language)}
                </b>
                <small className="text-[13px] text-slate-500">
                  {medications.length > 0
                    ? localCopy.takenOf
                        .replace('{{taken}}', formatLocaleDigits(takenCount, i18n.language))
                        .replace('{{total}}', formatLocaleDigits(medications.length, i18n.language))
                    : t('patientUi.dashboard.noneDue', { defaultValue: 'None due today' })}
                </small>
              </div>
              <div className="grid gap-px rounded-[14px] border border-slate-200 bg-slate-50 px-3 py-2.5">
                <span className="text-[13px] font-semibold text-slate-600">{localCopy.adherence}</span>
                <b className="text-lg font-bold leading-tight text-slate-900">
                  {adherenceValue === null ? localCopy.noData : `${formatLocaleDigits(adherenceValue, i18n.language)}${localePercentSign(i18n.language)}`}
                </b>
                <small className="text-[13px] text-slate-500">{localCopy.adherenceSub}</small>
              </div>
            </div>

            {dashboardLoading ? (
              <div className="mt-3 space-y-2">
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>
            ) : medications.length > 0 ? (
              <div className="mt-3 divide-y divide-slate-100">
                {displayedMedications.map((medication) => {
                  // Taken means marked taken today, not dispensed. QA-586 (A-025): each dose is its own mark,
                  // so a twice-daily medicine stays open until the second dose is marked too.
                  const dosesPerDay = markableDosesPerDay(medication.frequency);
                  const markedDoses = takenDoses(medication.id);
                  let nextDose = 1;
                  while (markedDoses.has(nextDose)) nextDose += 1;
                  const isTaken = nextDose > dosesPerDay;
                  return (
                    <div key={medication.id} className="flex items-center gap-3 py-3">
                      {homeArt('capsule', 44)}
                      <div className="min-w-0 flex-1">
                        <div className="text-base font-semibold text-slate-900">
                          <MedicationNameDisplay
                            canonicalName={medication.medicationName}
                            localizedName={medication.medicationNameAr}
                            language={i18n.language ?? 'en'}
                            primaryClassName="inline"
                            secondaryClassName="inline ms-1 text-sm font-normal text-slate-500"
                          />
                        </div>
                        <p className="mt-0.5 text-sm text-slate-600">
                          {medicationLine(medication)}
                        </p>
                      </div>
                      {isTaken ? (
                        <StatusPill tone="green">
                          <CheckCircle2 className="-ms-1 h-3.5 w-3.5" />
                          {isArabic ? 'تم التناول' : 'Taken'}
                        </StatusPill>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleMarkTaken(medication.id, nextDose)}
                          aria-label={
                            dosesPerDay > 1
                              ? t('patient.dashboard.markDoseTakenLabel', {
                                  dose: formatLocaleDigits(nextDose, i18n.language),
                                  total: formatLocaleDigits(dosesPerDay, i18n.language),
                                  name: medication.medicationName,
                                })
                              : undefined
                          }
                          // Website: Medications lighter golden amber, same as Mark taken on the Medications page (rezhina 2026-12-07, option I).
                          // Phone app (Parnia's review #10): one action colour on Home (teal); the section colour stays on the picture.
                          className={
                            appMode
                              ? `${appointmentUi.btnSmallPrimary} shrink-0 whitespace-nowrap`
                              : 'inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[14px] bg-gradient-to-b from-[#D99A2E] to-[#B98020] px-3 text-sm font-semibold text-white transition hover:from-[#CF9028] hover:to-[#AE771C]'
                          }
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          {dosesPerDay > 1
                            ? t('patient.dashboard.markDoseTaken', {
                                dose: formatLocaleDigits(nextDose, i18n.language),
                                total: formatLocaleDigits(dosesPerDay, i18n.language),
                              })
                            : isArabic
                              ? 'سجّل التناول'
                              : 'Mark taken'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : appLook.look ? (
              // App look: the same empty layout as the other Home boxes (picture beside the words).
              <div className="flex min-w-0 items-center gap-3 pt-3">
                {homeArt('pill', 48)}
                <div className="min-w-0">
                  <b className="block text-base text-slate-900">{t('patient.dashboard.noMedTitle')}</b>
                  <p className="text-sm text-slate-600">{t('patient.dashboard.noMedBody')}</p>
                </div>
              </div>
            ) : (
              <div className="grid justify-items-center gap-1.5 px-2 pb-1.5 pt-5 text-center">
                {homeArt('pill', 48)}
                <b className="text-[17px] text-slate-900">{t('patient.dashboard.noMedTitle')}</b>
                <p className="max-w-[280px] text-sm leading-relaxed text-slate-600">{t('patient.dashboard.noMedBody')}</p>
              </div>
            )}
          </div>
          )}
          </div>
        </div>

        <div className="min-w-0">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-2">
                {localCopy.messagesTitle}
                <StatusPill tone="grey" dot={false}>
                  {localCopy.newMessages.replace(
                    '{{count}}',
                    formatLocaleDigits(dashboardData?.unreadMessagesCount ?? 0, i18n.language)
                  )}
                </StatusPill>
              </span>
            }
          />
          <div className={ui.card}>
            {dashboardLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : recentMessages.length > 0 ? (
              <div className="space-y-2">
                {recentMessages.map((msg) => {
                  const normalizedSubject = msg.subject?.trim().toLowerCase() ?? '';
                  const messageTitle =
                    !normalizedSubject || genericConversationSubjects.has(normalizedSubject)
                      ? msg.senderName
                      : msg.subject ?? msg.senderName;
                  const messagePreview = getMessagePreviewText(msg.body || '').trim() || localCopy.noMessages;
                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => navigate(`/patient/messages/${msg.conversationId}`)}
                      className={`block w-full rounded-[14px] p-3 text-start transition ${
                        !msg.isRead ? 'border border-sky-100 bg-[#F1F7FE] hover:bg-[#E8F3FD]' : 'bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <span className="mb-0.5 flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          {!msg.isRead ? <span className="h-2 w-2 shrink-0 rounded-full bg-[#1E6FD9]" /> : null}
                          <span className={`truncate text-sm ${!msg.isRead ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'}`}>
                            {messageTitle}
                          </span>
                        </span>
                        <span className={`shrink-0 text-[13px] ${!msg.isRead ? 'font-semibold text-[#1E6FD9]' : 'text-slate-500'}`}>
                          {formatRelativeTime(t, msg.sentAt)}
                        </span>
                      </span>
                      <span className={`line-clamp-2 block text-sm ${!msg.isRead ? 'font-medium text-slate-700' : 'text-slate-600'}`}>
                        <bdi>{messagePreview}</bdi>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-3.5">
                {homeArt('chat', 48)}
                <div>
                  <b className="text-base text-slate-900">{t('patientUi.dashboard.noConversations', { defaultValue: 'No conversations yet' })}</b>
                  <p className="text-sm leading-snug text-slate-600">
                    {t('patientUi.dashboard.noConversationsBody', {
                      defaultValue: 'Start a secure conversation with a doctor from your care team.',
                    })}
                  </p>
                </div>
              </div>
            )}
            {/* Website: same look as New message on the Messages page: white with a sky-blue edge (review 7A).
                Phone app (Parnia's review #10): Home's secondary actions share one plain style. */}
            <button
              type="button"
              onClick={() => navigate('/patient/messages')}
              className={
                appMode
                  ? `${appointmentUi.btnSmallSecondary} mt-3 w-full`
                  : 'mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-[#8DBAF0] bg-white px-3.5 text-sm font-semibold text-[#1A5CB8] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition hover:bg-[#F1F7FE] outline-none focus-visible:ring-[3px] focus-visible:ring-[#E3EFFD]'
              }
            >
              <Plus className="h-[18px] w-[18px]" />
              {localCopy.newMessage.replace('+ ', '')}
            </button>
          </div>

          <SectionHeader
            title={localCopy.careTeamTitle}
            action={
              careTeam.length > CARE_TEAM_PREVIEW_COUNT ? (
                <button
                  type="button"
                  data-testid="care-team-toggle"
                  aria-expanded={showAllCareTeam}
                  onClick={() => setShowAllCareTeam((value) => !value)}
                  className={ui.link}
                >
                  {showAllCareTeam
                    ? t('patient.dashboard.careTeamShowFewer')
                    : t('patient.dashboard.careTeamShowAll', { total: formatLocaleDigits(careTeam.length, i18n.language) })}
                </button>
              ) : careTeam.length > 0 ? (
                <span className="text-[13px] text-slate-500">{careTeamCountLabel(careTeam.length, i18n.language)}</span>
              ) : null
            }
          />
          {dashboardLoading ? (
            <div className="flex gap-3">
              <Skeleton className="h-44 w-40 rounded-[20px]" />
              <Skeleton className="h-44 w-40 rounded-[20px]" />
            </div>
          ) : (
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 pt-0.5 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
              {visibleCareTeam.map((member) => (
                <div
                  key={member.doctorId}
                  data-testid="care-team-member"
                  className="grid w-[168px] shrink-0 justify-items-center gap-1 rounded-[20px] border border-slate-900/[0.04] bg-white px-2.5 py-4 text-center shadow-[0_1px_2px_rgba(15,23,42,0.05),0_6px_16px_-6px_rgba(15,23,42,0.10)]"
                >
                  <InitialsAvatar name={member.doctorName} seed={member.doctorId} />
                  <b className="mt-1 line-clamp-2 text-sm leading-snug text-slate-900">{member.doctorName}</b>
                  <span className="line-clamp-1 text-[13px] text-slate-600">{member.specialty ? specialtyLabel(t, i18n.language, member.specialty) : t('shared.careVisit')}</span>
                  <span className="line-clamp-1 inline-flex items-center gap-1 text-[13px] text-slate-500">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {member.doctorCity || localCopy.locationPending}
                  </span>
                  {member.nextAppointmentAt || member.lastAppointmentAt ? (
                    <span className="text-[13px] text-slate-600">
                      {member.nextAppointmentAt ? (
                        <>
                          {localCopy.nextLabel}:{' '}
                          <span className="font-semibold text-teal-700">{formatCompactDate(member.nextAppointmentAt)}</span>
                        </>
                      ) : (
                        <>
                          {localCopy.lastLabel}:{' '}
                          <span className="font-medium text-slate-700">{formatCompactDate(member.lastAppointmentAt!)}</span>
                        </>
                      )}
                    </span>
                  ) : null}
                  <div className="mt-2 grid w-full gap-1.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/patient/messages?doctor=${member.doctorId}`)}
                      aria-label={`${localCopy.messageShort} ${member.doctorName}`}
                      className={appMode ? `${appointmentUi.btnSmallPrimary} whitespace-nowrap px-2` : 'inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[14px] bg-[#1E6FD9] px-2 text-sm font-semibold text-white transition hover:bg-[#1A5CB8]'}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {localCopy.messageShort}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/patient/appointments/book?doctor=${member.doctorId}`)}
                      aria-label={`${localCopy.bookApptShort} ${member.doctorName}`}
                      className={appMode ? `${appointmentUi.btnSmallSecondary} whitespace-nowrap px-2` : 'inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[14px] px-2 border border-teal-200 bg-white text-sm font-semibold text-teal-700 transition hover:bg-teal-50'}
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      {localCopy.bookApptShort}
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={startBooking}
                className={`grid ${careTeam.length === 0 ? 'w-full' : 'w-[140px]'} shrink-0 content-center justify-items-center gap-1 rounded-[20px] border-[1.5px] border-dashed border-[#9CCFE6] bg-[#F1F8FC] px-2.5 py-4 text-center text-sm text-slate-900`}
              >
                <span className="mb-1">{homeArt('doctor', 56)}</span>
                <b>{t('patientUi.dashboard.findDoctor', { defaultValue: 'Find a doctor' })}</b>
                <span className="text-[13px] leading-snug text-slate-600">
                  {careTeam.length > 0
                    ? t('patientUi.dashboard.addAnother', { defaultValue: 'Add another' })
                    : localCopy.noCareTeam}
                </span>
              </button>
            </div>
          )}

          {/* App look: the box already says Insurance, so the same word is not shown twice above it. */}
          {appLook.look ? null : <SectionHeader title={localCopy.insuranceTitle} />}
          {/* Phone app (Parnia's review #9): with no insurance linked, one empty state with one button (no empty card, no bar) */}
          {appMode && !dashboardLoading && !insurance ? (
            <div className={`${ui.card} grid gap-3`}>
              <div className="flex min-w-0 items-center gap-3">
                {homeArt('shield', 48)}
                <b className="min-w-0 flex-1 text-base text-slate-900">
                  {t('patientUi.dashboard.addInsurance', { defaultValue: 'Add your insurance' })}
                </b>
              </div>
              <button
                type="button"
                onClick={() => navigate('/patient/insurance')}
                className={`${appointmentUi.btnSmallSecondary} w-full`}
              >
                {localCopy.viewFullDetails.replace(/\s*[←→]\s*$/, '')}
              </button>
            </div>
          ) : (
          <div className={ui.card}>
            <div className="mb-3 flex items-center gap-3">
              {homeArt('shield', 44)}
              <b className="flex-1 text-[17px] text-slate-900">{localCopy.insuranceTitle}</b>
              <StatusPill tone={insuranceState.tone} dot={insuranceState.tone !== 'grey'}>
                {insuranceState.label}
              </StatusPill>
            </div>
            {/* A smaller copy of the card on My Insurance: same colours, lettering and layout, fewer lines (review 8A). */}
            <div
              className="relative overflow-hidden rounded-[18px] p-4 text-white"
              style={{
                background:
                  'radial-gradient(45% 65% at 100% 100%, rgba(34,211,238,0.7) 0%, rgba(34,211,238,0) 100%), linear-gradient(135deg, #1E3A5F 0%, #1D4ED8 100%)',
                boxShadow: '0 12px 22px -14px rgba(30,58,95,0.6)',
              }}
            >
              <div className="absolute -bottom-8 -end-8 h-32 w-32 rounded-full bg-white/10" aria-hidden="true" />
              <div className="relative mb-3 flex items-start gap-2">
                <span className="min-w-0 flex-1 text-sm font-bold leading-snug">
                  {insurance?.providerCompany ?? (isArabic ? 'لا يوجد مزوّد تأمين' : 'No insurer on file')}
                </span>
                <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-white/20 text-[13px] font-bold">
                  {insurance?.providerCompany?.charAt(0).toUpperCase() ?? 'C'}
                </span>
              </div>
              <div className="relative font-mono text-sm font-bold uppercase tracking-[0.16em]">
                {profile?.full_name ?? user?.email ?? displayName}
              </div>
              <div className="relative mt-0.5 font-mono text-xs text-white/70">
                {t('patient.insurance.member')}: {insurance?.memberId ?? insurance?.policyNumber ?? '—'}
              </div>
              <div className="relative mt-2.5 flex items-end justify-between gap-3">
                <span className="min-w-0 text-[15px] font-bold text-amber-300">
                  {insurance?.planName ?? (isArabic ? 'لا توجد خطة مرتبطة' : 'No linked plan yet')}
                </span>
                {insurance?.validUntil ? (
                  <span className="shrink-0 text-end text-xs text-white/70">
                    <span className="block">{t('patient.insurance.validUntil')}</span>
                    <span className="block font-mono text-[13px] font-bold text-white">{formatCompactDate(insurance.validUntil)}</span>
                  </span>
                ) : null}
              </div>
            </div>
            <div className="mb-2 mt-3.5 flex justify-between gap-2.5 text-sm text-slate-600">
              <span>{localCopy.annualLimitUsed}</span>
              <b className="text-slate-900">
                {insurance && insurance.annualLimit !== null
                  ? `AED ${formatLocaleGrouped(insurance.annualLimitUsed ?? 0, i18n.language)} / ${formatLocaleGrouped(
                      insurance.annualLimit,
                      i18n.language
                    )}`
                  : isArabic
                    ? 'لا توجد بيانات حد سنوي'
                    : 'No annual limit data'}
              </b>
            </div>
            <div className="h-2 overflow-hidden rounded bg-slate-200">
              <div className="h-full rounded bg-gradient-to-r from-[#1E3A5F] to-[#1D4ED8]" style={{ width: `${insuranceProgress}%` }} />
            </div>
            <p className="mt-1.5 text-sm text-slate-600">
              {insurance && insurance.remainingAmount !== null
                ? `AED ${formatLocaleGrouped(insurance.remainingAmount, i18n.language)} ${localCopy.remaining}`
                : isArabic
                  ? 'لا توجد قيمة متبقية متاحة'
                  : 'No remaining value available'}
            </p>
            <div className="mt-3 flex justify-center border-t border-slate-100 pt-2">
              <button type="button" onClick={() => navigate('/patient/insurance')} className={`${ui.btnGhost} px-1`}>
                {localCopy.viewFullDetails.replace(/\s*[←→]\s*$/, '')}
                <ArrowRight className="h-4 w-4 rtl:rotate-180" />
              </button>
            </div>
          </div>
          )}

          <div className={`${ui.card} mt-6 border-[#D3ECF7]`}>
            <div className="flex items-start gap-3.5">
              {homeArt('bulb', 48)}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-[#0A6A96]">{localCopy.aiTipTitle}</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-800">{aiTip}</p>
                <div className="mt-3 flex items-center gap-2.5">
                  <button type="button" onClick={() => navigate('/patient/ai-chat')} className={appMode ? appointmentUi.btnSmallPrimary : ui.btnSmallPrimary}>
                    {localCopy.askMore}
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshTip}
                    title={isArabic ? 'نصيحة أخرى' : 'Another tip'}
                    aria-label={isArabic ? 'نصيحة أخرى' : 'Another tip'}
                    className="grid h-12 w-12 place-items-center rounded-[14px] text-[#0A6A96] transition hover:bg-[#EAF5FB]"
                  >
                    <RefreshCw className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {directionsOpen && nextAppointment && nextAppointmentCity ? (
        <DirectionsSheet
          placeName={nextAppointment.doctorName}
          address={nextAppointmentCity}
          onClose={() => setDirectionsOpen(false)}
        />
      ) : null}
      {/* QA-104: placed at the top level of the page, so an animated section can't trap the full-screen layer. */}
      {bpModalOpen ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4 sheet-backdrop"
          onClick={closeBpModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${bpFieldId}-title`}
            className="my-auto max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-5 shadow-xl sheet-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-rose-50">
                  <Heart className="h-4 w-4 text-rose-500" />
                </div>
                <h2 id={`${bpFieldId}-title`} className="text-[17px] font-bold text-slate-900">
                  {isArabic ? 'إضافة قراءة ضغط الدم' : 'Add blood pressure reading'}
                </h2>
              </div>
              <button
                type="button"
                onClick={closeBpModal}
                aria-label={t('patientUi.close', { defaultValue: 'Close' })}
                className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-900 transition hover:bg-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor={`${bpFieldId}-systolic`} className={`mb-1.5 block ${ui.fieldLabel}`}>
                  {isArabic ? 'الضغط الانقباضي (mmHg)' : 'Systolic (mmHg)'}
                </label>
                <input
                  id={`${bpFieldId}-systolic`}
                  type="number"
                  min={60}
                  max={250}
                  placeholder={isArabic ? 'مثال: 120' : 'e.g. 120'}
                  value={bpSystolic}
                  onChange={(e) => setBpSystolic(e.target.value)}
                  className={ui.input}
                />
              </div>
              <div>
                <label htmlFor={`${bpFieldId}-diastolic`} className={`mb-1.5 block ${ui.fieldLabel}`}>
                  {isArabic ? 'الضغط الانبساطي (mmHg)' : 'Diastolic (mmHg)'}
                </label>
                <input
                  id={`${bpFieldId}-diastolic`}
                  type="number"
                  min={40}
                  max={150}
                  placeholder={isArabic ? 'مثال: 80' : 'e.g. 80'}
                  value={bpDiastolic}
                  onChange={(e) => setBpDiastolic(e.target.value)}
                  className={ui.input}
                />
              </div>
              {bpValidationError || bpSaveError ? (
                <p className="rounded-[14px] bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700" role="alert">
                  {bpValidationError === 'systolicRange'
                    ? isArabic
                      ? `أدخل ضغطاً انقباضياً بين ${formatLocaleDigits(BP_LIMITS.systolicMin, i18n.language)} و${formatLocaleDigits(BP_LIMITS.systolicMax, i18n.language)}.`
                      : `Enter a systolic value between ${formatLocaleDigits(BP_LIMITS.systolicMin, i18n.language)} and ${formatLocaleDigits(BP_LIMITS.systolicMax, i18n.language)}.`
                    : bpValidationError === 'diastolicRange'
                      ? isArabic
                        ? `أدخل ضغطاً انبساطياً بين ${formatLocaleDigits(BP_LIMITS.diastolicMin, i18n.language)} و${formatLocaleDigits(BP_LIMITS.diastolicMax, i18n.language)}.`
                        : `Enter a diastolic value between ${formatLocaleDigits(BP_LIMITS.diastolicMin, i18n.language)} and ${formatLocaleDigits(BP_LIMITS.diastolicMax, i18n.language)}.`
                      : bpValidationError === 'diastolicNotBelowSystolic'
                        ? isArabic
                          ? 'يجب أن يكون الضغط الانبساطي أقل من الانقباضي.'
                          : 'Diastolic must be lower than systolic.'
                        : isArabic
                          ? 'تعذّر حفظ القراءة. حاول مرة أخرى.'
                          : 'We could not save your reading. Please try again.'}
                </p>
              ) : null}
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={closeBpModal}
                className={`${ui.btnSecondary} flex-1`}
              >
                {isArabic ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleBpSave}
                disabled={!bpIsComplete || bpSaving}
                className={`${appMode ? appointmentUi.btnPrimary : ui.btnPrimary} flex-1`}
              >
                {bpSaving ? (isArabic ? 'جارٍ الحفظ...' : 'Saving...') : isArabic ? 'حفظ' : 'Save'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  );
};
