import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Save } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
import { MAX_CLINIC_FEE, parseFeeInput } from '../../lib/clinic-visit-fee';

/**
 * CLN-13: a doctor with no active clinic sets their own consultation fee. Clinic doctors see the
 * clinic's fees instead (the database refuses the change while a clinic link is active).
 */
export const IndependentDoctorFeeCard = ({
  userId,
  fee,
  onSaved,
}: {
  userId: string;
  fee: number | null;
  onSaved: () => Promise<void> | void;
}) => {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(fee == null ? '' : String(fee));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!editing) setValue(fee == null ? '' : String(fee));
  }, [fee, editing]);

  const save = async () => {
    const parsed = parseFeeInput(value);
    if (!parsed.ok) {
      setError(t('doctorProfile.ownFee.invalid', { max: MAX_CLINIC_FEE }));
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    const { data, error: updateError } = await supabase
      .from('doctor_profiles')
      .update({ consultation_fee: parsed.value })
      .eq('user_id', userId)
      .select('user_id');
    setSaving(false);
    if (updateError) {
      setError(updateError.code === '42501' ? t('doctorProfile.ownFee.clinicOwned') : t('doctorProfile.ownFee.saveFailed'));
      return;
    }
    if (!data || data.length === 0) {
      setError(t('doctorProfile.ownFee.saveFailed'));
      return;
    }
    setEditing(false);
    setSaved(true);
    await onSaved();
  };

  return (
    <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5" data-testid="independent-fee-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">{t('doctorProfile.ownFee.title')}</h3>
          <p className="mt-1 text-sm text-slate-600">{t('doctorProfile.ownFee.hint')}</p>
        </div>
        {!editing ? (
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setSaved(false);
            }}
            className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-sm font-semibold text-teal-700 transition hover:bg-teal-100"
          >
            {t('doctorProfile.ownFee.edit')}
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="block text-sm font-medium text-slate-600">{t('doctorProfile.ownFee.label')}</span>
            <input
              type="text"
              inputMode="decimal"
              dir="ltr"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              className="mt-1 h-10 w-40 rounded-lg border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </label>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-teal-600 px-4 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? t('doctorProfile.ownFee.saving') : t('doctorProfile.ownFee.save')}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setError(null);
            }}
            disabled={saving}
            className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {t('doctorProfile.ownFee.cancel')}
          </button>
        </div>
      ) : (
        <p className="mt-4 font-mono text-base text-slate-900">
          {fee != null ? formatLocaleCurrency(fee, i18n.language) : t('doctorProfile.ownFee.notSet')}
        </p>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      ) : null}
      {saved ? <p className="mt-3 text-sm text-emerald-700">{t('doctorProfile.ownFee.saved')}</p> : null}
    </div>
  );
};
