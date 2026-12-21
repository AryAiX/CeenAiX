import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { specialtyLabel } from '../../lib/specialty-label';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle,
  ChevronRight,
  ClipboardList,
  Download,
  Eye,
  FileText,
  FileUp,
  Files,
  FlaskConical,
  Info,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Mail,
  MessageCircle,
  Share2,
  Trash2,
  Upload,
  Users,
  createLucideIcon,
} from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { BottomSheet } from '../../components/patient-ui/BottomSheet';
import { PathIcon } from '../../components/patient-ui/PathIcon';
import { BOX, EmptyBox, Note } from '../../components/patient-ui/SectionParts';
import { plain, revealListAfterTap } from '../../components/patient-ui/section-helpers';
import { ui } from '../../components/patient-ui/ui';
import {
  getPatientDocumentSignedUrl,
  recordPatientDocumentShare,
  setPatientDocumentCareTeamAccess,
  softDeletePatientDocument,
  uploadPatientDocument,
  usePatientDocumentVault,
  usePatientInsurance,
  usePatientLabResults,
  usePatientPrescriptions,
  type PatientVaultDocumentCategory,
} from '../../hooks';
import type { PatientPharmacyWorkflowStatus } from '../../hooks/use-patient-prescriptions';
import { useIsPhone } from '../../hooks/use-is-phone';
import { useAuth } from '../../lib/auth-context';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { dateTimeFormatWithNumerals, formatLocaleDigits, localePercentSign, resolveLocale } from '../../lib/i18n-ui';
import { createPdfReport, drawPdfFooters, drawPdfHeader } from '../../lib/pdf-report';
import { savePdf } from '../../lib/save-file';
import { labItemDisplayStatus, type LabDisplayStatus } from '../../lib/lab-report-item';

// Lab result categories reuse the existing Lab Results status badge keys.
const LAB_STATUS_KEY: Record<LabDisplayStatus, string> = {
  normal: 'patient.labResults.statusNormal',
  abnormal: 'patient.labResults.statusAbnormal',
  borderline: 'patient.labResults.statusBorderline',
  high: 'patient.labResults.statusHigh',
  low: 'patient.labResults.statusLow',
  critical: 'patient.labResults.statusCritical',
  pending: 'patient.labResults.statusPending',
};

// Pharmacy statuses that are done show in green with a tick; the rest in amber (the emojis became status tags).
const PHARMACY_DONE: Partial<Record<PatientPharmacyWorkflowStatus, true>> = { dispensed: true, picked_up: true };

/**
 * Category colours in the page (approved demo v16, the colour rule): lab reports violet, prescriptions amber (Medications),
 * insurance navy, uploads and the rest ocean blue. The PDF keeps its own `categoryColor`, so downloads look the same as before.
 */
// Lucide's "id-card" drawing (this lucide version does not ship it yet).
const IdCard = createLucideIcon('IdCard', [
  ['path', { d: 'M16 10h2', key: 'id1' }],
  ['path', { d: 'M16 14h2', key: 'id2' }],
  ['path', { d: 'M6.17 15a3 3 0 0 1 5.66 0', key: 'id3' }],
  ['circle', { cx: '9', cy: '11', r: '2', key: 'id4' }],
  ['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2', key: 'id5' }],
]);

const CATEGORY_LOOK: Record<string, { color: string; tint: string }> = {
  'lab-report': { color: '#6E3FD8', tint: '#F3EEFE' },
  prescription: { color: '#C2650C', tint: '#FFF4E5' },
  insurance: { color: '#1E3A8A', tint: '#EEF3FA' },
};
const OCEAN_LOOK = { color: '#0A6A96', tint: '#E8F4FA' };
const lookOf = (category: string) => CATEGORY_LOOK[category] ?? OCEAN_LOOK;

