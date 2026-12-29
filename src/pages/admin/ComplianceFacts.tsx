import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type {
  LicenceFactGroup,
  LicenceKind,
  LicenceProblemRow,
  useAdminComplianceFacts,
} from '../../hooks/use-admin-compliance-facts';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import { formatLocaleDigits } from '../../lib/i18n-ui';

const F = 'admin.portal.compliance.facts';
const KINDS: LicenceKind[] = ['doctor', 'clinic', 'pharmacy'];
const GROUPS: LicenceFactGroup[] = ['expired', 'blocked', 'unconfirmed', 'expiring', 'valid'];
const PAGE_OF: Record<LicenceKind, string> = {
  doctor: '/admin/doctors',
  clinic: '/admin/clinics',
  pharmacy: '/admin/organizations',
};

type Tone = 'rose' | 'amber' | 'emerald' | 'slate';
const TONE_CLASS: Record<Tone, string> = {
  rose: 'border-rose-200 bg-rose-50 text-rose-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  slate: 'border-slate-200 bg-slate-50 text-slate-700',
};
const GROUP_TONE: Record<LicenceFactGroup, Tone> = {
  expired: 'rose',
  blocked: 'rose',
  unconfirmed: 'amber',
  expiring: 'amber',
  valid: 'emerald',
};

const Badge = ({ tone, children }: { tone: Tone; children: string }) => (
  <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${TONE_CLASS[tone]}`}>{children}</span>
);

/**
 * QA-638 (B-A02; Q4, Parnia 24 Dec 2026): what CeenAiX has on record about licences and NABIDH. The
 * old checklist and DHA score were made up (QA-498, QA-529). Facts only: no score and no ISO or
 * retention claims; every fact names its source and its last check.
 */
export const ComplianceFacts = ({
  data,
  summaryOnly = false,
}: {
  data: ReturnType<typeof useAdminComplianceFacts>;
  /** The dashboard card: the facts with a link, without the list of licences. */
  summaryOnly?: boolean;
}) => {
  const { t, i18n } = useTranslation();
  const { facts, rows, total } = data;
  const digits = (value: number) => formatLocaleDigits(value, i18n.language);
  const day = (value: string | null) => (value ? formatClinicDate(value, i18n.language) : t(`${F}.never`));
  const counted = (key: string, value: number) => t(`${F}.counted`, { label: t(`${F}.${key}`), value: digits(value) });

  const nabidhBadges: Array<{ key: string; value: number; tone: Tone }> = facts
    ? [
        { key: 'nabidhFailed', value: facts.nabidh.failed, tone: 'rose' },
        { key: 'nabidhBlocked', value: facts.nabidh.blocked, tone: 'rose' },
        { key: 'nabidhKeyExpired', value: facts.nabidh.key_expired, tone: 'rose' },
        { key: 'nabidhWaiting', value: facts.nabidh.waiting, tone: 'slate' },
      ]
    : [];

  const renderRow = (row: LicenceProblemRow) => (
    <li key={row.key} data-testid="licence-problem" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="font-semibold text-slate-900">
          <bdi>{row.name || t(`${F}.noName`)}</bdi>
          <span className="ms-2 text-xs font-normal text-slate-500">{t(`${F}.kind.${row.kind}`)}</span>
        </p>
        <p className="text-xs text-slate-500">
          {t(`${F}.expiry`, { date: row.license_expiry ? formatClinicDate(row.license_expiry, i18n.language) : t(`${F}.noDate`) })}
          {' · '}
          {t(`${F}.lastChecked`, { date: day(row.last_checked_at) })}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Badge tone={GROUP_TONE[row.licence_group]}>{t(`${F}.${row.licence_group}`)}</Badge>
        <Link
          to={PAGE_OF[row.kind]}
          aria-label={t(`${F}.openFor`, { name: row.name || t(`${F}.noName`) })}
          className="text-sm font-semibold text-teal-700 underline"
        >
          {t(`${F}.open`)}
        </Link>
      </div>
    </li>
  );

  return (
    <section aria-labelledby="compliance-facts-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="compliance-facts-title" className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">
            {t(`${F}.title`)}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{t(`${F}.subtitle`)}</p>
        </div>
        {summaryOnly ? (
          <Link to="/admin/compliance" className="text-sm font-semibold text-teal-700 underline">
            {t(`${F}.openPage`)}
          </Link>
        ) : null}
      </div>

      {data.error || (!data.loading && !facts) ? (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-2 text-sm text-rose-700">
          {t(`${F}.failed`)}
          <button type="button" onClick={data.refetch} className="font-semibold underline">
            {t('shared.retry')}
          </button>
        </div>
      ) : null}
      {!facts && data.loading ? (
        <p role="status" className="text-sm text-slate-500">
          {t(`${F}.loading`)}
        </p>
      ) : null}

      {facts ? (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {KINDS.map((kind) => {
              const fact = facts.licences[kind];
              return (
                <li key={kind} data-testid={`fact-${kind}`} className="rounded-xl border border-slate-200 p-4">
                  <h3 className="font-bold text-slate-900">{counted(`licences.${kind}`, fact.total)}</h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {GROUPS.filter((group) => fact[group] > 0).map((group) => (
                      <Badge key={group} tone={GROUP_TONE[group]}>
                        {counted(group, fact[group])}
                      </Badge>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-slate-500">{t(`${F}.sourceLicence`)}</p>
                  <p className="text-xs text-slate-500">{t(`${F}.lastChecked`, { date: day(fact.last_checked_at) })}</p>
                </li>
              );
            })}
            <li data-testid="fact-nabidh" className="rounded-xl border border-slate-200 p-4">
              <h3 className="font-bold text-slate-900">
                {t(`${F}.nabidhSetUp`, { ready: digits(facts.nabidh.set_up), total: digits(facts.nabidh.clinics) })}
              </h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {nabidhBadges
                  .filter((badge) => badge.value > 0)
                  .map((badge) => (
                    <Badge key={badge.key} tone={badge.tone}>
                      {counted(badge.key, badge.value)}
                    </Badge>
                  ))}
              </div>
              <p className="mt-2 text-xs text-slate-600">
                {t(`${F}.nabidhAccepted`, {
                  date: facts.nabidh.last_accepted_at ? day(facts.nabidh.last_accepted_at) : t(`${F}.noneYet`),
                })}
              </p>
              <p className="mt-1 text-xs text-slate-500">{t(`${F}.sourceNabidh`)}</p>
              <p className="text-xs text-slate-500">
                {t(`${F}.lastChecked`, {
                  date: `${formatClinicDate(facts.generated_at, i18n.language)} · ${formatClinicTime(facts.generated_at, i18n.language)}`,
                })}
              </p>
            </li>
          </ul>
          {facts.not_checked.lab + facts.not_checked.insurance > 0 ? (
            <p className="mt-3 text-sm text-slate-600" data-testid="facts-not-checked">
              {t(`${F}.notChecked`, { labs: digits(facts.not_checked.lab), insurers: digits(facts.not_checked.insurance) })}
            </p>
          ) : null}

          {summaryOnly ? null : (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-bold text-slate-900">{counted('listTitle', total)}</h3>
              {rows.length > 0 ? (
                <ul className="divide-y divide-slate-100">{rows.map(renderRow)}</ul>
              ) : (
                <p className="mt-2 text-sm text-slate-500">{t(`${F}.listEmpty`)}</p>
              )}
              {rows.length < total ? (
                <button
                  type="button"
                  onClick={data.loadMore}
                  disabled={data.loadingMore}
                  className="mt-3 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {t(`${F}.showMore`)}
                </button>
              ) : null}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
};
