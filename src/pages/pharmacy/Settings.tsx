import { useTranslation } from 'react-i18next';
import { DatabaseZap, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PortalQueryBanner } from '../../components/PortalQueryBanner';
import { OpsShell } from '../../components/OpsShell';
import { usePharmacyPrescriptionQueue, usePharmacyUnreadMessages } from '../../hooks';
import { PHARMACY_NAV_ITEMS, pharmacyNavCounts } from './navItems';

export const PharmacySettings = () => {
  const { t } = useTranslation('common');
  const { data, error: loadError, refetch } = usePharmacyPrescriptionQueue();
  const unreadMessages = usePharmacyUnreadMessages();
  const settings = data?.settings ?? [];
  const fallbackName = t('pharmacy.settings.fallbackName', { defaultValue: 'Pharmacy' });

  return (
    <OpsShell
      title={t('pharmacy.settings.title', { defaultValue: 'Settings' })}
      subtitle={t('pharmacy.settings.pageCaption', {
        // QA-300: one caption in the top bar (the title and an English-glued caption were shown again below).
        pharmacy: data?.profile?.displayName ?? data?.organization?.name ?? fallbackName,
        defaultValue: '{{pharmacy}} · Portal preferences',
      })}
      eyebrow={t('pharmacy.dashboard.eyebrow')}
      navItems={PHARMACY_NAV_ITEMS(t, pharmacyNavCounts(data, unreadMessages))}
      accent="emerald"
      variant="pharmacy"
    >
      <div className="min-h-full bg-slate-50 p-4 sm:p-6">
        <PortalQueryBanner error={loadError} onRetry={() => void refetch()} />
        <div className="w-full">
          {/* QA-298: nothing in the portal uses these preferences yet (no code reads them), so the
              switches only changed a stored value: "Expiry Alerts" off did not stop any alert, and
              "Auto-submit DHA Records" / "NABIDH Sync" are features the portal does not have. */}
          <p role="note" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {t('pharmacy.settings.notActiveNote', {
              defaultValue:
                'These preferences are not used by the portal yet, so they cannot be changed here. They will become available as the features are added.',
            })}
          </p>

          {/* QA-299: the stored status from the pharmacy profile ("Notifications: Live", "DHA Compliance:
              Enabled" and "NABIDH Sync: Ready" were fixed texts). */}
          <section className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[
              {
                key: 'dha',
                label: t('pharmacy.settings.cardDha', { defaultValue: 'DHA licence' }),
                value: data?.profile?.dhaConnected
                  ? t('pharmacy.settings.dhaConfirmed', { defaultValue: 'Confirmed' })
                  : t('pharmacy.settings.dhaNotConfirmed', { defaultValue: 'Not confirmed' }),
                on: Boolean(data?.profile?.dhaConnected),
                Icon: ShieldCheck,
              },
              {
                key: 'nabidh',
                label: t('pharmacy.settings.cardNabidh', { defaultValue: 'NABIDH' }),
                value: data?.profile?.nabidhConnected
                  ? t('pharmacy.settings.nabidhConnected', { defaultValue: 'Connected' })
                  : t('pharmacy.settings.nabidhNotConnected', { defaultValue: 'Not connected' }),
                on: Boolean(data?.profile?.nabidhConnected),
                Icon: DatabaseZap,
              },
            ].map(({ key, label, value, on, Icon }) => (
              <div key={key} data-testid={`status-${key}`} className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
                <Icon className={`mb-3 h-5 w-5 ${on ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden="true" />
                <div className="font-semibold text-slate-800">{label}</div>
                <div className={`text-xs ${on ? 'text-emerald-700' : 'text-slate-500'}`}>{value}</div>
              </div>
            ))}
            <p className="text-xs text-slate-400 sm:col-span-2">
              {t('pharmacy.settings.statusSetBy', { defaultValue: 'Set by a CeenAiX administrator.' })}{' '}
              <Link to="/pharmacy/profile" className="font-semibold text-emerald-700 hover:underline">
                {t('pharmacy.settings.seeProfile', { defaultValue: 'See Profile' })}
              </Link>
            </p>
          </section>

          {settings.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center shadow-sm">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
                <SlidersHorizontal className="h-6 w-6 text-slate-400" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-600">
                {t('pharmacy.settings.empty', { defaultValue: 'No preferences yet' })}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {t('pharmacy.settings.emptyHint', {
                  defaultValue: 'Notification and alert preferences will appear here when they are available.',
                })}
              </p>
            </div>
          ) : null}
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {settings.map((setting) => (
              <li
                key={setting.id}
                data-testid="setting-row"
                className="flex items-start justify-between gap-4 rounded-xl border border-slate-100 bg-white p-4 shadow-sm"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100">
                    <SlidersHorizontal className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    {/* QA-300: names in the page language by their key (the database has English only). */}
                    <div className="text-sm font-semibold text-slate-800">
                      {t(`pharmacy.settings.items.${setting.settingKey}.title`, { defaultValue: setting.title })}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      {t(`pharmacy.settings.items.${setting.settingKey}.description`, { defaultValue: setting.description })}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                  {t('pharmacy.settings.notActive', { defaultValue: 'Not active yet' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </OpsShell>
  );
};