/** Small status tag with an optional icon (13px, the same size as every other pill). */
const Tag = ({ tone, icon, children }: { tone: 'green' | 'amber' | 'grey' | 'blue'; icon?: ReactNode; children: ReactNode }) => (
  <span
    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[13px] font-semibold ${
      tone === 'green'
        ? 'bg-[#ECFDF5] text-[#047857]'
        : tone === 'amber'
          ? 'bg-amber-50 text-amber-800'
          : tone === 'blue'
            ? 'bg-[#E6F3FA] text-[#0A6A96]'
            : 'bg-slate-100 text-slate-700'
    }`}
  >
    {icon}
    {children}
  </span>
);

export const PatientDocuments = () => {
  const { t, i18n } = useTranslation('common');
  /** Phones get a short search hint so it is not cut off; desktop keeps the full one (rezhina 12-08). */
  const isPhone = useIsPhone();
  const { user } = useAuth();
  const { data: labOrders, loading: labsLoading, error: labsError, refetch: refetchLabs } = usePatientLabResults(user?.id);
  const { data: prescriptions, loading: prescriptionsLoading, error: rxError, refetch: refetchRx } = usePatientPrescriptions(user?.id);
  const { data: insurance, loading: insuranceLoading, error: insuranceError, refetch: refetchInsurance } = usePatientInsurance(user?.id);
  const { data: vaultDocuments, loading: vaultLoading, error: vaultError, refetch: refetchVault } = usePatientDocumentVault(user?.id);
  useEffect(() => {
    const failed = labsError ?? rxError ?? insuranceError ?? vaultError;
    if (failed) console.error('[PatientDocuments] documents failed to load:', failed);
  }, [labsError, rxError, insuranceError, vaultError]);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | PatientDocument['category']>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'alphabetical'>('newest');
  const [showPendingOnly, setShowPendingOnly] = useState(false);
  // A tap on a number button fades the list in and, if it is below the screen, glides to the find box.
  const [revealKey, setRevealKey] = useState(0);
  const findBoxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [contentModalId, setContentModalId] = useState<string | null>(null);
  const [shareModalId, setShareModalId] = useState<string | null>(null);
  const [shareMethod, setShareMethod] = useState<'link' | 'email' | 'whatsapp'>('link');
  const [shareSuccess, setShareSuccess] = useState(false);
  // QA-559: a failed link or copy is said inside the share window, never reported as "copied".
  const [shareError, setShareError] = useState<string | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploadCategory, setUploadCategory] = useState<PatientVaultDocumentCategory>('upload');
  const [uploadCareTeamAccess, setUploadCareTeamAccess] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [vaultActionBusyId, setVaultActionBusyId] = useState<string | null>(null);
  const [vaultActionError, setVaultActionError] = useState<string | null>(null);
  // "Remove this document from your vault?" now asks in an app window instead of the browser's own confirm box.
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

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

  interface PatientDocument {
    id: string;
    name: string;
    fileName: string;
    category: 'lab-report' | 'prescription' | 'insurance' | 'imaging' | 'visit-note' | 'upload' | 'other';
    categoryLabel: string;
    categoryColor: string;
    date: string;
    issuedBy: string;
    contains: string;
    status: 'reviewed' | 'active' | 'pending' | 'private' | 'shared';
    source: 'lab_orders' | 'prescriptions' | 'patient_insurance' | 'patient_document_files';
    storagePath?: string;
    vaultDocumentId?: string;
    allowCareTeamAccess?: boolean;
    fileSizeBytes?: number;
  }

  const documents = useMemo<PatientDocument[]>(() => {
    const labDocs: PatientDocument[] = (labOrders ?? []).map((order) => ({
      id: `lab-${order.id}`,
      name: `${t('patient.documents.labReport')} — ${order.items[0]?.test_name ?? t('patient.documents.labOrder')}`,
      fileName: `lab_report_${order.id.slice(0, 8)}.pdf`,
      category: 'lab-report',
      categoryLabel: t('patient.documents.categoryLab'),
      categoryColor: '#7C3AED',
      date: order.ordered_at,
      issuedBy: order.labName ?? t('patient.documents.labNotRecorded'),
      contains:
        order.parentItems.length > 0
          ? order.parentItems
              .slice(0, 4)
              .map((item) => item.test_name)
              .join(' + ')
          : t('patient.documents.labOrder'),
      status: order.reviewStatus === 'reviewed' ? 'reviewed' : 'pending',
      source: 'lab_orders',
    }));

    const prescriptionDocs: PatientDocument[] = (prescriptions ?? []).map((rx) => {
      const meds = rx.items.map((item) => item.medication_name).filter(Boolean);
      return {
        id: `rx-${rx.id}`,
        name: `${t('patient.documents.prescription')} — ${meds[0] ?? t('shared.medicationPlan')}`,
        fileName: `prescription_${rx.id.slice(0, 8)}.pdf`,
        category: 'prescription',
        categoryLabel: t('patient.documents.categoryPrescription'),
        categoryColor: '#0D9488',
        date: rx.prescribed_at,
        issuedBy: rx.doctorName,
        contains: meds.length > 0 ? meds.slice(0, 4).join(' + ') : t('shared.medicationPlan'),
        status: rx.status === 'active' ? 'active' : 'reviewed',
        source: 'prescriptions',
      };
    });

    const insuranceDocs: PatientDocument[] = (insurance?.plans ?? []).map((plan) => ({
      id: `insurance-${plan.id}`,
      name: `${t('patient.documents.insuranceCard')} — ${plan.planName}`,
      fileName: `insurance_card_${plan.id.slice(0, 8)}.pdf`,
      category: 'insurance',
      categoryLabel: t('patient.documents.categoryInsurance'),
      categoryColor: '#2563EB',
      date: plan.validFrom ?? plan.validUntil ?? new Date().toISOString(),
      issuedBy: plan.providerCompany,
      contains: plan.policyNumber ?? plan.memberId ?? t('patient.documents.policyData'),
      status: plan.isActive ? 'active' : 'pending',
      source: 'patient_insurance',
    }));

    const uploadedDocs: PatientDocument[] = (vaultDocuments ?? []).map((doc) => ({
      id: `vault-${doc.id}`,
      name: doc.title,
      fileName: doc.originalFileName,
      category: doc.category,
      categoryLabel: t(`patient.documents.category.${doc.category}`, { defaultValue: doc.category.replace(/-/g, ' ') }),
      categoryColor: '#0891B2',
      date: doc.createdAt,
      issuedBy: t('patient.documents.uploadedByPatient'),
      contains: doc.description ?? doc.originalFileName,
      // A patient's own upload is never "reviewed", so show who can see it instead.
      status: doc.allowCareTeamAccess ? 'shared' : 'private',
      source: 'patient_document_files',
      storagePath: doc.storagePath,
      vaultDocumentId: doc.id,
      allowCareTeamAccess: doc.allowCareTeamAccess,
      fileSizeBytes: doc.fileSizeBytes,
    }));

    return [...uploadedDocs, ...labDocs, ...prescriptionDocs, ...insuranceDocs].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  }, [insurance?.plans, labOrders, prescriptions, t, vaultDocuments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result = documents.filter((doc) => {
      const matchesCategory = category === 'all' || doc.category === category;
      const matchesSearch =
        !q ||
        doc.name.toLowerCase().includes(q) ||
        doc.issuedBy.toLowerCase().includes(q) ||
        doc.contains.toLowerCase().includes(q);
      const matchesPending = !showPendingOnly || doc.status === 'pending';
      return matchesCategory && matchesSearch && matchesPending;
    });

    return result.sort((a, b) => {
      if (sortOrder === 'alphabetical') return a.name.localeCompare(b.name);
      if (sortOrder === 'oldest') return new Date(a.date).getTime() - new Date(b.date).getTime();
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });
  }, [category, documents, search, sortOrder, showPendingOnly]);

  const selectedDocument = filtered.find((doc) => doc.id === selectedId) ?? null;
  const contentModalDocument = documents.find((doc) => doc.id === contentModalId) ?? null;
  const shareModalDocument = documents.find((doc) => doc.id === shareModalId) ?? null;
  const loading = labsLoading || prescriptionsLoading || insuranceLoading || vaultLoading;
  // QA-558: the patient sees plain, translated messages; database details only go to the console.
  const sourceLoadError = labsError ?? rxError ?? insuranceError ?? vaultError;
  const loadError = sourceLoadError ? t('patient.documents.loadError') : vaultActionError;
  const handleRetry = () => {
    void refetchLabs();
    void refetchRx();
    void refetchInsurance();
    void refetchVault();
  };
  const categories: Array<{ id: 'all' | PatientDocument['category']; label: string; count: number }> = [
    { id: 'all', label: t('patient.documents.filterAll'), count: documents.length },
    {
      id: 'lab-report',
      label: t('patient.documents.categoryLab'),
      count: documents.filter((doc) => doc.category === 'lab-report').length,
    },
    {
      id: 'prescription',
      label: t('patient.documents.categoryPrescription'),
      count: documents.filter((doc) => doc.category === 'prescription').length,
    },
    {
      id: 'insurance',
      label: t('patient.documents.categoryInsurance'),
      count: documents.filter((doc) => doc.category === 'insurance').length,
    },
    {
      id: 'upload',
      label: t('patient.documents.categoryUploads'),
      count: documents.filter((doc) => doc.category === 'upload' || doc.source === 'patient_document_files').length,
    },
  ];

  if (loading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  const handleShare = async () => {
    if (!shareModalDocument) return;
    setShareError(null);
    let vaultUrl: string | null = null;
    if (shareModalDocument.source === 'patient_document_files' && shareModalDocument.storagePath) {
      try {
        vaultUrl = await getPatientDocumentSignedUrl(shareModalDocument.storagePath, 3600);
        if (shareModalDocument.vaultDocumentId && user?.id) {
          await recordPatientDocumentShare(shareModalDocument.vaultDocumentId, user.id, shareMethod);
        }
      } catch (err) {
        console.error('[PatientDocuments] shareError:', err);
        setShareError(t('patient.documents.shareError'));
        return;
      }
    }
    // QA-560: the shared text follows the page language.
    const portalUrl = `${window.location.origin}${
      shareModalDocument.source === 'lab_orders'
        ? '/patient/lab-results'
        : shareModalDocument.source === 'prescriptions'
          ? '/patient/prescriptions'
          : '/patient/insurance'
    }`;
    const text = [
      shareModalDocument.name,
      `${t('patient.documents.issuedBy')}: ${shareModalDocument.issuedBy}`,
      `${t('patient.documents.date')}: ${formatDate(shareModalDocument.date)}`,
      `${t('patient.documents.contains')}: ${shareModalDocument.contains}`,
      '',
      vaultUrl
        ? t('patient.documents.shareTextFileLink', { url: vaultUrl })
        : t('patient.documents.shareTextPortalLink', { url: portalUrl }),
    ].join('\n');

    if (shareMethod === 'link') {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        setShareError(t('patient.documents.shareCopyFailed'));
        return;
      }
    } else if (shareMethod === 'email') {
      window.open(`mailto:?subject=${encodeURIComponent(shareModalDocument.name)}&body=${encodeURIComponent(text)}`);
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`);
    }
    setShareSuccess(true);
  };

  const resetUploadModal = () => {
    setShowUploadModal(false);
    setUploadFile(null);
    setUploadTitle('');
    setUploadDescription('');
    setUploadCategory('upload');
    setUploadCareTeamAccess(false);
    setUploadBusy(false);
  };

  const handleUploadDocument = async () => {
    if (!user?.id || !uploadFile) return;
    setUploadBusy(true);
    setVaultActionError(null);
    try {
      await uploadPatientDocument({
        patientId: user.id,
        file: uploadFile,
        title: uploadTitle || uploadFile.name,
        description: uploadDescription,
        category: uploadCategory,
        allowCareTeamAccess: uploadCareTeamAccess,
      });
      resetUploadModal();
      await refetchVault();
    } catch (err) {
      console.error('[PatientDocuments] uploadError:', err);
      setVaultActionError(t('patient.documents.uploadError'));
      setUploadBusy(false);
    }
  };

  const openVaultDocument = async (doc: PatientDocument) => {
    if (!doc.storagePath) return;
    setVaultActionBusyId(doc.id);
    setVaultActionError(null);
    try {
      const signedUrl = await getPatientDocumentSignedUrl(doc.storagePath);
      window.open(signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      console.error('[PatientDocuments] openError:', err);
      setVaultActionError(t('patient.documents.openError'));
    } finally {
      setVaultActionBusyId(null);
    }
  };

  const toggleCareTeamAccess = async (doc: PatientDocument) => {
    if (!doc.vaultDocumentId) return;
    setVaultActionBusyId(doc.id);
    setVaultActionError(null);
    try {
      const nextValue = !doc.allowCareTeamAccess;
      await setPatientDocumentCareTeamAccess(doc.vaultDocumentId, nextValue);
      if (user?.id && nextValue) {
        await recordPatientDocumentShare(doc.vaultDocumentId, user.id, 'care_team');
      }
      await refetchVault();
    } catch (err) {
      console.error('[PatientDocuments] accessError:', err);
      setVaultActionError(t('patient.documents.accessError'));
    } finally {
      setVaultActionBusyId(null);
    }
  };

  const deleteVaultDocument = async (doc: PatientDocument) => {
    if (!doc.vaultDocumentId) return;
    setVaultActionBusyId(doc.id);
    setVaultActionError(null);
    try {
      await softDeletePatientDocument(doc.vaultDocumentId);
      setConfirmRemoveId(null);
      setSelectedId(null);
      setContentModalId(null);
      await refetchVault();
    } catch (err) {
      console.error('[PatientDocuments] deleteError:', err);
      setVaultActionError(t('patient.documents.deleteError'));
    } finally {
      setVaultActionBusyId(null);
    }
  };

  // The PDF follows the app language, with Arabic laid out right to left (QA-069).
  const generateDocumentPdf = async (doc: PatientDocument) => {
    const pdfKey = (name: string) => t(`patient.documents.pdf.${name}`);
    const report = await createPdfReport(uiLang);
    const { doc: pdf, pageWidth, margin } = report;

    drawPdfHeader(report, t('shared.pdf.brand'), pdfKey('title'));

    let y = 26;
    pdf.setTextColor(15, 23, 42);
    pdf.setFontSize(16);
    report.setWeight('bold');
    report.text(report.fitLine(doc.name, pageWidth - margin * 2), margin, y);
    y += 8;

    pdf.setFontSize(9);
    report.setWeight('normal');
    pdf.setTextColor(100, 116, 139);
    report.labelValue(pdfKey('issuedBy'), report.fitLine(doc.issuedBy, 90), margin, y);
    const dateText = `${pdfKey('date')}: ${formatDate(doc.date)}`;
    report.text(dateText, pageWidth - margin, y, { align: 'right' });
    y += 5;

    pdf.setDrawColor(226, 232, 240);
    report.line(margin, y, pageWidth - margin);
    y += 8;

    // Category badge, as wide as its label.
    pdf.setFontSize(9);
    report.setWeight('bold');
    const badgeLabel = uiLang.toLowerCase().startsWith('ar') ? doc.categoryLabel : doc.categoryLabel.toUpperCase();
    const badgeWidth = report.textWidth(badgeLabel) + 8;
    pdf.setFillColor(
      parseInt(doc.categoryColor.slice(1, 3), 16),
      parseInt(doc.categoryColor.slice(3, 5), 16),
      parseInt(doc.categoryColor.slice(5, 7), 16)
    );
    report.roundedRect(margin, y - 4, badgeWidth, 8, 2);
    pdf.setTextColor(255, 255, 255);
    report.text(badgeLabel, margin + 4, y + 1);
    y += 12;

    pdf.setFontSize(11);
    report.setWeight('bold');
    pdf.setTextColor(15, 23, 42);
    report.text(pdfKey('contents'), margin, y);
    y += 7;

    pdf.setFontSize(9);
    report.setWeight('normal');
    pdf.setTextColor(71, 85, 105);
    const contentLines = report.splitLines(doc.contains, pageWidth - margin * 2);
    report.text(contentLines, margin, y);
    y += contentLines.length * 5 + 8;

    pdf.setDrawColor(226, 232, 240);
    report.line(margin, y, pageWidth - margin);
    y += 8;

    pdf.setFontSize(9);
    report.setWeight('bold');
    pdf.setTextColor(15, 23, 42);
    report.text(pdfKey('viewSource'), margin, y);
    y += 6;
    report.setWeight('normal');
    pdf.setTextColor(13, 148, 136);
    const sourceUrl = `${window.location.origin}${
      doc.source === 'lab_orders'
        ? '/patient/lab-results'
        : doc.source === 'prescriptions'
          ? '/patient/prescriptions'
          : doc.source === 'patient_document_files'
            ? '/patient/documents'
            : '/patient/insurance'
    }`;
    report.text(sourceUrl, margin, y);
    y += 10;

    report.setWeight('bold');
    pdf.setTextColor(15, 23, 42);
    report.text(pdfKey('status'), margin, y);
    y += 6;
    report.setWeight('normal');
    if (doc.status === 'pending') {
      pdf.setTextColor(180, 83, 9);
    } else {
      pdf.setTextColor(5, 150, 105);
    }
    const statusText = t(`patient.documents.status.${doc.status}`);
    report.text(uiLang.toLowerCase().startsWith('ar') ? statusText : statusText.toUpperCase(), margin, y);

    drawPdfFooters(report, t('shared.pdf.footerNote'), (page, total) =>
      t('shared.pdf.pageOf', { page: formatLocaleDigits(page, uiLang), total: formatLocaleDigits(total, uiLang) })
    );

    // savePdf also works inside the phone app, where jsPDF's own save does nothing on iOS (QA-096).
    await savePdf(pdf, doc.fileName);
  };

  const digits = (value: number) => formatLocaleDigits(value, uiLang);
  const pendingCount = documents.filter((doc) => doc.status === 'pending').length;

  const statusTag = (doc: PatientDocument) => {
    const label = t(`patient.documents.status.${doc.status}`);
    if (doc.status === 'pending') {
      return (
        <Tag tone="amber" icon={<AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />}>
          {label}
        </Tag>
      );
    }
    if (doc.status === 'private') {
      return (
        <Tag tone="grey" icon={<Lock aria-hidden="true" className="h-3.5 w-3.5" />}>
          {label}
        </Tag>
      );
    }
    if (doc.status === 'shared') {
      return (
        <Tag tone="blue" icon={<Users aria-hidden="true" className="h-3.5 w-3.5" />}>
          {label}
        </Tag>
      );
    }
    return (
      <Tag tone="green" icon={<CheckCircle aria-hidden="true" className="h-3.5 w-3.5" />}>
        {label}
      </Tag>
    );
  };

  const docIcon = (doc: PatientDocument, size: 36 | 40 = 40) => {
    const look = lookOf(doc.category);
    return (
      <span
        aria-hidden="true"
        className={`cx-tint cx-icon-sq grid shrink-0 place-items-center rounded-xl ${size === 40 ? 'h-10 w-10' : 'h-9 w-9'}`}
        style={{ backgroundColor: look.tint, color: look.color, '--cx-t': look.color } as CSSProperties}
      >
        <FileText className={size === 40 ? 'h-5 w-5' : 'h-[18px] w-[18px]'} />
      </span>
    );
  };

  const categoryTag = (doc: PatientDocument) => {
    const look = lookOf(doc.category);
    return (
      <span
        className="cx-tint inline-flex rounded-full px-2.5 py-[3px] text-[13px] font-semibold"
        style={{ backgroundColor: look.tint, color: look.color, '--cx-t': look.color } as CSSProperties}
      >
        {doc.categoryLabel}
      </span>
    );
  };

  const viewDocument = (doc: PatientDocument) => {
    if (doc.source === 'patient_document_files') {
      void openVaultDocument(doc);
    } else {
      setContentModalId(doc.id);
    }
  };

  const downloadDocument = (doc: PatientDocument) => {
    if (doc.source === 'patient_document_files') {
      void openVaultDocument(doc);
    } else {
      void generateDocumentPdf(doc).catch(() => undefined);
    }
  };

  const openShare = (doc: PatientDocument) => {
    setShareModalId(doc.id);
    setShareMethod('link');
    setShareSuccess(false);
    setShareError(null);
  };

  const closeShare = () => {
    setShareModalId(null);
    setShareSuccess(false);
  };

  // The four number buttons ("Mix 1", her pick): name, then the number in a pill; the one you tapped stays highlighted.
  const numberButtons: Array<{
    id: 'all' | 'lab-report' | 'prescription' | 'insurance' | 'upload' | 'pending';
    label: string;
    value: number;
    icon: ReactNode;
    on: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'all',
      label: t('patient.documents.totalDocs'),
      value: documents.length,
      icon: <Files aria-hidden="true" className="h-[15px] w-[15px] text-[#0A6A96]" />,
      on: !showPendingOnly && category === 'all' && documents.length > 0,
      onClick: () => {
        setCategory('all');
        setShowPendingOnly(false);
      },
    },
    {
      id: 'lab-report',
      label: t('patient.documents.labReports'),
      value: categories.find((item) => item.id === 'lab-report')?.count ?? 0,
      icon: <FlaskConical aria-hidden="true" className="h-[15px] w-[15px] text-[#6E3FD8]" />,
      on: !showPendingOnly && category === 'lab-report',
      onClick: () => {
        setCategory('lab-report');
        setShowPendingOnly(false);
      },
    },
    {
      id: 'prescription',
      label: t('patient.documents.prescriptions'),
      value: categories.find((item) => item.id === 'prescription')?.count ?? 0,
      icon: <ClipboardList aria-hidden="true" className="h-[15px] w-[15px] text-[#C2650C]" />,
      on: !showPendingOnly && category === 'prescription',
      onClick: () => {
        setCategory('prescription');
        setShowPendingOnly(false);
      },
    },
    {
      id: 'insurance',
      label: t('patient.documents.categoryInsurance'),
      value: categories.find((item) => item.id === 'insurance')?.count ?? 0,
      icon: <IdCard aria-hidden="true" className="h-[15px] w-[15px] text-[#1E3A8A]" />,
      on: !showPendingOnly && category === 'insurance',
      onClick: () => {
        setCategory('insurance');
        setShowPendingOnly(false);
      },
    },
    {
      id: 'upload',
      label: t('patient.documents.categoryUploads'),
      value: categories.find((item) => item.id === 'upload')?.count ?? 0,
      icon: <FileUp aria-hidden="true" className="h-[15px] w-[15px] text-[#0A6A96]" />,
      on: !showPendingOnly && category === 'upload',
      onClick: () => {
        setCategory('upload');
        setShowPendingOnly(false);
      },
    },
    {
      id: 'pending',
      label: t('patient.documents.needsAction'),
      value: pendingCount,
      icon: (
        <AlertTriangle
          aria-hidden="true"
          className={`h-[15px] w-[15px] ${pendingCount > 0 ? 'text-[#92400E]' : 'text-[#0A6A96]'}`}
        />
      ),
      on: showPendingOnly,
      onClick: () => {
        setCategory('all');
        setSearch('');
        setShowPendingOnly(true);
      },
    },
  ];

  const sortSelect = (
    <span className="relative flex min-w-0 items-center">
      <select
        value={sortOrder}
        onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'alphabetical')}
        aria-label={t('patient.records.sortNewest', { defaultValue: 'Newest first' })}
        className={`${ui.select} min-w-[160px]`}
      >
        <option value="newest">{t('patient.records.sortNewest', { defaultValue: 'Newest first' })}</option>
        <option value="oldest">{t('patient.records.sortOldest', { defaultValue: 'Oldest first' })}</option>
        <option value="alphabetical">{t('patient.records.sortAlpha', { defaultValue: 'A → Z' })}</option>
      </select>
    </span>
  );

  const viewToggle = (
    <span role="group" className="inline-flex shrink-0 gap-0.5 rounded-xl bg-slate-100 p-[3px]">
      {(
        [
          ['grid', t('patient.documents.gridView'), <LayoutGrid key="g" aria-hidden="true" className="h-[18px] w-[18px]" />],
          ['list', t('patient.documents.listView'), <List key="l" aria-hidden="true" className="h-[18px] w-[18px]" />],
        ] as const
      ).map(([mode, label, icon]) => (
        <button
          key={mode}
          type="button"
          onClick={() => setViewMode(mode)}
          aria-label={label}
          aria-pressed={viewMode === mode}
          title={label}
          className={`grid h-[38px] w-[38px] place-items-center rounded-[9px] transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
            viewMode === mode ? 'bg-white text-[#0A6A96] shadow-[0_1px_3px_rgba(15,23,42,0.15)]' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          {icon}
        </button>
      ))}
    </span>
  );

  // A row of "label ... value" inside the grey details box of the View window.
  const kvRow = (label: string, value: ReactNode, key?: string) => (
    <div key={key ?? label} className="flex items-start justify-between gap-3 border-t border-[#EEF2F6] py-2 text-sm first:border-t-0">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 text-end font-semibold text-slate-900">{value}</dd>
    </div>
  );
  const kvBox = (rows: ReactNode) => (
    <dl className="my-3 rounded-[14px] border border-[#EEF2F6] bg-slate-50 px-3.5 py-1">{rows}</dl>
  );
  const smallLabel = (text: string) => <p className="mx-0.5 mb-1.5 mt-3.5 text-[13px] font-bold text-slate-500">{text}</p>;

  const removeDoc = documents.find((doc) => doc.id === confirmRemoveId) ?? null;

  return (
    <div className="animate-fadeIn space-y-3 md:space-y-4">
      {loadError ? (
        <div role="alert" className="rounded-[14px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          {loadError}
          <button type="button" onClick={handleRetry} className="ms-2 font-semibold underline">
            {t('shared.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      ) : null}

      {/* Title, then Security (small, lock) and Upload Document (main). On iPhone the two buttons share a row under the title. */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between md:gap-4">
        <div className="min-w-0">
          <h1 className={ui.pageTitle}>{t('patient.documents.title')}</h1>
          <p className={ui.pageSubtitle}>{t('patient.documents.subtitle')}</p>
        </div>
        <div className="grid shrink-0 grid-cols-[auto_1fr] gap-2 md:flex md:items-center md:gap-2.5">
          <Link to="/patient/settings?section=security" className={`${ui.btnSmallSecondary} max-md:min-h-[44px]`}>
            <Lock aria-hidden="true" className="h-4 w-4 text-[#0A6A96]" />
            {t('patient.documents.security')}
          </Link>
          <button
            type="button"
            onClick={() => {
              setShowUploadModal(true);
              setVaultActionError(null);
            }}
            className={ui.btnPrimary}
            title={t('patient.documents.uploadHint')}
          >
            <Upload aria-hidden="true" className="h-4 w-4" />
            {t('patient.documents.uploadDocument')}
          </button>
        </div>
      </div>

      {/* Six buttons (round 18): they are the only category filter, so nothing hides at the end of a bar. Phone 2x3, website 3x2 rows. */}
      <div className="!mt-4 grid grid-cols-2 gap-2 md:!mt-[18px] xl:grid-cols-3 xl:gap-2.5">
        {numberButtons.map((item) => {
          const amber = item.id === 'pending' && item.value > 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.onClick();
                setRevealKey((key) => key + 1);
                revealListAfterTap(() => findBoxRef.current, () => listRef.current);
              }}
              aria-pressed={item.on}
              className={`group relative flex min-w-0 flex-col items-start gap-2 rounded-2xl border px-3 py-2.5 text-start shadow-[0_1px_2px_rgba(15,23,42,0.05),0_4px_12px_-6px_rgba(15,23,42,0.16)] transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] xl:min-h-[56px] xl:flex-row xl:items-center xl:gap-2.5 xl:py-2.5 xl:pe-10 xl:ps-4 ${
                item.on
                  ? 'border-[#0A6A96] bg-[#E8F4FA] shadow-[0_0_0_1px_#0A6A96]'
                  : 'border-[#D3DCE8] bg-white hover:border-[#A9CCDF]'
              }`}
            >
              <span className="flex w-full min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900 xl:w-auto xl:flex-1">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={`inline-flex h-[26px] min-w-[30px] shrink-0 items-center justify-center rounded-full px-[9px] text-base font-bold leading-none xl:h-[30px] xl:min-w-[34px] xl:px-2.5 xl:text-lg ${
                  item.on
                    ? 'bg-white text-[#0A3558]'
                    : amber
                      ? 'bg-[#FEF3C7] text-[#92400E]'
                      : item.value === 0
                        ? 'bg-slate-100 text-slate-400'
                        : 'bg-slate-100 text-slate-900'
                }`}
              >
                {digits(item.value)}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="absolute end-3 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-slate-400 transition group-hover:text-[#0A6A96] rtl:rotate-180 xl:block"
              />
            </button>
          );
        })}
      </div>

      {/* Find box: search, sort and grid/list (the six buttons above pick the category). */}
      <div ref={findBoxRef} className={`${BOX} scroll-mt-20 p-4`}>
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <label className="relative flex min-w-0 flex-1 items-center">
            <PathIcon name="search" size={16} className={ui.searchIcon} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={FORM_FIELD_LIMITS.searchQuery}
              placeholder={isPhone ? t('patient.documents.searchPlaceholderShort') : t('patient.documents.searchPlaceholder')}
              aria-label={t('patient.documents.searchPlaceholder')}
              className={`${ui.input} ${ui.inputSearch}`}
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            {sortSelect}
            {viewToggle}
          </div>
        </div>
        {showPendingOnly ? (
          <div className="mt-2.5 flex items-center gap-2">
            <span className="inline-flex min-w-0 items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 text-[13px] font-semibold leading-snug text-amber-800 md:rounded-full md:py-[3px]">
              <AlertTriangle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
              {t('patient.documents.pendingShowing')}
            </span>
            <button
              type="button"
              onClick={() => setShowPendingOnly(false)}
              className={`${ui.btnSmallSecondary} ms-auto`}
            >
              {t('patient.documents.showAll')}
            </button>
          </div>
        ) : null}
      </div>

      <div key={revealKey} ref={listRef} className={revealKey > 0 ? 'list-reveal' : undefined}>
      {filtered.length === 0 ? (
        search.trim() ? (
          <EmptyBox icon="file" tone="ocean" title={t('patient.documents.noMatchTitle')} body={t('patient.documents.noMatchBody')} />
        ) : (
          <EmptyBox icon="file" tone="ocean" title={t('patient.documents.noDocsTitle')} body={t('patient.documents.noDocsBody')} />
        )
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((doc) => (
            <button
              key={doc.id}
              type="button"
              onClick={() => setSelectedId(doc.id)}
              className={`${BOX} flex min-w-0 flex-row flex-wrap gap-x-3 px-3.5 py-3 text-start transition hover:shadow-[0_1px_2px_rgba(15,23,42,0.06),0_10px_20px_-8px_rgba(15,23,42,0.18)] md:flex-col md:flex-nowrap md:p-3.5`}
            >
              <span className="flex items-start justify-between gap-2 md:mb-2.5">
                {docIcon(doc)}
                <span className="hidden md:inline-flex">{statusTag(doc)}</span>
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <b className={`${ui.itemTitle} line-clamp-2`}>{doc.name}</b>
                <span className="mt-0.5 line-clamp-2 text-sm text-slate-600">
                  <bdi>{doc.contains}</bdi>
                </span>
                <span className="mt-2 text-[13px] leading-snug text-slate-500">
                  {formatDate(doc.date)} · {doc.issuedBy}
                </span>
                {doc.source === 'patient_document_files' ? (
                  <span className="mt-0.5 truncate font-mono text-[13px] text-slate-500">{doc.fileName}</span>
                ) : null}
              </span>
              <span className="flex w-full items-center justify-between gap-2 pt-2.5 md:mt-auto md:pt-3">
                {categoryTag(doc)}
                <span className="md:hidden">{statusTag(doc)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className={`${BOX} px-4 py-1 md:px-5`}>
          {filtered.map((doc) => (
            <div
              key={doc.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedId(doc.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setSelectedId(doc.id);
                }
              }}
              className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#EEF2F6] py-3 first:border-t-0 md:flex-nowrap"
            >
              {docIcon(doc)}
              <span className="min-w-0 flex-1">
                <b className={`${ui.itemTitle} block truncate`}>{doc.name}</b>
                <small className="block truncate text-[13px] text-slate-500">{doc.contains}</small>
              </span>
              <span className="hidden w-[100px] shrink-0 text-[13px] text-slate-500 md:block">{formatDate(doc.date)}</span>
              <span className="flex w-full gap-1.5 md:w-auto md:gap-1" onClick={(e) => e.stopPropagation()}>
                {(
                  [
                    ['view', t('patient.documents.view'), <Eye key="v" aria-hidden="true" className="h-[17px] w-[17px] text-[#0A6A96]" />, () => viewDocument(doc)],
                    ['download', t('patient.documents.download'), <Download key="d" aria-hidden="true" className="h-[17px] w-[17px]" />, () => downloadDocument(doc)],
                    ['share', t('patient.documents.share'), <Share2 key="s" aria-hidden="true" className="h-[17px] w-[17px]" />, () => openShare(doc)],
                  ] as const
                ).map(([key, label, icon, action]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      action();
                    }}
                    title={label}
                    aria-label={label}
                    className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-1 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] md:w-10 md:flex-none md:px-0"
                  >
                    {icon}
                    <span aria-hidden="true" className="md:hidden">
                      {label}
                    </span>
                  </button>
                ))}
              </span>
            </div>
          ))}
        </div>
      )}
      </div>

      <p className="flex items-start justify-center gap-1.5 px-2 pt-1 text-center text-[13px] leading-snug text-slate-500">
        <Info aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
        <span>{t('patient.documents.dataNote')}</span>
      </p>

      {selectedDocument ? (
        <BottomSheet
          size="lg"
          title={selectedDocument.name}
          subtitle={selectedDocument.source === 'patient_document_files' ? selectedDocument.fileName : undefined}
          onClose={() => setSelectedId(null)}
          closeLabel={t('shared.close')}
        >
          <div className="my-3 rounded-[14px] border border-[#EEF2F6] bg-slate-50 p-3.5">
            <div className="mb-3 grid h-[110px] place-items-center rounded-[14px] border border-dashed border-slate-300 bg-white text-slate-400">
              <FileText aria-hidden="true" className="h-9 w-9" />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <div className="min-w-0">
                <dt className="text-[13px] text-slate-500">{t('patient.documents.issuedBy')}</dt>
                <dd className="mt-0.5 break-words text-sm font-semibold text-slate-900">{selectedDocument.issuedBy}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[13px] text-slate-500">{t('patient.documents.date')}</dt>
                <dd className="mt-0.5 text-sm font-semibold text-slate-900">{formatDate(selectedDocument.date)}</dd>
              </div>
              <div className="col-span-2 min-w-0">
                <dt className="text-[13px] text-slate-500">{t('patient.documents.contains')}</dt>
                <dd className="mt-0.5 break-words text-sm font-semibold text-slate-900">{selectedDocument.contains}</dd>
              </div>
            </dl>
          </div>
          <div className="grid grid-cols-2 gap-2 pb-3 sm:flex sm:flex-wrap">
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                viewDocument(selectedDocument);
              }}
              className={`${ui.btnSmallPrimary} max-sm:col-span-2`}
            >
              <Eye aria-hidden="true" className="h-4 w-4" /> {t('patient.documents.view')}
            </button>
            <button type="button" onClick={() => downloadDocument(selectedDocument)} className={ui.btnSmallSecondary}>
              <Download aria-hidden="true" className="h-4 w-4 text-[#0A6A96]" /> {t('patient.documents.download')}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                openShare(selectedDocument);
              }}
              className={ui.btnSmallSecondary}
            >
              <Share2 aria-hidden="true" className="h-4 w-4 text-[#0A6A96]" /> {t('patient.documents.share')}
            </button>
            {selectedDocument.source === 'patient_document_files' ? (
              <>
                <button
                  type="button"
                  disabled={vaultActionBusyId === selectedDocument.id}
                  onClick={() => void toggleCareTeamAccess(selectedDocument)}
                  className={`${ui.btnSmallSecondary} min-w-0`}
                >
                  <Users aria-hidden="true" className="h-4 w-4 shrink-0 text-[#0A6A96]" />
                  <span className="line-clamp-2 min-w-0 text-center leading-tight">
                    {selectedDocument.allowCareTeamAccess
                      ? t('patient.documents.revokeCareTeam')
                      : t('patient.documents.allowCareTeam')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={vaultActionBusyId === selectedDocument.id}
                  onClick={() => setConfirmRemoveId(selectedDocument.id)}
                  className={ui.btnSmallDanger}
                >
                  <Trash2 aria-hidden="true" className="h-4 w-4" />
                  {t('patient.documents.remove')}
                </button>
              </>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}

      {removeDoc ? (
        <BottomSheet
          title={t('patient.documents.deleteConfirm')}
          onClose={() => setConfirmRemoveId(null)}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button type="button" onClick={() => setConfirmRemoveId(null)} className={ui.btnSecondary}>
                {t('shared.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                type="button"
                disabled={vaultActionBusyId === removeDoc.id}
                onClick={async () => {
                  await deleteVaultDocument(removeDoc);
                  setConfirmRemoveId(null);
                }}
                className={ui.btnDangerSolid}
              >
                {t('patient.documents.remove')}
              </button>
            </div>
          }
        >
          <p className="pb-3 text-sm font-semibold text-slate-800">{removeDoc.name}</p>
        </BottomSheet>
      ) : null}

      {showUploadModal ? (
        <BottomSheet
          size="xl"
          title={t('patient.documents.uploadDocument')}
          subtitle={t('patient.documents.uploadVaultBody')}
          onClose={resetUploadModal}
          closeLabel={t('shared.close')}
          footer={
            <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
              <button type="button" onClick={resetUploadModal} className={ui.btnSecondary}>
                {t('shared.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                type="button"
                disabled={!uploadFile || uploadBusy}
                onClick={() => void handleUploadDocument()}
                className={ui.btnPrimary}
              >
                <Upload aria-hidden="true" className="h-4 w-4" />
                {uploadBusy ? t('patient.documents.uploading') : t('patient.documents.uploadDocument')}
              </button>
            </div>
          }
        >
          <div className="space-y-3 pb-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-slate-700">{t('patient.documents.file')}</span>
              {/* Own button and file name, so both follow the page language (the browser's file button is always English). */}
              <span className="flex min-h-[48px] w-full min-w-0 cursor-pointer items-center gap-3 rounded-[14px] border border-slate-300 p-1.5 text-sm text-slate-600 focus-within:ring-[3px] focus-within:ring-[#D3ECF7]">
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    setUploadFile(file);
                    if (file && !uploadTitle) {
                      setUploadTitle(file.name.replace(/\.[^.]+$/, ''));
                    }
                  }}
                  className="sr-only"
                />
                <span className="inline-flex min-h-[36px] shrink-0 items-center rounded-[10px] bg-[#E8F4FA] px-3 text-sm font-semibold text-[#0A3558]">
                  {t('patient.documents.chooseFile')}
                </span>
                <span className="min-w-0 truncate" dir="auto">
                  {uploadFile ? uploadFile.name : t('patient.documents.noFileChosen')}
                </span>
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-slate-700">{t('patient.documents.titleLabel')}</span>
              <input
                value={uploadTitle}
                onChange={(event) => setUploadTitle(event.target.value)}
                maxLength={FORM_FIELD_LIMITS.shortText}
                className={ui.input}
                placeholder={t('patient.documents.titlePlaceholder')}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-slate-700">{t('patient.documents.categoryLabel')}</span>
              <span className="relative flex items-center">
                <select
                  value={uploadCategory}
                  onChange={(event) => setUploadCategory(event.target.value as PatientVaultDocumentCategory)}
                  className={ui.select}
                >
                  <option value="upload">{t('patient.documents.categoryUploads')}</option>
                  <option value="lab-report">{t('patient.documents.categoryLab')}</option>
                  <option value="prescription">{t('patient.documents.categoryPrescription')}</option>
                  <option value="insurance">{t('patient.documents.categoryInsurance')}</option>
                  <option value="imaging">{t('patient.documents.category.imaging')}</option>
                  <option value="visit-note">{t('patient.documents.category.visit-note')}</option>
                  <option value="other">{t('patient.documents.category.other')}</option>
                </select>
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-slate-700">{t('patient.documents.description')}</span>
              <textarea
                value={uploadDescription}
                onChange={(event) => setUploadDescription(event.target.value)}
                rows={3}
                maxLength={FORM_FIELD_LIMITS.clinicalNotes}
                className={ui.textarea}
                placeholder={t('patient.documents.descriptionPlaceholder')}
              />
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-[14px] border border-[#D3ECF7] bg-[#F4FAFD] p-3">
              <input
                type="checkbox"
                checked={uploadCareTeamAccess}
                onChange={(event) => setUploadCareTeamAccess(event.target.checked)}
                className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#0A6A96]"
              />
              <span>
                <span className="block text-sm font-bold text-slate-900">{t('patient.documents.allowCareTeam')}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-slate-600">
                  {t('patient.documents.allowCareTeamBody')}
                </span>
              </span>
            </label>
          </div>
        </BottomSheet>
      ) : null}

      {shareModalDocument ? (
        <BottomSheet
          title={t('patient.documents.shareTitle')}
          subtitle={shareSuccess ? undefined : shareModalDocument.name}
          onClose={closeShare}
          closeLabel={t('patient.documents.shareCloseAria')}
          footer={
            shareSuccess ? (
              <button type="button" onClick={closeShare} className={`${ui.btnPrimary} w-full`}>
                {t('patient.documents.shareDone')}
              </button>
            ) : (
              <div className="flex gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-2.5">
                <button type="button" onClick={closeShare} className={ui.btnSecondary}>
                  {t('patient.documents.shareCancel')}
                </button>
                <button type="button" onClick={() => void handleShare()} className={ui.btnPrimary}>
                  <Share2 aria-hidden="true" className="h-4 w-4" />
                  {t('patient.documents.shareConfirm')}
                </button>
              </div>
            )
          }
        >
          {shareSuccess ? (
            <div className="flex flex-col items-center gap-1.5 px-1 pb-3 pt-4 text-center">
              <span className="mb-1 grid h-[52px] w-[52px] place-items-center rounded-full bg-[#ECFDF5] text-[#047857]">
                <Check aria-hidden="true" className="h-[26px] w-[26px]" />
              </span>
              <b className="text-[17px] font-bold text-slate-900">{t('patient.documents.shareSuccessTitle')}</b>
              <p className="max-w-[300px] text-sm leading-normal text-slate-500">
                {shareMethod === 'link'
                  ? t('patient.documents.shareSuccessLink')
                  : shareMethod === 'email'
                    ? t('patient.documents.shareSuccessEmail')
                    : t('patient.documents.shareSuccessWhatsapp')}
              </p>
            </div>
          ) : (
            <div className="pb-3">
              <div className="mt-1 flex items-center gap-3 rounded-[14px] border border-[#EEF2F6] bg-slate-50 p-3">
                {docIcon(shareModalDocument, 36)}
                <span className="min-w-0">
                  <b className="block text-sm font-bold text-slate-900">{shareModalDocument.name}</b>
                  <small className="block text-[13px] text-slate-500">
                    {shareModalDocument.issuedBy} · {formatDate(shareModalDocument.date)}
                  </small>
                </span>
              </div>
              <div role="radiogroup" aria-label={t('patient.documents.shareTitle')} className="my-3 grid grid-cols-3 gap-2">
                {[
                  { id: 'link' as const, label: t('patient.documents.shareMethodLink'), icon: Link2 },
                  { id: 'email' as const, label: t('patient.documents.shareMethodEmail'), icon: Mail },
                  { id: 'whatsapp' as const, label: t('patient.documents.shareMethodWhatsapp'), icon: MessageCircle },
                ].map((m) => {
                  const on = shareMethod === m.id;
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setShareMethod(m.id)}
                      className={`flex min-h-[72px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[14px] border px-1.5 text-center text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#D3ECF7] ${
                        on
                          ? 'border-[#0A6A96] bg-[#E8F4FA] text-[#0A3558] shadow-[0_0_0_1px_#0A6A96]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon aria-hidden="true" className={`h-5 w-5 ${on ? 'text-[#0A6A96]' : 'text-slate-500'}`} />
                      <span className="leading-tight">{m.label}</span>
                    </button>
                  );
                })}
              </div>
              <Note tone="amber" icon={<AlertTriangle aria-hidden="true" className="mt-px h-4 w-4 shrink-0" />}>
                {shareModalDocument.source === 'patient_document_files'
                  ? t('patient.documents.shareDisclaimerFile')
                  : t('patient.documents.shareDisclaimer')}
              </Note>
              {shareError ? (
                <p role="alert" className="mt-3 rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                  {shareError}
                </p>
              ) : null}
            </div>
          )}
        </BottomSheet>
      ) : null}

      {contentModalDocument ? (
        <BottomSheet
          size="lg"
          title={contentModalDocument.name}
          subtitle={`${contentModalDocument.issuedBy} · ${formatDate(contentModalDocument.date)}`}
          onClose={() => setContentModalId(null)}
          closeLabel={t('patient.documents.viewCloseAria')}
          footer={
            <div className="flex gap-2.5 [&>*]:flex-1 sm:justify-end sm:[&>*]:flex-none">
              <button
                type="button"
                onClick={() => void generateDocumentPdf(contentModalDocument).catch(() => undefined)}
                className={ui.btnSecondary}
              >
                <Download aria-hidden="true" className="h-4 w-4 text-[#0A6A96]" />
                {t('patient.documents.download')}
              </button>
              <button type="button" onClick={() => setContentModalId(null)} className={ui.btnPrimary}>
                {t('patient.documents.viewClose')}
              </button>
            </div>
          }
        >
          <div className="pb-3">
            {contentModalDocument.category === 'lab-report'
              ? (() => {
                  const orderId = contentModalDocument.id.replace('lab-', '');
                  const order = (labOrders ?? []).find((o) => o.id === orderId);
                  if (!order) {
                    return <p className="py-8 text-center text-sm text-slate-500">{t('patient.documents.viewNoLabResults')}</p>;
                  }
                  return (
                    <>
                      {kvBox(
                        <>
                          {kvRow(t('patient.documents.viewLab'), order.labName ?? t('patient.documents.labNotRecorded'))}
                          {order.labCity ? kvRow(t('patient.documents.viewLocation'), order.labCity) : null}
                          {kvRow(t('patient.documents.viewOrderedBy'), order.doctorName ?? '—')}
                          {order.doctorSpecialty ? kvRow(t('patient.documents.viewSpecialty'), specialtyLabel(t, uiLang, order.doctorSpecialty)) : null}
                          {kvRow(t('patient.documents.viewOrderDate'), formatDate(order.ordered_at))}
                          {order.results_released_at
                            ? kvRow(t('patient.documents.viewResultsReleased'), formatDate(order.results_released_at))
                            : null}
                          {kvRow(
                            t('patient.documents.viewReviewStatus'),
                            order.reviewStatus === 'reviewed' ? (
                              <Tag tone="green" icon={<CheckCircle aria-hidden="true" className="h-3.5 w-3.5" />}>
                                {t('patient.documents.viewReviewedByDoctor')}
                              </Tag>
                            ) : (
                              <Tag tone="amber" icon={<AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />}>
                                {t('patient.documents.viewPendingReview')}
                              </Tag>
                            )
                          )}
                          {order.lab_order_code
                            ? kvRow(t('patient.documents.viewOrderCode'), <span className="font-mono">{order.lab_order_code}</span>)
                            : null}
                          {kvRow(
                            t('patient.documents.viewTotalTests'),
                            t('patient.documents.viewTestsCount', { count: order.parentItems.length })
                          )}
                          {kvRow(
                            t('patient.documents.viewNormal'),
                            <span className="text-[#047857]">
                              {t('patient.labResults.normalCountBadge', { count: order.normalCount })}
                            </span>
                          )}
                          {order.monitorCount > 0
                            ? kvRow(
                                t('patient.documents.viewToMonitor'),
                                <span className="text-[#B45309]">
                                  {t('patient.labResults.monitorCountBadge', { count: order.monitorCount })}
                                </span>
                              )
                            : null}
                        </>
                      )}

                      {smallLabel(t('patient.documents.viewTestResults'))}
                      {order.parentItems.map((item) => {
                        const isAbnormal = item.is_abnormal === true;
                        return (
                          <div key={item.id} className="mb-2 rounded-[14px] border border-[#EEF2F6] px-3 py-2.5">
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="min-w-0 flex-1">
                                <b className={`${ui.itemTitle} block`}>{item.test_name}</b>
                                {item.display_name_long ? (
                                  <small className="mt-0.5 block text-[13px] text-slate-500">{item.display_name_long}</small>
                                ) : null}
                                {item.reference_text ? (
                                  <small className="mt-0.5 block text-[13px] text-slate-500">
                                    {t('patient.documents.viewRefLabel')} <span dir="ltr">{item.reference_text}</span>
                                  </small>
                                ) : null}
                                {item.patient_explanation ? (
                                  <small className="mt-0.5 block text-[13px] text-slate-600">{item.patient_explanation}</small>
                                ) : null}
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span className="whitespace-nowrap font-mono text-sm font-bold text-slate-900">
                                  {item.numeric_value != null
                                    ? `${item.numeric_value}${item.result_unit ? ` ${item.result_unit}` : ''}`
                                    : item.result_value != null && item.result_value.trim() !== ''
                                      ? `${item.result_value}${item.result_unit ? ` ${item.result_unit}` : ''}`
                                      : t('patient.documents.viewPending')}
                                </span>
                                <Tag tone={isAbnormal ? 'amber' : 'green'}>{plain(t(LAB_STATUS_KEY[labItemDisplayStatus(item)]))}</Tag>
                              </div>
                            </div>
                            {item.doctor_comment ? (
                              <div className="mt-2 rounded-xl border border-[#D3ECF7] bg-[#F4FAFD] px-3 py-2 text-sm text-slate-700">
                                <b className="block text-[13px] text-[#0A3558]">{t('patient.documents.viewDoctorNote')}</b>
                                "{item.doctor_comment}"
                              </div>
                            ) : null}
                          </div>
                        );
                      })}

                      {order.overall_comment ? (
                        <div className="mt-2 rounded-xl border border-[#D3ECF7] bg-[#F4FAFD] px-3 py-2 text-sm text-slate-700">
                          <b className="block text-[13px] text-[#0A3558]">{t('patient.documents.viewDoctorComment')}</b>
                          "{order.overall_comment}"
                          {order.doctorName ? (
                            <span className="mt-0.5 block text-[13px] text-slate-500">
                              — {order.doctorName}
                              {order.doctorSpecialty ? `, ${specialtyLabel(t, uiLang, order.doctorSpecialty)}` : ''}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  );
                })()
              : contentModalDocument.category === 'prescription'
                ? (() => {
                    const rxId = contentModalDocument.id.replace('rx-', '');
                    const rx = (prescriptions ?? []).find((p) => p.id === rxId);
                    if (!rx) {
                      return <p className="py-8 text-center text-sm text-slate-500">{t('patient.documents.viewNoPrescription')}</p>;
                    }
                    return (
                      <>
                        {kvBox(
                          <>
                            {kvRow(t('patient.documents.viewPrescribedBy'), rx.doctorName)}
                            {rx.doctorSpecialty ? kvRow(t('patient.documents.viewSpecialty'), specialtyLabel(t, uiLang, rx.doctorSpecialty)) : null}
                            {kvRow(t('patient.documents.viewPrescribedOn'), formatDate(rx.prescribed_at))}
                            {kvRow(
                              t('patient.documents.viewStatus'),
                              <Tag tone={rx.status === 'active' ? 'green' : 'grey'}>{t(`patient.documents.rxStatus.${rx.status}`)}</Tag>
                            )}
                            {kvRow(
                              t('patient.documents.viewTotalMedications'),
                              t('patient.documents.viewMedicationsCount', { count: rx.items.length })
                            )}
                            {rx.pharmacyName ? kvRow(t('patient.documents.viewPharmacy'), rx.pharmacyName) : null}
                            {kvRow(
                              t('patient.documents.viewPharmacyStatus'),
                              rx.pharmacyStatus ? (
                                PHARMACY_DONE[rx.pharmacyStatus] ? (
                                  <Tag tone="green" icon={<CheckCircle aria-hidden="true" className="h-3.5 w-3.5" />}>
                                    {t(`patient.documents.pharmacyStatus.${rx.pharmacyStatus}`)}
                                  </Tag>
                                ) : (
                                  <Tag tone="amber">{t(`patient.documents.pharmacyStatus.${rx.pharmacyStatus}`)}</Tag>
                                )
                              ) : (
                                '—'
                              )
                            )}
                          </>
                        )}

                        {smallLabel(t('patient.documents.viewMedications'))}
                        {rx.items.map((item) => (
                          <div key={item.id} className="mb-2 rounded-[14px] border border-[#EEF2F6] px-3 py-2.5">
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="min-w-0 flex-1">
                                <b className={`${ui.itemTitle} block`}>
                                  {item.medication_name} {item.dosage ?? ''}
                                </b>
                                {item.frequency || item.duration ? (
                                  <span className="mt-1 flex flex-wrap gap-1">
                                    {item.frequency ? <Tag tone="grey">{item.frequency}</Tag> : null}
                                    {item.duration ? <Tag tone="grey">{item.duration}</Tag> : null}
                                  </span>
                                ) : null}
                                {item.instructions ? (
                                  <small className="mt-1 block text-[13px] text-slate-500">{item.instructions}</small>
                                ) : null}
                                {item.quantity != null ? (
                                  <small className="mt-0.5 block text-[13px] text-slate-500">
                                    {t('patient.documents.viewQty', { quantity: item.quantity })}
                                  </small>
                                ) : null}
                              </div>
                              {item.is_dispensed ? (
                                <Tag tone="green" icon={<CheckCircle aria-hidden="true" className="h-3.5 w-3.5" />}>
                                  {t('patient.documents.viewDispensed')}
                                </Tag>
                              ) : (
                                <Tag tone="amber">{t('patient.documents.viewPending')}</Tag>
                              )}
                            </div>
                          </div>
                        ))}
                      </>
                    );
                  })()
                : (() => {
                    const planId = contentModalDocument.id.replace('insurance-', '');
                    const plan = (insurance?.plans ?? []).find((p) => p.id === planId);
                    if (!plan) {
                      return <p className="py-8 text-center text-sm text-slate-500">{t('patient.documents.viewNoInsurance')}</p>;
                    }
                    return kvBox(
                      <>
                        {kvRow(t('patient.documents.viewPlanName'), plan.planName)}
                        {kvRow(t('patient.documents.viewProvider'), plan.providerCompany)}
                        {plan.policyNumber
                          ? kvRow(t('patient.documents.viewPolicyNumber'), <span className="font-mono">{plan.policyNumber}</span>)
                          : null}
                        {plan.memberId
                          ? kvRow(t('patient.documents.viewMemberId'), <span className="font-mono">{plan.memberId}</span>)
                          : null}
                        {plan.coPayPercent != null ? kvRow(t('patient.documents.viewCoPay'), `${digits(plan.coPayPercent)}${localePercentSign(uiLang)}`) : null}
                        {plan.validFrom ? kvRow(t('patient.documents.viewValidFrom'), formatDate(plan.validFrom)) : null}
                        {plan.validUntil ? kvRow(t('patient.documents.viewValidUntil'), formatDate(plan.validUntil)) : null}
                        {kvRow(
                          t('patient.documents.viewStatus'),
                          plan.isActive ? (
                            <Tag tone="green" icon={<CheckCircle aria-hidden="true" className="h-3.5 w-3.5" />}>
                              {t('patient.documents.viewActive')}
                            </Tag>
                          ) : (
                            <Tag tone="amber">{t('patient.documents.viewInactive')}</Tag>
                          )
                        )}
                      </>
                    );
                  })()}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
};
