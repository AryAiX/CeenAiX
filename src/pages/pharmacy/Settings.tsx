import { useTranslation } from 'react-i18next';
import { Bell, DatabaseZap, ShieldCheck, SlidersHorizontal } from 'lucide-react';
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
      subtitle={t('pharmacy.settings.subtitle', {
        defaultValue: 'Notification, compliance, and sync preferences',
      })}
      eyebrow={t('pharmacy.dashboard.eyebrow')}
      navItems={PHARMACY_NAV_ITEMS(t, pharmacyNavCounts(data, unreadMessages))}
      accent="emerald"
      variant="pharmacy"
    >
      <div className="min-h-full bg-slate-50 p-6">
        <PortalQueryBanner error={loadError} onRetry={() => void refetch()} />
        <div className="w-full">
          <div className="mb-5">
            <h2 className="text-[20px] font-bold text-slate-900">
              {t('pharmacy.settings.title', { defaultValue: 'Settings' })}
            </h2>
            <div className="text-[13px] text-slate-400">
              {data?.profile?.displayName ?? data?.organization?.name ?? fallbackName}{' '}
              {t('pharmacy.settings.portalPreferences', { defaultValue: 'portal preferences' })}
            </div>
          </div>

          {/* QA-298: nothing in the portal uses these preferences yet (no code reads them), so the
              switches only changed a stored value: "Expiry Alerts" off did not stop any alert, and
              "Auto-submit DHA Records" / "NABIDH Sync" are features the portal does not have. */}
          <p role="note" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {t('pharmacy.settings.notActiveNote', {
              defaultValue:
                'These preferences are not used by the portal yet, so they cannot be changed here. They will become available as the features are added.',
            })}
          </p>

          <section className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3 xl:grid-cols-3">
            {[
              [
                t('pharmacy.settings.cardNotifications', { defaultValue: 'Notifications' }),
                t('pharmacy.settings.cardNotificationsValue', { defaultValue: 'Live' }),
                Bell,
              ],
              [
                t('pharmacy.settings.cardCompliance', { defaultValue: 'DHA Compliance' }),
                t('pharmacy.settings.cardComplianceValue', { defaultValue: 'Enabled' }),
                ShieldCheck,
              ],
              [
                t('pharmacy.settings.cardSync', { defaultValue: 'NABIDH Sync' }),
                t('pharmacy.settings.cardSyncValue', { defaultValue: 'Ready' }),
                DatabaseZap,
              ],
            ].map(([label, value, Icon]) => (
              <div key={label as string} className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
                <Icon className="mb-3 h-5 w-5 text-emerald-600" />
                <div className="font-semibold text-slate-800">{label as string}</div>
                <div className="text-xs text-slate-400">{value as string}</div>
              </div>
            ))}
          </section>

          {settings.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center shadow-sm">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
                <SlidersHorizontal className="h-6 w-6 text-slate-400" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-600">No settings found</p>
              <p className="mt-1 text-xs text-slate-400">Pharmacy settings will appear here once configured</p>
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
                    <div className="text-sm font-semibold text-slate-800">{setting.title}</div>
                    <div className="mt-0.5 text-xs text-slate-400">{setting.description}</div>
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
