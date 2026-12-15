import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../components/Skeleton';
import { PathIcon, type PathIconName } from '../../components/patient-ui/PathIcon';
import { BOX, EmptyInline, SectionTabs } from '../../components/patient-ui/SectionParts';
import { insuranceUi as iui, ui, type StatusTone } from '../../components/patient-ui/ui';
import { StatusPill } from '../../components/patient-ui/ui-parts';
import { resolvePatientDocumentUrl, usePatientInsurance, type PatientInsuranceActivity } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { dateTimeFormatWithNumerals, formatLocaleDigits, localePercentSign, planWordLabel, resolveLocale } from '../../lib/i18n-ui';
import { saveTextFile } from '../../lib/save-file';
import { useAppLook } from '../../lib/app-look';

type InsuranceTab = 'claims' | 'preauth' | 'benefits' | 'documents';
type StatusFilter = 'all' | PatientInsuranceActivity['status'];

const SERVICE_TYPE_KEYS: Record<PatientInsuranceActivity['serviceType'], string> = {
  Consultation: 'patient.insurance.serviceType.consultation',
  Laboratory: 'patient.insurance.serviceType.laboratory',
  Pharmacy: 'patient.insurance.serviceType.pharmacy',
  'Insurance Claim': 'patient.insurance.serviceType.claim',
  'Pre-Authorization': 'patient.insurance.serviceType.preauth',
};

/** Status colours only for status; "In review" is grey (approved demo v5, 2026-12-03). */
const STATUS_TONE: Record<PatientInsuranceActivity['status'], StatusTone> = {
  approved: 'green',
  pending: 'amber',
  review: 'grey',
  denied: 'red',
};

/** Navy note (pre-authorization guidance, contact insurer). */
/** Insurance text boxes: the shared box, with the navy focus ring this section already uses. */
const navyField = (cls: string) => cls.replace('focus:border-[#0A6A96]', 'focus:border-[#1D4ED8]').replace('focus:ring-[#D3ECF7]', 'focus:ring-[#DBE6F7]');

const NAVY_NOTE = 'flex items-start gap-2.5 rounded-[14px] border border-[#DCE5F2] bg-[#F1F5FB] px-3 py-2.5 text-sm leading-snug text-[#1E3A5F]';

/** Small navy icon tile used beside benefits and documents. */
const NavyTile = ({ name }: { name: PathIconName }) => (
  <span className="cx-icon-sq grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[#EEF3FA] text-[#1E3A8A]">
    <PathIcon name={name} size={18} />
  </span>
);

