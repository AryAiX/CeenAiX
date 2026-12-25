import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PathIcon, type PathIconName } from '../../components/patient-ui/PathIcon';
import { formatClinicDate } from '../../lib/clinic-booking-time';
import { safeWebsite, telHref, type InsurerContact } from '../../lib/insurer-contact';

interface ContactInsurerNoteProps {
  insurerName: string;
  /** Member ID or policy number, to give when calling. */
  memberReference: string | null;
  /** The insurer's own details; null when there are none (or no admin has confirmed the insurer yet). */
  contact: InsurerContact | null;
  loading: boolean;
  failed: boolean;
}

const LINK = 'break-words font-semibold text-[#1D4ED8] underline underline-offset-2';

/**
 * QA-640 (B-M04): how to reach the insurer. Shows the details the insurer keeps in its portal; without
 * them it still says to call the number on the insurance card, as before.
 */
export const ContactInsurerNote = ({ insurerName, memberReference, contact, loading, failed }: ContactInsurerNoteProps) => {
  const { t, i18n } = useTranslation('common');
  const insurer = `⁨${insurerName}⁩`;
  const reference = memberReference ? (
    <span dir="ltr" className="inline-block whitespace-nowrap font-mono font-semibold text-slate-900">
      {memberReference}
    </span>
  ) : null;

  const website = safeWebsite(contact?.website ?? null);
  const rows: Array<{ id: string; icon: PathIconName; label: string; content: ReactNode }> = [];
  if (contact?.phone) {
    rows.push({
      id: 'phone',
      icon: 'phone',
      label: t('patient.insurerContact.phone'),
      content: (
        <a href={telHref(contact.phone)} dir="ltr" className={`${LINK} inline-block`}>
          {contact.phone}
        </a>
      ),
    });
  }
  if (contact?.email) {
    rows.push({
      id: 'email',
      icon: 'mail',
      label: t('patient.insurerContact.email'),
      content: (
        <a href={`mailto:${contact.email}`} dir="ltr" className={LINK}>
          {contact.email}
        </a>
      ),
    });
  }
  if (website) {
    rows.push({
      id: 'website',
      icon: 'globe',
      label: t('patient.insurerContact.website'),
      content: (
        <a href={website} target="_blank" rel="noopener noreferrer" dir="ltr" className={LINK}>
          {website.replace(/^https:\/\//, '').replace(/\/$/, '')}
        </a>
      ),
    });
  }
  if (rows.length > 0 && contact?.hours) {
    rows.push({ id: 'hours', icon: 'clock', label: t('patient.insurerContact.hours'), content: <span dir="auto">{contact.hours}</span> });
  }

  if (rows.length === 0) {
    return (
      <span className="min-w-0">
        {loading ? (
          t('patient.insurerContact.loading')
        ) : failed ? (
          <>
            {t('patient.insurerContact.failed')}
            {reference ? (
              <>
                {' '}
                {t('patient.insurerContact.memberId')} {reference}
              </>
            ) : null}
          </>
        ) : reference ? (
          <>
            {t('patient.insurance.contactInsurerInfo', { insurer })} {reference}
          </>
        ) : (
          t('patient.insurance.contactInsurerInfoNoId', { insurer })
        )}
      </span>
    );
  }

  return (
    <div className="min-w-0 flex-1">
      <p className="font-bold text-slate-900">{t('patient.insurerContact.title', { insurer })}</p>
      <dl className="mt-2 grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.id} className="flex min-w-0 items-start gap-2">
            <PathIcon name={row.icon} size={16} className="mt-0.5 shrink-0 text-[#1E3A8A]" />
            <div className="min-w-0">
              <dt className="text-xs text-slate-500">{row.label}</dt>
              <dd className="min-w-0">{row.content}</dd>
            </div>
          </div>
        ))}
      </dl>
      {reference ? (
        <p className="mt-2">
          {t('patient.insurerContact.memberId')} {reference}
        </p>
      ) : null}
      {contact?.updated_at ? (
        <p className="mt-1 text-xs text-slate-500">
          {t('patient.insurerContact.updated', { date: formatClinicDate(contact.updated_at, i18n.language) })}
        </p>
      ) : null}
    </div>
  );
};
