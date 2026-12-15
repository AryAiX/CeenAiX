import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Eye, ScanLine, Share2 } from 'lucide-react';
import { Skeleton } from '../../components/Skeleton';
import { BOX, EmptyBox, LineMark, SectionTabs, StatCell, StatStrip, type SectionTab } from '../../components/patient-ui/SectionParts';
import { ui } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { useImagingStudies } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { dateTimeFormatWithNumerals, formatLocaleDigits, resolveLocale } from '../../lib/i18n-ui';

/**
 * Imaging & Scans, approved demo v9 (rezhina 2026-12-04): plain title, bluish indigo (#3F4FD6) number boxes
 * named after the tabs in tab order (design D, like the rebuilt Lab results), the grey tab bar and one white box per tab.
 */

type ImagingTab = 'recent' | 'viewer' | 'reports' | 'findings' | 'scheduled';

interface ImagingStudy {
  id: string;
  date: string;
  releasedAt: string | null;
  modality: string;
  studyType: string;
  facility: string;
  orderedBy: string;
  status: 'reviewed' | 'pending';
  findings: Array<{ label: string; severity: 'normal' | 'monitor' | 'pending'; value: string }>;
  impression: string;
  accessionNumber: string;
}

// Long scan types get their usual short form, so the tile never cuts a word ("Ultras…").
const MODALITY_SHORT: Record<string, string> = {
  ultrasound: 'US',
  ultrasonography: 'US',
  sonography: 'US',
  echocardiogram: 'Echo',
  echocardiography: 'Echo',
  mammogram: 'Mammo',
  mammography: 'Mammo',
  'bone density': 'DEXA',
  'computed tomography': 'CT',
  'magnetic resonance imaging': 'MRI',
};

/** Modality tile: 42px on iPhone, 48px on desktop, indigo tint with ink text (MRI, CT, X-Ray, US, DEXA). */
const ModalityTile = ({ modality }: { modality: string }) => {
  const label = MODALITY_SHORT[modality.trim().toLowerCase()] ?? modality.trim();
  return (
    <span
      aria-hidden="true"
      className={`grid h-[42px] w-[42px] shrink-0 place-items-center overflow-hidden rounded-xl bg-[#ECEEFD] font-extrabold text-[#26307F] md:h-12 md:w-12 md:rounded-[14px] ${
        // Five-letter names (X-Ray) get a size smaller so they fit the tile whole.
        label.length > 4 ? 'text-[11px] tracking-normal md:text-xs' : 'text-xs tracking-[0.02em] md:text-[13px]'
      }`}
    >
      {label.length > 5 ? (
        // Any other long name: a scan mark instead of a cut word. The full name is in the row title.
        <ScanLine className="h-5 w-5" />
      ) : (
        <span className="max-w-full truncate">{label}</span>
      )}
    </span>
  );
};

/** Grey number for 0 or "—" in a box (no line under it), as in the demo's New account view. */
const boxValue = (value: ReactNode, isEmpty: boolean) => (isEmpty ? <span className="text-slate-400">{value}</span> : value);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Bone density scan (DEXA)" -> "Bone density scan", "MRI Knee (left)" -> "Knee (left)". */
const nameWithoutModality = (name: string, modality: string) => {
  if (!modality) return name;
  const mod = escapeRegExp(modality);
  const trimmed = name
    .replace(new RegExp(`\\s*\\(${mod}\\)`, 'i'), '')
    .replace(new RegExp(`^${mod}\\s+`, 'i'), '')
    .trim();
  return trimmed || name;
};