export const PatientInsurance = () => {
  const { t, i18n } = useTranslation('common');
  // Phone app: shorter page names in the top row (Parnia's review #26); the website keeps its own.
  const appMode = useAppLook().app;
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, error, refetch } = usePatientInsurance(user?.id);
  // QA-561: the patient sees a plain message; the database error only goes to the console.
  useEffect(() => {
    if (error) console.error('[PatientInsurance] insurance failed to load:', error);
  }, [error]);
  const [tab, setTab] = useState<InsuranceTab>('claims');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [showExclusions, setShowExclusions] = useState(false);
  const [cardActionMessage, setCardActionMessage] = useState<string | null>(null);
  const [cardPhotoLink, setCardPhotoLink] = useState<string | null>(null);
  const [contactInfoOpen, setContactInfoOpen] = useState(false);

  const uiLang = i18n.language ?? 'en';
  const locale = resolveLocale(uiLang);
  const formatDate = (value: string | null | undefined) =>
    value
      ? new Date(value).toLocaleDateString(
          locale,
          dateTimeFormatWithNumerals(uiLang, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })
        )
      : t('shared.notAvailable', 'N/A');
  const money = (value: number | null | undefined) =>
    value == null
      ? '—'
      : `AED ${uiLang.startsWith('en') ? Math.round(value).toLocaleString('en-US') : formatLocaleDigits(Math.round(value), uiLang)}`;

  const primaryPlan = data?.primaryPlan ?? null;

  useEffect(() => {
    let active = true;
    const cardPhotoUrl = primaryPlan?.cardPhotoUrl;
    if (!cardPhotoUrl) {
      setCardPhotoLink(null);
      return;
    }
    void resolvePatientDocumentUrl(cardPhotoUrl)
      .then((url) => {
        if (active) setCardPhotoLink(url);
      })
      .catch(() => {
        if (active) setCardPhotoLink(null);
      });
    return () => {
      active = false;
    };
  }, [primaryPlan?.cardPhotoUrl]);

  const handleDownloadCard = () => {
    setCardActionMessage(null);
    if (cardPhotoLink) {
      window.open(cardPhotoLink, '_blank', 'noopener,noreferrer');
      return;
    }
    const lines = [
      t('patient.insurance.cardSummary.title'),
      `${t('patient.insurance.cardSummary.provider')}: ${primaryPlan?.providerCompany ?? '—'}`,
      `${t('patient.insurance.cardSummary.member')}: ${data?.patientName ?? '—'}`,
      `${t('patient.insurance.cardSummary.memberId')}: ${primaryPlan?.memberId ?? primaryPlan?.policyNumber ?? '—'}`,
      `${t('patient.insurance.cardSummary.plan')}: ${primaryPlan?.planName ?? '—'}`,
      `${t('patient.insurance.cardSummary.validUntil')}: ${formatDate(primaryPlan?.validUntil)}`,
    ];
    // saveTextFile also works inside the phone app, where a blob: download does nothing (QA-096).
    saveTextFile(
      lines.join('\n'),
      `insurance-card-summary-${new Date().toISOString().slice(0, 10)}.txt`,
      'text/plain'
    ).catch(() => {
      setCardActionMessage(
        t('patient.insurance.cardDownloadError', { defaultValue: 'Could not prepare a download. Please try again.' })
      );
    });
  };

  // No insurer email or phone is stored, so this only shows a message.
  const handleContactInsurer = () => {
    setContactInfoOpen((open) => !open);
  };
  const insurerName = primaryPlan?.providerCompany ?? t('patient.insurance.contactInsurer');
  const memberReference = primaryPlan?.memberId ?? primaryPlan?.policyNumber ?? null;
  const coPay = primaryPlan?.coPayPercent ?? null;
  const coveredPercent = coPay == null ? null : Math.max(0, 100 - coPay);
  const annualLimit = primaryPlan?.annualLimit ?? null;
  const annualUsed = primaryPlan?.annualLimitUsed ?? 0;
  const usedPct = annualLimit && annualLimit > 0 ? Math.min(100, (annualUsed / annualLimit) * 100) : 0;

  const activity = useMemo(() => data?.activity ?? [], [data?.activity]);
  const totals = useMemo(
    () =>
      activity.reduce(
        (acc, row) => ({
          total: acc.total + row.totalEstimate,
          covered: acc.covered + row.coveredEstimate,
          patient: acc.patient + row.patientShareEstimate,
          pending: acc.pending + (row.status === 'pending' ? 1 : 0),
        }),
        { total: 0, covered: 0, patient: 0, pending: 0 }
      ),
    [activity]
  );

  const filteredActivity = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activity.filter((row) => {
      const matchesStatus = statusFilter === 'all' || row.status === statusFilter;
      const matchesSearch =
        !q ||
        row.provider.toLowerCase().includes(q) ||
        row.service.toLowerCase().includes(q) ||
        row.referenceCode.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [activity, search, statusFilter]);

  const tabs: Array<{ key: InsuranceTab; label: string; badge?: number }> = [
    { key: 'claims', label: t('patient.insurance.tabClaims'), badge: activity.length },
    { key: 'preauth', label: t('patient.insurance.tabPreauth') },
    { key: 'benefits', label: t('patient.insurance.tabBenefits') },
    { key: 'documents', label: t('patient.insurance.tabDocuments') },
  ];

  const benefits = [
    {
      icon: 'stethoscope' as PathIconName,
      name: t('patient.insurance.benefitSpecialists'),
      pct: coveredPercent == null ? '—' : `${formatLocaleDigits(coveredPercent, uiLang)}${localePercentSign(uiLang)}`,
      copay: coPay == null ? t('patient.insurance.planNeeded') : t('patient.insurance.coPayPct', { percent: formatLocaleDigits(coPay, uiLang) }),
      notes: t('patient.insurance.benefitSpecialistsNote'),
    },
    {
      icon: 'flask' as PathIconName,
      name: t('patient.insurance.benefitLabs'),
      pct: coveredPercent == null ? '—' : `${formatLocaleDigits(coveredPercent, uiLang)}${localePercentSign(uiLang)}`,
      copay: coPay == null ? t('patient.insurance.planNeeded') : t('patient.insurance.coPayPct', { percent: formatLocaleDigits(coPay, uiLang) }),
      notes: t('patient.insurance.benefitLabsEstimate'),
    },
    {
      icon: 'bottle' as PathIconName,
      name: t('patient.insurance.benefitPharmacy'),
      pct: coveredPercent == null ? '—' : `${formatLocaleDigits(Math.max(0, coveredPercent - 10), uiLang)}${localePercentSign(uiLang)}`,
      copay: coPay == null ? t('patient.insurance.planNeeded') : t('patient.insurance.pharmacyCoPayNote'),
      notes: t('patient.insurance.benefitPharmacyEstimate'),
    },
    {
      icon: 'video' as PathIconName,
      name: t('patient.insurance.benefitTelehealth'),
      pct: coveredPercent == null ? '—' : `${formatLocaleDigits(coveredPercent, uiLang)}${localePercentSign(uiLang)}`,
      copay: coPay == null ? t('patient.insurance.planNeeded') : t('patient.insurance.coPayPct', { percent: formatLocaleDigits(coPay, uiLang) }),
      notes: t('patient.insurance.benefitTelehealthEstimate'),
    },
    {
      icon: 'leaf' as PathIconName,
      name: t('patient.insurance.benefitPreventive'),
      pct: primaryPlan ? `${formatLocaleDigits(100, uiLang)}${localePercentSign(uiLang)}` : '—',
      copay: primaryPlan ? t('patient.insurance.noCopay') : t('patient.insurance.planNeeded'),
      notes: t('patient.insurance.benefitPreventiveInfo'),
    },
    {
      icon: 'walk' as PathIconName,
      name: t('patient.insurance.benefitPhysio'),
      pct: coveredPercent == null ? '—' : `${formatLocaleDigits(Math.max(0, coveredPercent - 10), uiLang)}${localePercentSign(uiLang)}`,
      copay: coPay == null ? t('patient.insurance.planNeeded') : t('patient.insurance.referralRequired'),
      notes: t('patient.insurance.benefitPhysioNote'),
    },
  ];

  const digits = (value: number) => formatLocaleDigits(value, uiLang);
  const coverageText = coveredPercent == null ? '—' : `${digits(coveredPercent)}${localePercentSign(uiLang)}`;
  const stats: Array<{ icon: PathIconName; label: string; value: string; muted: boolean; amber?: boolean }> = [
    { icon: 'percent', label: t('patient.insurance.coverage'), value: coverageText, muted: coveredPercent == null || coveredPercent === 0 },
    { icon: 'gauge', label: t('patient.insurance.annualLimit'), value: money(annualLimit), muted: !annualLimit },
    { icon: 'wallet', label: t('patient.insurance.usedThisYear'), value: money(annualUsed), muted: !annualUsed },
    {
      icon: 'hourglass',
      label: t('patient.insurance.pendingActivity'),
      value: digits(totals.pending),
      muted: totals.pending === 0,
      amber: totals.pending > 0,
    },
  ];

  const pageHeader = (
    <div className={`${ui.pageHeaderGap} flex items-start justify-between gap-4`}>
      <div className="min-w-0">
        <h1 className={ui.pageTitle}>{t(appMode ? 'patient.insurance.titleApp' : 'patient.insurance.title')}</h1>
        <p className={ui.pageSubtitle}>{t('patient.insurance.subtitle')}</p>
      </div>
      {loading ? null : <div className="hidden shrink-0 gap-2.5 md:flex">{renderActions('desktop')}</div>}
    </div>
  );

  function renderActions(size: 'desktop' | 'phone') {
    // On a phone the button says "Contact insurer" so it fits on one line beside Download card (review 10A);
    // the website keeps the insurer's name.
    const contactLabel =
      size === 'phone'
        ? t('patientUi.insurance.contactShort')
        : primaryPlan?.providerCompany
          ? t('patient.insurance.contactInsurerNamed', { insurer: `⁨${primaryPlan.providerCompany}⁩` })
          : t('patient.insurance.contactInsurer');
    return (
      <>
        <button type="button" onClick={handleDownloadCard} className={`${iui.btnPrimary} ${size === 'phone' ? 'whitespace-nowrap px-2 max-[374px]:gap-1.5 max-[374px]:px-1.5' : ''}`}>
          <PathIcon name="download" size={16} />
          {size === 'desktop' ? t('patient.insurance.downloadCard') : t('patient.insurance.downloadCardShort')}
        </button>
        <button
          type="button"
          onClick={handleContactInsurer}
          aria-expanded={contactInfoOpen}
          className={`${ui.btnSecondary} ${size === 'phone' ? 'min-w-0 whitespace-nowrap px-2 py-1 max-[374px]:gap-1.5 max-[374px]:px-1.5' : ''}`}
        >
          <PathIcon name="phone" size={16} className="text-[#1E3A8A]" />
          {/* A long insurer name wraps to a second line on a phone instead of being cut off. */}
          <span className={size === 'phone' ? 'line-clamp-2 min-w-0 text-center leading-tight' : ''}>{contactLabel}</span>
        </button>
      </>
    );
  }

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
        {pageHeader}
        <Skeleton className="h-56 w-full rounded-[20px]" />
        <Skeleton className="mt-3 h-12 w-full rounded-[14px]" />
        <Skeleton className="mt-3 h-80 w-full rounded-[20px]" />
      </div>
    );
  }

  const contactNote = contactInfoOpen ? (
    <div data-testid="contact-insurer-info" className={`${NAVY_NOTE} mb-3`}>
      <PathIcon name="info" size={16} className="mt-px text-[#1E3A8A]" />
      <span className="min-w-0">
        {memberReference ? (
          <>
            {t('patient.insurance.contactInsurerInfo', { insurer: `⁨${insurerName}⁩` })}{' '}
            <span dir="ltr" className="inline-block whitespace-nowrap font-mono font-semibold text-slate-900">
              {memberReference}
            </span>
          </>
        ) : (
          t('patient.insurance.contactInsurerInfoNoId', { insurer: `⁨${insurerName}⁩` })
        )}
      </span>
    </div>
  ) : null;

  // The insurance card look is shared with Dashboard and Profile (built 2026-12-01); only its width follows the page.
  const insuranceCard = (
    <div
      aria-label={t('patient.insurance.cardSummary.title')}
      className="relative flex w-full flex-col overflow-hidden rounded-[18px] p-4 md:min-h-[206px] md:p-5"
      style={{
        background:
          'radial-gradient(45% 65% at 100% 100%, rgba(34,211,238,0.7) 0%, rgba(34,211,238,0) 100%), linear-gradient(135deg, #1E3A5F 0%, #1D4ED8 100%)',
        boxShadow: '0 20px 40px -18px rgba(30,58,95,0.55)',
      }}
    >
      <div className="absolute -bottom-8 -right-8 h-40 w-40 rounded-full bg-white/10" />
      <div className="absolute -bottom-4 -right-4 h-24 w-24 rounded-full bg-white/10" />

      <div className="relative mb-4 flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-bold leading-snug text-white">
          {primaryPlan?.providerCompany ?? t('patient.insurance.noInsuranceProvider')}
        </span>
        <span className="mt-px shrink-0 whitespace-nowrap rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
          {primaryPlan?.isActive ? t('patient.insurance.activeBadge') : t('patient.insurance.notLinkedBadge')}
        </span>
        <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-white/20 text-sm font-bold text-white">
          {primaryPlan?.providerCompany?.charAt(0).toUpperCase() ?? 'C'}
        </div>
      </div>

      <div className="relative">
        <div className="font-mono text-[15px] font-bold uppercase tracking-[0.16em] text-white">
          {data?.patientName ?? t('patient.insurance.memberNameMissing')}
        </div>
        <div className="mt-0.5 font-mono text-xs text-white/70">
          {t('patient.insurance.member')}: {primaryPlan?.memberId ?? primaryPlan?.policyNumber ?? '—'}
        </div>
      </div>

      <div className="relative mb-4 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-[15px] font-bold text-amber-300">{primaryPlan?.planName ?? t('patient.insurance.noPlan')}</span>
        <span className="text-[13px] text-white/65">{primaryPlan?.coverageType ? planWordLabel(t, primaryPlan.coverageType) : t('patient.insurance.coverageNotRecorded')}</span>
      </div>

      <div className="relative mt-auto flex items-end justify-between text-xs text-white/70">
        <div>
          <div>{t('patient.insurance.validUntil')}</div>
          <div className="font-mono text-[13px] font-bold text-white">{formatDate(primaryPlan?.validUntil)}</div>
        </div>
        <div className="text-end">
          <div>{t('patient.insurance.copay')}</div>
          <div className="font-mono text-[13px] font-bold text-white">{coPay == null ? '—' : `${digits(coPay)}${localePercentSign(uiLang)}`}</div>
        </div>
      </div>
    </div>
  );

  const numbersBox = (
    <div className="min-w-0">
      <div className="grid grid-cols-2 overflow-hidden rounded-[20px] md:max-xl:grid-cols-4 border border-t-[3px] border-[#D3DCE8] border-t-[#1E3A8A] bg-[linear-gradient(180deg,#F3F7FC_0%,#F7F9FD_100%)] shadow-[0_1px_2px_rgba(15,23,42,0.05),0_8px_16px_-12px_rgba(30,58,95,0.45)]">
        {stats.map((stat, index) => (
          <div
            key={stat.icon}
            className={`flex min-w-0 flex-col gap-1 border-[#DCE3EC] px-3 py-2.5 md:gap-2 ${
              index % 2 === 0 ? 'border-e' : index === 1 ? 'md:max-xl:border-e' : ''
            } ${index < 2 ? 'border-b md:max-xl:border-b-0' : ''}`}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-semibold leading-snug text-slate-500">
              <PathIcon name={stat.icon} size={15} className="text-[#1E3A8A]" />
              {stat.label}
            </span>
            <span
              className={`whitespace-nowrap text-[22px] font-extrabold leading-tight tracking-[-0.01em] max-[374px]:text-[19px] ${
                stat.amber ? 'text-[#B45309]' : stat.muted ? 'text-slate-400' : 'text-slate-900'
              }`}
            >
              {stat.value}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 md:mt-4">
        <div className="mb-2 flex justify-between gap-2.5 text-sm text-slate-600">
          <span>{t('patient.insurance.annualUsage')}</span>
          <b className="whitespace-nowrap font-bold text-slate-900">
            {money(annualUsed)} / {money(annualLimit)}
          </b>
        </div>
        <div className="h-2 overflow-hidden rounded bg-[#EEF2F6]">
          <div
            className="h-full rounded bg-gradient-to-r from-[#1E3A5F] to-[#1D4ED8] transition-all duration-700 rtl:bg-gradient-to-l"
            style={{ width: `${usedPct}%` }}
          />
        </div>
      </div>
    </div>
  );

  const renderClaimsTab = () => (
    <div className={`${BOX} mb-3 p-4`}>
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[
          { label: t('patient.insurance.totalActivity'), value: totals.total },
          { label: t('patient.insurance.planCovered'), value: totals.covered },
          { label: t('patient.insurance.youPaid'), value: totals.patient },
        ].map((item) => (
          <div
            key={item.label}
            className="flex min-w-0 flex-col justify-between gap-1 rounded-[14px] border border-[#EEF2F6] bg-slate-50 px-2.5 py-2 md:px-3.5 md:py-2.5"
          >
            <span className="text-[13px] font-semibold leading-tight text-slate-500">{item.label}</span>
            <b className={`whitespace-nowrap text-lg font-bold ${item.value ? 'text-slate-900' : 'text-slate-400'}`}>
              {money(item.value)}
            </b>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 md:flex-row">
        <label className="relative flex min-w-0 flex-1 items-center">
          <PathIcon name="search" size={16} className={ui.searchIcon} />
          <input
            value={search}
            maxLength={FORM_FIELD_LIMITS.searchQuery}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('patient.insurance.searchActivity')}
            aria-label={t('patient.insurance.searchActivity')}
            className={`${navyField(ui.input)} ${ui.inputSearch}`}
          />
        </label>
        <span className="relative flex items-center self-start md:self-auto">
          <PathIcon name="filter" size={16} className="pointer-events-none absolute start-3.5 text-slate-500" />
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            aria-label={t('patient.insurance.filterAll')}
            className={`${navyField(ui.select)} !w-auto !ps-10`}
          >
            <option value="all">{t('patient.insurance.filterAll')}</option>
            <option value="approved">{t('patient.insurance.statusApproved')}</option>
            <option value="pending">{t('patient.insurance.statusPending')}</option>
            <option value="review">{t('patient.insurance.statusReview')}</option>
            <option value="denied">{t('patient.insurance.statusDenied')}</option>
          </select>
        </span>
      </div>

      {filteredActivity.length === 0 ? (
        <EmptyInline
          icon="file"
          tone="navy"
          title={activity.length === 0 ? t('patientUi.insurance.emptyClaimsTitle') : t('patientUi.insurance.emptyFilterTitle')}
          body={activity.length === 0 ? t('patient.insurance.noInsurerClaims') : t('patientUi.insurance.emptyFilterBody')}
        />
      ) : (
        <div className="mt-1.5">
          {filteredActivity.map((item) => {
            const denied = item.status === 'denied';
            return (
              <div
                key={item.id}
                className="flex flex-col gap-2.5 border-t border-[#EEF2F6] py-3.5 last:pb-1 md:flex-row md:items-start md:justify-between md:gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <b className={`${ui.rowTitle} ${denied ? 'text-slate-600 line-through decoration-slate-400' : ''}`}>
                      <bdi>{item.service}</bdi>
                    </b>
                    <StatusPill tone={STATUS_TONE[item.status]}>{t(`patient.insurance.status.${item.status}`)}</StatusPill>
                  </div>
                  <div className="mt-0.5 text-[13px] text-slate-500">
                    {item.provider} · {t(SERVICE_TYPE_KEYS[item.serviceType])} · {formatDate(item.date)}
                  </div>
                  <div className="mt-1 font-mono text-[13px] text-slate-400">{item.referenceCode}</div>
                </div>
                <div className="grid w-full shrink-0 grid-cols-3 gap-2 rounded-xl bg-slate-50 px-2.5 py-2 md:w-auto md:grid-cols-[repeat(3,auto)] md:gap-5 md:bg-transparent md:p-0 md:text-end">
                  <span>
                    <small className="block text-[13px] text-slate-500">{t('patient.insurance.fullPrice')}</small>
                    <b className="whitespace-nowrap text-sm font-bold text-slate-900">{money(item.totalEstimate)}</b>
                  </span>
                  <span>
                    <small className={`block text-[13px] ${denied ? 'text-[#B42318]' : 'text-slate-500'}`}>{t('patient.insurance.covered')}</small>
                    <b
                      className={`whitespace-nowrap text-sm font-bold ${
                        denied ? 'text-[#B42318] line-through decoration-[#B42318]/60' : 'text-slate-900'
                      }`}
                    >
                      {money(item.coveredEstimate)}
                    </b>
                  </span>
                  <span>
                    <small className={`block text-[13px] ${denied ? 'text-[#B42318]' : 'text-slate-500'}`}>{t('patient.insurance.patientShare')}</small>
                    <b className="whitespace-nowrap text-sm font-bold text-slate-900">{money(item.patientShareEstimate)}</b>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderPreauthTab = () => (
    <>
      <div className={`${NAVY_NOTE} mb-3`}>
        <PathIcon name="info" size={16} className="mt-px text-[#1E3A8A]" />
        <span className="min-w-0">
          <b className="mb-0.5 block text-sm font-bold text-slate-900">{t('patient.insurance.preauthTitle')}</b>
          {t('patient.insurance.preauthInfo')}
        </span>
      </div>
      <div className={`${BOX} mb-3 px-4 py-1`}>
        {[
          t('patient.insurance.preauthItemImaging'),
          t('patient.insurance.preauthItemBrandedMeds'),
          t('patient.insurance.preauthItemElective'),
        ].map((label) => (
          <div
            key={label}
            className="flex flex-col items-start gap-2 border-t border-[#EEF2F6] py-3.5 first:border-t-0 md:flex-row md:items-center md:gap-3"
          >
            <span className="min-w-0 flex-1">
              <b className={`block ${ui.rowTitle}`}>{label}</b>
              <small className="mt-0.5 block text-[13px] text-slate-500">{primaryPlan?.planName ?? t('patient.insurance.noPlan')}</small>
            </span>
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#EAF0FA] px-2.5 py-[3px] text-[13px] font-semibold text-[#1E3A8A]">
              {t('patient.insurance.approvalUsuallyNeeded')}
            </span>
          </div>
        ))}
      </div>
    </>
  );

  const renderBenefitsTab = () => (
    <div className={`${BOX} mb-3 px-4 py-1`}>
      <div className="grid md:grid-cols-2 md:gap-x-7">
        {benefits.map((benefit, index) => (
          <div
            key={benefit.name}
            className={`flex items-start gap-3 border-t border-[#EEF2F6] py-3.5 ${index === 0 ? 'border-t-0' : ''} ${index === 1 ? 'md:border-t-0' : ''}`}
          >
            <NavyTile name={benefit.icon} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2.5">
                <b className={ui.rowTitle}>{benefit.name}</b>
                <span className={`whitespace-nowrap text-base font-bold ${benefit.pct === '—' ? 'text-slate-400' : 'text-[#1E3A5F]'}`}>
                  {benefit.pct}
                </span>
              </div>
              <div className="mt-px text-[13px] font-semibold text-slate-700">{benefit.copay}</div>
              <p className="mt-1 text-[13px] leading-normal text-slate-500">{benefit.notes}</p>
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setShowExclusions((prev) => !prev)}
        aria-expanded={showExclusions}
        className={`flex min-h-[44px] w-full items-center gap-2.5 border-t border-[#EEF2F6] pt-2 text-start ${ui.rowTitle} ${showExclusions ? '' : 'pb-2'}`}
      >
        <span className="flex-1">{t('patient.insurance.exclusionsTitle')}</span>
        <PathIcon name="chevronDown" size={18} className={`text-slate-500 transition-transform ${showExclusions ? 'rotate-180' : ''}`} />
      </button>
      {showExclusions ? <p className="pb-3.5 text-sm leading-normal text-slate-600">{t('patient.insurance.exclusionsBody')}</p> : null}
    </div>
  );

  const documents: Array<{ key: 'card' | 'policy' | 'eob' | 'annual'; icon: PathIconName; title: string; body: string; action: string }> = [
    {
      key: 'card',
      icon: 'idCard',
      title: t('patient.insurance.docCard'),
      body: primaryPlan?.cardPhotoUrl ? t('patient.insurance.docCardUploaded') : t('patient.insurance.docCardMissing'),
      action: primaryPlan?.cardPhotoUrl
        ? t('patient.insurance.viewDocument')
        : t('patient.insurance.uploadCard', { defaultValue: 'Upload on profile' }),
    },
    {
      key: 'policy',
      icon: 'file',
      title: t('patient.insurance.docPolicy'),
      body: primaryPlan?.policyNumber ?? t('patient.insurance.policyMissing'),
      action: t('patient.insurance.viewDocument'),
    },
    {
      key: 'eob',
      icon: 'receipt',
      title: t('patient.insurance.docEob'),
      body: t('patient.insurance.docEobBody', { count: digits(activity.length) }),
      action: t('patient.insurance.generateFromActivity'),
    },
    {
      key: 'annual',
      icon: 'chart',
      title: t('patient.insurance.docAnnual'),
      body: `${money(annualUsed)} ${t('patient.insurance.usedThisYear').toLowerCase()}`,
      action: t('patient.insurance.viewSummary'),
    },
  ];

  const handleDocumentAction = (key: (typeof documents)[number]['key']) => {
    if (key === 'card') {
      if (cardPhotoLink) {
        window.open(cardPhotoLink, '_blank', 'noopener,noreferrer');
        return;
      }
      navigate('/patient/profile');
      return;
    }
    if (key === 'policy' || key === 'annual') {
      setTab('benefits');
      return;
    }
    setTab('claims');
  };

  const renderDocumentsTab = () => (
    <div className={`${BOX} mb-3 px-4 py-1`}>
      {documents.map((doc) => (
        <div key={doc.key} className="flex flex-wrap items-center gap-3 border-t border-[#EEF2F6] py-3.5 first:border-t-0 md:flex-nowrap">
          <NavyTile name={doc.icon} />
          <span className="min-w-0 flex-[1_1_calc(100%-60px)] md:flex-1">
            <b className={`block ${ui.rowTitle}`}>{doc.title}</b>
            <small className="mt-0.5 block text-[13px] leading-snug text-slate-500">{doc.body}</small>
          </span>
          <button type="button" onClick={() => handleDocumentAction(doc.key)} className={`${ui.btnSmallSecondary} ms-12 md:ms-0`}>
            {doc.action}
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-6xl animate-fadeIn pb-6">
      {error ? (
        <div role="alert" className="mb-3 rounded-[14px] border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          {t('patient.insurance.loadError')}
          <button type="button" onClick={() => void refetch()} className="ms-2 font-semibold underline">
            {t('shared.retry')}
          </button>
        </div>
      ) : null}

      {cardActionMessage ? (
        <div role="alert" className="mb-3 rounded-[14px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {cardActionMessage}
        </div>
      ) : null}

      {pageHeader}

      {/* Desktop: card and numbers side by side in one white box (approved it=a). Phone: card, the two buttons, then the numbers. */}
      <div className="hidden md:block">
        {contactNote}
        {/* Narrower screens (tablet, small laptop): card on top, the 4 numbers in one row under it. */}
        <div className={`${BOX} mb-3 grid gap-5 p-4 xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)] xl:items-center xl:gap-7`}>
          <div className="mx-auto w-full max-w-[440px] xl:max-w-none">{insuranceCard}</div>
          {numbersBox}
        </div>
      </div>
      <div className="md:hidden">
        {insuranceCard}
        <div className="my-3 grid grid-cols-2 gap-2">{renderActions('phone')}</div>
        {contactNote}
        <div className={`${BOX} mb-3 p-4`}>{numbersBox}</div>
      </div>

      <SectionTabs
        tabs={tabs.map((item) => ({ id: item.key, label: item.label, count: item.badge }))}
        active={tab}
        onChange={setTab}
        label={t('patient.insurance.tabsLabel')}
        formatCount={digits}
        moreLabel={t('patientUi.sections.moreTabs')}
        earlierLabel={t('patientUi.sections.earlierTabs')}
      />

      <div role="tabpanel">
        {tab === 'claims' ? renderClaimsTab() : null}
        {tab === 'preauth' ? renderPreauthTab() : null}
        {tab === 'benefits' ? renderBenefitsTab() : null}
        {tab === 'documents' ? renderDocumentsTab() : null}
      </div>

      <p className="mx-1 mt-3.5 flex items-start justify-center gap-1.5 text-center text-[13px] text-slate-500">
        <PathIcon name="info" size={14} className="mt-0.5 text-slate-400" />
        <span>{t('patient.insurance.estimatesNote')}</span>
      </p>
    </div>
  );
};
