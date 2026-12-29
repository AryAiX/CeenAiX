import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { setLabViewerAddress, useAdminLabViewerAddresses } from '../../hooks/use-imaging-viewer';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { viewerHostFrom } from '../../lib/viewer-address';
import { adminActionErrorMessage } from './admin-errors';

/**
 * QA-641 (B-L09): which image systems (PACS) each lab may link to. Empty at first: until an address
 * is allowed here, the lab has no field for a link and the doctor has no button.
 */
export const ViewerAddressesSection = () => {
  const { t, i18n } = useTranslation();
  const { data, loading, error, refetch } = useAdminLabViewerAddresses();
  const [labId, setLabId] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (error) console.error('[admin] viewer addresses failed to load:', error);
  }, [error]);

  const labs = data ?? [];
  const withAddresses = labs.filter((lab) => lab.addresses.length > 0);
  const host = viewerHostFrom(address);
  const invalid = address.trim() !== '' && !host;

  const save = async (lab: string, name: string, allowed: boolean) => {
    setBusy(true);
    setMessage(null);
    setSaveError(null);
    try {
      const saved = await setLabViewerAddress(lab, name, allowed);
      setMessage(t(allowed ? 'admin.portal.viewerAddresses.added' : 'admin.portal.viewerAddresses.removed', { host: saved }));
      if (allowed) setAddress('');
      refetch();
    } catch (caught) {
      setSaveError(adminActionErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (labId && host && !busy) void save(labId, host, true);
  };

  return (
    <section aria-label={t('admin.portal.viewerAddresses.title')} className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="font-['Plus_Jakarta_Sans'] text-lg font-bold text-slate-900">{t('admin.portal.viewerAddresses.title')}</h2>
      <p className="mt-1 text-sm text-slate-500">{t('admin.portal.viewerAddresses.subtitle')}</p>

      {error ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {t('admin.portal.viewerAddresses.loadFailed')}
          <button type="button" onClick={refetch} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </div>
      ) : null}
      {message ? (
        <div role="status" className="mt-4 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm text-teal-800">
          {message}
        </div>
      ) : null}
      {saveError ? (
        <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {saveError}
        </div>
      ) : null}
      {loading && !data ? <p className="mt-4 text-sm text-slate-500">{t('admin.portal.viewerAddresses.loading')}</p> : null}

      {data && !error ? (
        <>
          <form onSubmit={submit} className="mt-4 grid items-start gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <label className="block text-xs font-semibold text-slate-600">
              {t('admin.portal.viewerAddresses.lab')}
              <select
                value={labId}
                onChange={(event) => setLabId(event.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-900"
              >
                <option value="">{t('admin.portal.viewerAddresses.chooseLab')}</option>
                {labs
                  .filter((lab) => lab.is_active)
                  .map((lab) => (
                    <option key={lab.id} value={lab.id}>
                      {lab.name}
                    </option>
                  ))}
              </select>
            </label>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                {t('admin.portal.viewerAddresses.address')}
                <input
                  type="text"
                  dir="ltr"
                  value={address}
                  maxLength={300}
                  aria-invalid={invalid}
                  aria-describedby="viewer-address-help"
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setMessage(null);
                  }}
                  placeholder="pacs.example.ae"
                  className={`mt-1 w-full rounded-xl border px-3 py-2 text-start text-sm font-normal text-slate-900 ${invalid ? 'border-rose-400' : 'border-slate-200'}`}
                />
              </label>
              <p id="viewer-address-help" className={`mt-1 text-xs ${invalid ? 'text-rose-700' : 'text-slate-500'}`}>
                {t(invalid ? 'admin.portal.viewerAddresses.invalid' : 'admin.portal.viewerAddresses.help')}
              </p>
            </div>
            <button
              type="submit"
              disabled={busy || !labId || !host}
              className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60 sm:mt-5"
            >
              {t('admin.portal.viewerAddresses.add')}
            </button>
          </form>
          {withAddresses.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">{t('admin.portal.viewerAddresses.empty')}</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {withAddresses.map((lab) => (
                <li key={lab.id} data-testid="viewer-lab" className="py-3">
                  <p className="font-semibold text-slate-900">
                    <bdi>{lab.name}</bdi>
                  </p>
                  <ul className="mt-1 space-y-1">
                    {lab.addresses.map((item) => (
                      <li key={item.host} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="min-w-0 text-slate-700">
                          <bdi dir="ltr" className="break-all font-mono text-xs">
                            {item.host}
                          </bdi>{' '}
                          <span className="text-xs text-slate-500">
                            · {t('admin.portal.viewerAddresses.links', { value: formatLocaleDigits(item.links, i18n.language) })}
                          </span>
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void save(lab.id, item.host, false)}
                          aria-label={t('admin.portal.viewerAddresses.removeFor', { host: item.host, lab: lab.name })}
                          className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60"
                        >
                          {t('admin.portal.viewerAddresses.remove')}
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
};