export const PatientImaging = () => {
  const { t, i18n } = useTranslation('common');
  const { user } = useAuth();
  const { data: imagingStudies, loading, error, refetch } = useImagingStudies(user?.id, 'patient');
  // QA-561: the patient sees a plain message; the database error only goes to the console.
  useEffect(() => {
    if (error) console.error('[PatientImaging] studies failed to load:', error);
  }, [error]);
  const [activeTab, setActiveTab] = useState<ImagingTab>('recent');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const uiLang = i18n.language ?? 'en';
  const locale = resolveLocale(uiLang);
  const digits = (value: number) => formatLocaleDigits(value, uiLang);
  const formatWith = (value: string, options: Intl.DateTimeFormatOptions) =>
    new Date(value).toLocaleDateString(locale, dateTimeFormatWithNumerals(uiLang, options));
  const formatDate = (value: string) => formatWith(value, { year: 'numeric', month: 'short', day: 'numeric' });
  const formatDayMonth = (value: string) => formatWith(value, { month: 'short', day: 'numeric' });
  const formatMonthYear = (value: string) => formatWith(value, { month: 'short', year: 'numeric' });
  const notReleased = t('patientUi.imaging.notReleased');

  const studies = useMemo<ImagingStudy[]>(() => {
    return (imagingStudies ?? [])
      .map((study) => ({
        id: study.id,
        date: study.releasedAt ?? study.scheduledAt ?? new Date().toISOString(),
        releasedAt: study.releasedAt,
        modality: study.modality,
        studyType: study.studyName,
        facility: study.clinicName || t('patient.imaging.facilityNotRecorded'),
        orderedBy: study.doctorName || t('patient.imaging.careTeam'),
        status: study.status === 'released' ? 'reviewed' as const : 'pending' as const,
        findings: [
          {
            label: study.studyName,
            severity:
              study.status !== 'released'
                ? 'pending' as const
                : study.alerts.length > 0 || study.recommendations
                  ? 'monitor' as const
                  : 'normal' as const,
            value:
              study.status === 'released'
                ? study.findings ?? study.impression ?? t('patient.imaging.noReferenceRange')
                : notReleased,
          },
        ],
        impression:
          study.status === 'released'
            ? study.impression ?? study.findings ?? t('patient.imaging.impressionPending')
            : notReleased,
        accessionNumber: study.accession,
      }))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [imagingStudies, t, notReleased]);

  const selectedStudy = studies.find((study) => study.id === selectedId) ?? studies[0] ?? null;
  const pendingCount = studies.filter((study) => study.status === 'pending').length;
  const reviewedCount = studies.filter((study) => study.status === 'reviewed').length;
  const followUpStudies = studies.filter((study) => study.findings.some((finding) => finding.severity === 'monitor'));
  const followUpCount = followUpStudies.length;
  const scheduled = (imagingStudies ?? []).filter((study) => study.status !== 'released');
  const releasedStudies = studies.filter((study) => study.status === 'reviewed');

  // Lines under the box numbers (design D).
  const earliestStudy = studies.length > 0 ? studies[studies.length - 1] : null;
  const newestRelease = releasedStudies
    .map((study) => study.releasedAt ?? study.date)
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];
  const nowMs = Date.now();
  const nextScheduledAt = scheduled
    .map((study) => study.scheduledAt)
    .filter((value): value is string => Boolean(value) && new Date(value as string).getTime() > nowMs)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];
  const scheduledLine =
    scheduled.length > 0
      ? [
          nextScheduledAt ? t('patientUi.imaging.boxes.nextOn', { date: formatDayMonth(nextScheduledAt) }) : null,
          t('patientUi.imaging.boxes.reportsPending', { count: pendingCount, defaultValue: '' }).replace(
            String(pendingCount),
            digits(pendingCount),
          ),
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  const openStudy = (id: string) => {
    setSelectedId(id);
    setActiveTab('viewer');
  };

  const tabs: Array<SectionTab<ImagingTab>> = [
    { id: 'recent', label: t('patient.imaging.tabRecent'), count: studies.length },
    { id: 'viewer', label: t('patient.imaging.tabViewer') },
    { id: 'reports', label: t('patient.imaging.tabReports') },
    { id: 'findings', label: t('patient.imaging.tabFindings') },
    { id: 'scheduled', label: t('patient.imaging.tabScheduled'), count: scheduled.length },
  ];

  const shareStudies = () => {
    // Real client-side export of the studies list so patients can
    // send their imaging history to an external provider.
    // QA-562: labels, dates and status words follow the page language and match what the page shows.
    const lines = [
      `${t('patient.imaging.title')} — ${formatDate(new Date().toISOString())}`,
      '',
      ...studies.map((study) =>
        [
          `• ${study.modality ?? ''} ${study.studyType ?? ''}`.trim(),
          `  ${t('patient.imaging.date')}: ${formatDate(study.date)}`,
          `  ${t('patient.imaging.facility')}: ${study.facility}`,
          `  ${t('patient.imaging.shareStatusLabel')}: ${
            study.status === 'reviewed' ? t('patient.imaging.statusReleased') : t('patient.imaging.statusNotReleased')
          }`,
        ]
          .filter(Boolean)
          .join('\n')
      ),
    ];
    const body = lines.join('\n');
    if (navigator.share) {
      void navigator.share({ title: t('patient.imaging.title'), text: body }).catch(() => undefined);
      return;
    }
    const subject = encodeURIComponent(t('patient.imaging.title'));
    const mailto = `mailto:?subject=${subject}&body=${encodeURIComponent(body)}`;
    window.location.href = mailto;
  };

  const shareButton = (className: string) => (
    <button type="button" onClick={shareStudies} className={`${ui.btnSmallSecondary} ${className}`}>
      <Share2 className="h-4 w-4 text-[#3F4FD6]" aria-hidden="true" />
      {t('patient.imaging.shareStudies')}
    </button>
  );

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        <h1 className={ui.pageTitle}>{t('nav.imagingScans')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.imaging.subtitlePlain')}</p>
        <Skeleton className="mt-4 h-28 w-full rounded-[20px]" />
        <Skeleton className="mt-3 h-12 w-full rounded-[14px]" />
        <Skeleton className="mt-3 h-80 w-full rounded-[20px]" />
      </div>
    );
  }

  const noStudies = studies.length === 0;

  const renderRecent = () => {
    if (noStudies) {
      return <EmptyBox icon="layers" tone="indigo" title={t('patient.imaging.emptyTitle')} body={t('patient.imaging.emptyBodyPatient')} />;
    }
    return (
      <div className={`${BOX} mb-3 divide-y divide-[#EEF2F6] overflow-hidden`}>
        {studies.map((study) => {
          const pill = (
            <StatusPill tone={study.status === 'reviewed' ? 'green' : 'grey'}>
              {/* 'reviewed' here only means the report was released by radiology. */}
              {study.status === 'reviewed' ? t('patient.imaging.statusReleased') : t('patient.imaging.statusNotReleased')}
            </StatusPill>
          );
          return (
            <button
              key={study.id}
              type="button"
              onClick={() => openStudy(study.id)}
              className="flex w-full items-start gap-3 px-4 py-3.5 text-start transition hover:bg-[#FAFBFF] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-[#D3ECF7] md:gap-3.5"
            >
              <ModalityTile modality={study.modality} />
              <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <b className={ui.itemTitle}>
                <bdi>{study.studyType}</bdi>
              </b>
                <span className="text-[13px] leading-snug text-slate-500">
                  <span className="whitespace-nowrap">{formatDate(study.date)}</span> · {study.facility}
                </span>
                {study.status === 'reviewed' ? (
                  <span className="text-sm leading-normal text-slate-700 max-md:line-clamp-2">
                    <bdi>{study.impression}</bdi>
                  </span>
                ) : null}
                <span className="mt-1.5 md:hidden">{pill}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2 self-center">
                <span className="max-md:hidden">{pill}</span>
                <ChevronRight className="h-[18px] w-[18px] text-slate-400 rtl:rotate-180" aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const renderViewer = () => {
    if (!selectedStudy) {
      return <EmptyBox icon="image" tone="indigo" title={t('patient.imaging.emptyTitle')} body={t('patient.imaging.emptyBodyPatient')} />;
    }
    const details: Array<[string, string]> = [
      [t('patient.imaging.facility'), selectedStudy.facility],
      [t('patient.imaging.orderedBy'), selectedStudy.orderedBy],
      [t('patient.imaging.date'), formatDate(selectedStudy.date)],
      [t('patient.imaging.impression'), selectedStudy.impression],
    ];
    return (
      <div className="mb-3 grid items-start gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:gap-4">
        <div className="rounded-[20px] bg-[#0F172A] p-4 text-white">
          <div className="mb-3 flex items-start justify-between gap-2.5">
            <span className="min-w-0">
              <b className="block text-base font-bold leading-snug">
                <bdi>{selectedStudy.studyType}</bdi>
              </b>
              <small className="text-[13px] tabular-nums tracking-[0.01em] text-slate-400">{selectedStudy.accessionNumber}</small>
            </span>
            <LineMark name="eye" tone="indigo" className="!text-[#A5B4FC]" />
          </div>
          <div className="flex min-h-[190px] flex-col items-center justify-center gap-3 rounded-[14px] border border-white/10 bg-[#1E293B] p-5 text-center md:min-h-[300px]">
            <LineMark name="image" tone="indigo" size={44} className="!text-[#A5B4FC]" />
            <p className="max-w-[280px] text-sm leading-normal text-slate-300">{t('patient.imaging.viewerUnavailable')}</p>
          </div>
        </div>
        <div className={`${BOX} p-4`}>
          <h3 className={`${ui.sectionTitle} mb-1.5`}>{t('patient.imaging.studyDetails')}</h3>
          <dl>
            {details.map(([term, value]) => (
              <div key={term} className="border-t border-[#EEF2F6] py-[9px] first:border-t-0">
                <dt className="text-[13px] text-slate-500">{term}</dt>
                <dd className="mt-0.5 text-sm font-semibold leading-normal text-slate-900">
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    );
  };

  const renderReports = () => {
    // With no studies only the reports empty state shows (it used to show two empty boxes).
    if (releasedStudies.length === 0) {
      return (
        <EmptyBox
          icon="file"
          tone="indigo"
          title={t('patient.imaging.noReportsTitle', { defaultValue: 'No released imaging reports yet' })}
          body={t('patient.imaging.noReportsBody', { defaultValue: 'Reports will appear here after radiology releases them.' })}
        />
      );
    }
    return (
      <div className={`${BOX} mb-3 divide-y divide-[#EEF2F6] overflow-hidden`}>
        {releasedStudies.map((study) => (
          <div key={study.id} className="flex items-center gap-3 px-4 py-3.5 md:gap-3.5">
            <span className="cx-icon-sq grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#ECEEFD]">
              <LineMark name="file" tone="indigo" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <b className={ui.itemTitle}>
                <bdi>{study.studyType}</bdi>
              </b>
              <span className="text-[13px] tabular-nums tracking-[0.01em] text-slate-500">{study.accessionNumber}</span>
            </span>
            <button
              type="button"
              onClick={() => openStudy(study.id)}
              className={ui.btnSmallSecondary.replace('text-slate-800', 'text-[#26307F]')}
            >
              <Eye className="h-4 w-4 text-[#3F4FD6]" aria-hidden="true" />
              {t('patient.imaging.viewReport')}
            </button>
          </div>
        ))}
      </div>
    );
  };

  const SEVERITY_TONE = { normal: 'green', monitor: 'amber', pending: 'grey' } as const;

  const renderFindings = () => {
    if (noStudies) {
      return <EmptyBox icon="flag" tone="indigo" title={t('patient.imaging.emptyTitle')} body={t('patient.imaging.emptyBodyPatient')} />;
    }
    return (
      <div className={`${BOX} mb-3 divide-y divide-[#EEF2F6] overflow-hidden`}>
        {studies.flatMap((study) =>
          study.findings.map((finding) => (
            <div key={`${study.id}-${finding.label}`} className="flex flex-col gap-[3px] px-4 py-3.5">
              <span className="flex items-start justify-between gap-2">
                <b className={`${ui.itemTitle} min-w-0`}>
                  <bdi>{finding.label}</bdi>
                </b>
                <StatusPill tone={SEVERITY_TONE[finding.severity]}>{t(`patient.imaging.finding.${finding.severity}`)}</StatusPill>
              </span>
              <span className="text-sm leading-normal text-slate-700">
                <bdi>{finding.value}</bdi>
              </span>
            </div>
          ))
        )}
      </div>
    );
  };

  const renderScheduled = () => {
    if (scheduled.length === 0) {
      return <EmptyBox icon="clock" tone="indigo" title={t('patient.imaging.noScheduledTitle')} body={t('patient.imaging.noScheduledBody')} />;
    }
    return (
      <div className={`${BOX} mb-3 divide-y divide-[#EEF2F6] overflow-hidden`}>
        {scheduled.map((study) => (
          <div key={study.id} className="flex items-center gap-3 px-4 py-3.5 md:gap-3.5">
            <ModalityTile modality={study.modality} />
            <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <b className={ui.itemTitle}>
                <bdi>{study.studyName ?? t('patient.imaging.scheduledStudy')}</bdi>
              </b>
              <span className="text-[13px] leading-snug text-slate-500">
                <span className="whitespace-nowrap">{formatDate(study.scheduledAt ?? new Date().toISOString())}</span> ·{' '}
                {study.clinicName ?? t('patient.imaging.facilityNotRecorded')}
              </span>
            </span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
      {error ? (
        <div className="mb-4 rounded-[14px] border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          <p>{t('patient.imaging.loadError')}</p>
          <button type="button" onClick={() => void refetch()} className="mt-2 font-semibold text-red-800 underline">
            {t('shared.retry', { defaultValue: 'Retry' })}
          </button>
        </div>
      ) : null}

      {/* Plain title; Share Studies is the small white button (desktop: right of the title block; iPhone: on the title row). */}
      <div className={`${ui.pageHeaderGap} cx-app-head-row md:flex md:items-start md:justify-between md:gap-3.5`}>
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2.5">
            <h1 className={ui.pageTitle}>{t('nav.imagingScans')}</h1>
            {shareButton('md:hidden cx-app-hide')}
          </div>
          <p className={ui.pageSubtitle}>{t('patient.imaging.subtitlePlain')}</p>
        </div>
        {shareButton('max-md:hidden cx-app-show')}
      </div>

      {/* One box per tab, same names and order as the tab bar (design D, rezhina 2026-12-04). Reports pending sits in the Scheduled line. */}
      <StatStrip tone="indigo">
        <StatCell
          icon="layers"
          tone="indigo"
          value={boxValue(digits(studies.length), noStudies)}
          label={t('patient.imaging.tabRecent')}
          sub={earliestStudy ? t('patientUi.imaging.boxes.since', { month: formatMonthYear(earliestStudy.date) }) : undefined}
          onClick={() => setActiveTab('recent')}
          testId="imaging-box-recent"
        />
        <StatCell
          icon="eye"
          tone="indigo"
          value={boxValue(selectedStudy ? selectedStudy.modality : '—', !selectedStudy)}
          label={t('patient.imaging.tabViewer')}
          sub={
            selectedStudy
              ? <bdi>{nameWithoutModality(selectedStudy.studyType, selectedStudy.modality)}</bdi>
              : t('patientUi.imaging.boxes.noStudyOpen')
          }
          onClick={() => setActiveTab('viewer')}
          testId="imaging-box-viewer"
        />
        <StatCell
          icon="fileCheck"
          tone="indigo"
          value={boxValue(digits(reviewedCount), reviewedCount === 0)}
          label={t('patient.imaging.tabReports')}
          sub={newestRelease ? t('patientUi.imaging.boxes.newest', { date: formatDayMonth(newestRelease) }) : undefined}
          onClick={() => setActiveTab('reports')}
          testId="imaging-box-reports"
        />
        <StatCell
          icon="flag"
          tone="indigo"
          value={boxValue(digits(followUpCount), followUpCount === 0)}
          label={t('patient.imaging.tabFindings')}
          sub={
            followUpCount > 1
              ? t('patientUi.imaging.boxes.followUpMore', { name: followUpStudies[0].studyType, count: followUpCount - 1 }).replace(
                  `+${followUpCount - 1}`,
                  `+${digits(followUpCount - 1)}`,
                )
              : followUpCount === 1
                ? t('patientUi.imaging.boxes.followUp', { name: followUpStudies[0].studyType })
                : undefined
          }
          subTone="amber"
          onClick={() => setActiveTab('findings')}
          testId="imaging-box-findings"
        />
        <StatCell
          icon="clock"
          tone="indigo"
          value={boxValue(digits(scheduled.length), scheduled.length === 0)}
          label={t('patient.imaging.tabScheduled')}
          sub={scheduledLine}
          onClick={() => setActiveTab('scheduled')}
          testId="imaging-box-scheduled"
        />
      </StatStrip>

      <SectionTabs
        tabs={tabs}
        active={activeTab}
        onChange={setActiveTab}
        label={t('patientUi.imaging.tabsLabel')}
        formatCount={digits}
        moreLabel={t('patientUi.sections.moreTabs')}
        earlierLabel={t('patientUi.sections.earlierTabs')}
      />

      {/* No forced height: a short tab ends the page right after it (review 2A). */}
      <div role="tabpanel">
        {activeTab === 'recent' ? renderRecent() : null}
        {activeTab === 'viewer' ? renderViewer() : null}
        {activeTab === 'reports' ? renderReports() : null}
        {activeTab === 'findings' ? renderFindings() : null}
        {activeTab === 'scheduled' ? renderScheduled() : null}
      </div>
    </div>
  );
};
