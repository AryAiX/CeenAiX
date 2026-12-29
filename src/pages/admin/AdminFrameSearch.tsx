import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { Organization } from '../../types';
import {
  FRAME_SEARCH_MIN_LENGTH,
  frameSearchHref,
  frameSearchTerm,
  matchOrganizations,
  searchAdminFrame,
  type FrameSearchPage,
  type FrameSearchResult,
} from './frame-search';
import { normalizeAdminSearch } from '../../hooks';

const S = 'admin.portal.frame.search';

type Answer = { term: string; result: FrameSearchResult | null; failed: boolean };

/** QA-612 (B-A11): the admin top-bar search for doctors, organizations and patients. */
export function AdminFrameSearch({ organizations }: { organizations: Organization[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<Answer>({ term: '', result: null, failed: false });
  const [retryKey, setRetryKey] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(frameSearchTerm(text)), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    if (!term) return;
    const requestId = ++requestRef.current;
    searchAdminFrame(term)
      .then((result) => {
        if (requestId === requestRef.current) setAnswer({ term, result, failed: false });
      })
      .catch((caught) => {
        if (requestId !== requestRef.current) return;
        console.error('[admin] top-bar search failed:', caught);
        setAnswer({ term, result: null, failed: true });
      });
  }, [term, retryKey]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const orgs = useMemo(() => matchOrganizations(organizations, term), [organizations, term]);
  const typed = normalizeAdminSearch(text);
  const tooShort = typed.length > 0 && typed.length < FRAME_SEARCH_MIN_LENGTH;
  const current = term && answer.term === term && typed === term ? answer : null;
  const loading = Boolean(term) && typed === term && !current;
  const result = current?.result ?? null;

  const go = (page: FrameSearchPage, value: string) => {
    setOpen(false);
    setText('');
    navigate(frameSearchHref(page, value));
  };

  const group = (
    page: FrameSearchPage,
    total: number,
    items: { key: string; name: string; detail: string | null }[]
  ): ReactNode =>
    total > 0 ? (
      <section key={page} aria-label={t(`${S}.groups.${page}`, { count: total })} className="py-1">
        <h3 className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
          {t(`${S}.groups.${page}`, { count: total })}
        </h3>
        <ul>
          {items.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                onClick={() => go(page, item.name)}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-start text-sm hover:bg-slate-100"
              >
                <span className="truncate font-semibold text-slate-800">{item.name}</span>
                {item.detail ? <span className="truncate text-xs text-slate-500">{item.detail}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {total > items.length ? (
          <button
            type="button"
            onClick={() => go(page, term)}
            className="mt-1 w-full rounded-lg px-2 py-1 text-start text-xs font-semibold text-teal-700 hover:bg-teal-50"
          >
            {t(`${S}.seeAll.${page}`, { count: total })}
          </button>
        ) : null}
      </section>
    ) : null;

  const nothing = result && result.doctors.total === 0 && result.patients.total === 0 && orgs.total === 0;

  return (
    <div ref={boxRef} role="search" className="relative min-w-0 max-w-sm flex-1">
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
      <input
        type="search"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
        aria-label={t(`${S}.label`)}
        placeholder={t(`${S}.placeholder`)}
        className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pe-3 ps-9 text-sm focus:bg-white"
      />
      {open && typed ? (
        <div
          role="region"
          aria-label={t(`${S}.results`)}
          className="absolute inset-x-0 top-full z-40 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg"
        >
          {tooShort ? (
            <p className="px-2 py-1.5 text-sm text-slate-500">{t(`${S}.tooShort`, { count: FRAME_SEARCH_MIN_LENGTH })}</p>
          ) : loading || !current ? (
            <p className="px-2 py-1.5 text-sm text-slate-500">{t(`${S}.searching`)}</p>
          ) : current.failed ? (
            <div role="alert" className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm text-rose-700">
              {t(`${S}.failed`)}
              <button
                type="button"
                onClick={() => setRetryKey((key) => key + 1)}
                className="rounded-lg border border-rose-200 px-2 py-1 text-xs font-semibold hover:bg-rose-50"
              >
                {t('admin.portal.doctors.list.retry')}
              </button>
            </div>
          ) : nothing ? (
            <p className="px-2 py-1.5 text-sm text-slate-500">{t(`${S}.none`, { term })}</p>
          ) : result ? (
            <>
              {group(
                'doctors',
                result.doctors.total,
                result.doctors.rows.map((row) => ({ key: row.user_id, name: row.full_name, detail: row.specialization }))
              )}
              {group(
                'organizations',
                orgs.total,
                orgs.rows.map((org) => ({
                  key: org.id,
                  name: org.name,
                  detail: [t(`admin.portal.orgs.kind.${org.kind}`), org.city].filter(Boolean).join(' · '),
                }))
              )}
              {group(
                'patients',
                result.patients.total,
                result.patients.rows.map((row) => ({ key: row.user_id, name: row.full_name || row.email || '—', detail: null }))
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
