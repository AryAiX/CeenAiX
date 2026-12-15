import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminPagedList } from '../../hooks/use-admin-paged-list';

/**
 * QA-497: a search box and a drop-down that shows the first 50 matches from a paged admin
 * list (the "link a doctor" form listed every clinic and every doctor without a clinic).
 * The chosen row stays chosen while the admin searches for something else.
 */
export function AdminSearchPicker<Row extends Record<string, unknown>>({
  label,
  searchLabel,
  searchPlaceholder,
  chooseLabel,
  useList,
  rowKey,
  optionLabel,
  value,
  onChange,
}: {
  label: string;
  searchLabel: string;
  searchPlaceholder: string;
  chooseLabel: string;
  useList: (search: string) => AdminPagedList<Row>;
  rowKey: keyof Row;
  optionLabel: (row: Row) => string;
  value: Row | null;
  onChange: (row: Row | null) => void;
}) {
  const { t } = useTranslation('common');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const list = useList(debouncedSearch);

  const idOf = (row: Row) => String(row[rowKey]);
  const chosenId = value ? idOf(value) : '';
  const chosenListed = value ? list.rows.some((row) => idOf(row) === chosenId) : false;

  return (
    <div className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={searchLabel}
        placeholder={searchPlaceholder}
        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
      />
      <select
        required
        aria-label={label}
        value={chosenId}
        onChange={(event) => {
          const id = event.target.value;
          if (!id) return onChange(null);
          onChange(list.rows.find((row) => idOf(row) === id) ?? value);
        }}
        className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2"
      >
        <option value="">{list.loading ? t('admin.portal.clinics.picker.loading') : chooseLabel}</option>
        {value && !chosenListed ? <option value={chosenId}>{optionLabel(value)}</option> : null}
        {list.rows.map((row) => (
          <option key={idOf(row)} value={idOf(row)}>
            {optionLabel(row)}
          </option>
        ))}
      </select>
      {list.error ? (
        <p role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-rose-700">
          {t('admin.portal.clinics.picker.loadFailed')}
          <button type="button" onClick={list.refetch} className="font-semibold underline">
            {t('admin.portal.doctors.list.retry')}
          </button>
        </p>
      ) : !list.loading && list.total === 0 ? (
        <p className="mt-1 text-xs text-slate-500">{t('admin.portal.clinics.picker.noMatch')}</p>
      ) : list.total > list.rows.length ? (
        <p className="mt-1 text-xs text-slate-500">
          {t('admin.portal.clinics.picker.narrow', { shown: list.rows.length, count: list.total })}
        </p>
      ) : null}
    </div>
  );
}
