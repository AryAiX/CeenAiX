import { useTranslation } from 'react-i18next';
import type { InsuranceMemberTiers } from '../../hooks/use-insurance-member-tiers';
import { INSURANCE_PLAN_TIERS, planTierLabel, type InsurancePlanTier } from '../../lib/insurance-plan-tiers';
import { formatLocaleDigits } from '../../lib/i18n-ui';

export type MemberTierFilterValue = 'all' | 'none' | InsurancePlanTier;

const TIER_TONES: Record<InsurancePlanTier, string> = {
  platinum: 'bg-violet-50 text-violet-700 ring-violet-200',
  gold: 'bg-amber-50 text-amber-700 ring-amber-200',
  silver: 'bg-slate-100 text-slate-700 ring-slate-200',
  bronze: 'bg-orange-50 text-orange-700 ring-orange-200',
  basic: 'bg-blue-50 text-blue-700 ring-blue-200',
};

/** The tier next to a member's plan; nothing when the member has none. */
export const MemberTierBadge = ({ tier }: { tier: InsurancePlanTier | undefined }) => {
  const { t } = useTranslation();
  if (!tier) return null;
  return (
    <span
      data-testid="member-tier"
      className={`ms-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ring-1 ${TIER_TONES[tier]}`}
    >
      {planTierLabel(tier, t)}
    </span>
  );
};

interface MemberTierFilterProps {
  /** The members of the chosen status tab, so the numbers match the list below. */
  members: Array<{ id: string }>;
  tiers: InsuranceMemberTiers | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  value: MemberTierFilterValue;
  onChange: (value: MemberTierFilterValue) => void;
}

/**
 * QA-639 (B-I02): members by plan tier, from the tier a CeenAiX admin set on each plan. The old
 * Gold / Silver / Basic cards were fixed numbers and were removed in QA-349.
 */
export const MemberTierFilter = ({ members, tiers, loading, error, onRetry, value, onChange }: MemberTierFilterProps) => {
  const { t, i18n } = useTranslation();

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-rose-700">
        {t('insurance.memberTiers.loadFailed')}
        <button type="button" onClick={onRetry} className="font-bold underline">
          {t('insurance.memberTiers.retry')}
        </button>
      </div>
    );
  }
  if (loading || !tiers || members.length === 0) return null;

  const countOf = (tier: InsurancePlanTier) => members.filter((member) => tiers[member.id] === tier).length;
  const used = INSURANCE_PLAN_TIERS.map((tier) => ({ id: tier, count: countOf(tier) })).filter(
    (option) => option.count > 0 || option.id === value
  );
  if (used.length === 0 && value === 'all') {
    return <p className="text-xs text-slate-500">{t('insurance.memberTiers.noneYet')}</p>;
  }

  const options: Array<{ id: MemberTierFilterValue; label: string; count: number }> = [
    { id: 'all', label: t('insurance.memberTiers.any'), count: members.length },
    ...used.map((option) => ({ ...option, label: planTierLabel(option.id, t) })),
    { id: 'none', label: t('shared.planTiers.none'), count: members.filter((member) => !tiers[member.id]).length },
  ];

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('insurance.memberTiers.label')}>
      <span className="me-1 text-[11px] font-semibold text-slate-500">{t('insurance.memberTiers.label')}</span>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={`rounded-full px-3 py-1 text-[11px] font-bold ${
            value === option.id ? 'bg-[#1E3A5F] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          {option.label} <span className="opacity-70">{formatLocaleDigits(option.count, i18n.language)}</span>
        </button>
      ))}
    </div>
  );
};
