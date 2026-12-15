import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { updateOrganizationDetails, type OrganizationDetailsInput } from '../../hooks';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import type { Organization } from '../../types';
import { adminActionErrorMessage } from './admin-errors';

const FIELDS: Array<{ key: keyof OrganizationDetailsInput; max: number; type?: string; ltr?: boolean; multiline?: boolean }> = [
  { key: 'name', max: FORM_FIELD_LIMITS.shortText },
  { key: 'city', max: FORM_FIELD_LIMITS.shortText },
  { key: 'contactName', max: FORM_FIELD_LIMITS.personName },
  { key: 'contactEmail', max: FORM_FIELD_LIMITS.email, type: 'email', ltr: true },
  { key: 'notes', max: FORM_FIELD_LIMITS.clinicalNotes, multiline: true },
];

/**
 * QA-488: edit an organization's details. The card's "Edit" button reloaded the same page;
 * the database now saves the change and writes the old and new values to the audit log.
 */
export const OrgEditDialog = ({
  org,
  onClose,
  onSaved,
}: {
  org: Organization;
  onClose: () => void;
  onSaved: (updated: Organization) => void;
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const baseId = useId();
  const [values, setValues] = useState<OrganizationDetailsInput>({
    name: org.name,
    city: org.city ?? '',
    contactName: org.primary_contact_name ?? '',
    contactEmail: org.primary_contact_email ?? '',
    notes: org.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!values.name.trim()) {
      setError(t('admin.portal.errors.orgNameRequired'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateOrganizationDetails(org.id, values);
      busyRef.current = false;
      onSaved(updated);
    } catch (caught) {
      busyRef.current = false;
      setError(adminActionErrorMessage(caught, t));
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm sm:items-center">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(event) => void save(event)}
        className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 text-start shadow-2xl"
      >
        <h3 id={titleId} className="text-lg font-bold text-slate-900">
          {t('admin.portal.orgs.edit.title', { name: org.name })}
        </h3>
        {FIELDS.map((field) => {
          const id = `${baseId}-${field.key}`;
          const common = {
            id,
            value: values[field.key],
            maxLength: field.max,
            dir: field.ltr ? 'ltr' : undefined,
            className: 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm',
            onChange: (event: { target: { value: string } }) =>
              setValues((current) => ({ ...current, [field.key]: event.target.value })),
          };
          return (
            <div key={field.key}>
              <label htmlFor={id} className="text-sm font-semibold text-slate-700">
                {t(`admin.portal.orgs.edit.${field.key}`)}
              </label>
              {field.multiline ? <textarea rows={3} {...common} /> : <input type={field.type ?? 'text'} {...common} />}
            </div>
          );
        })}
        <p className="text-xs text-slate-400">{t('admin.portal.orgs.edit.note')}</p>
        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {t('admin.portal.users.change.cancel')}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="flex-1 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
          >
            {busy ? t('admin.portal.users.change.saving') : t('admin.portal.orgs.edit.save')}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};
