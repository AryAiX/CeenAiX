import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { normalizeAdminSearch, type AdminDoctorListRow } from '../../hooks';
import { supabase } from '../../lib/supabase';
import type { AdminUserRow, Organization } from '../../types';

/**
 * QA-612 (B-A11): one search box in the admin top bar. QA-524 removed the old box because it
 * searched nothing. This one finds doctors, organizations and patients by name with the same
 * searches the pages use, shows the first few of each, and opens the page with the search filled.
 */
export const FRAME_SEARCH_MIN_LENGTH = 2;
export const FRAME_SEARCH_LIMIT = 5;

export type FrameSearchPage = 'doctors' | 'organizations' | 'patients';

export interface FrameSearchGroup<Row> {
  rows: Row[];
  total: number;
}

export interface FrameSearchResult {
  doctors: FrameSearchGroup<AdminDoctorListRow>;
  patients: FrameSearchGroup<AdminUserRow>;
}

/** The term the box searches for, or '' when it is too short to search. */
export const frameSearchTerm = (value: string) => {
  const term = normalizeAdminSearch(value);
  return term.length >= FRAME_SEARCH_MIN_LENGTH ? term : '';
};

const firstPage = async <Row,>(rpcName: string, params: Record<string, unknown>): Promise<FrameSearchGroup<Row>> => {
  const { data, error } = await supabase.rpc(rpcName, { ...params, p_limit: FRAME_SEARCH_LIMIT, p_offset: 0 });
  if (error) throw error;
  const payload = (data ?? {}) as { total?: number; rows?: Row[] };
  return { total: Number(payload.total ?? 0), rows: (payload.rows ?? []).slice(0, FRAME_SEARCH_LIMIT) };
};

/** Doctors and patients from the database (the super-admin list functions check the caller). */
export const searchAdminFrame = async (term: string): Promise<FrameSearchResult> => {
  const [doctors, patients] = await Promise.all([
    firstPage<AdminDoctorListRow>('admin_list_doctors_page', { p_search: term, p_licence: null, p_specialty: null }),
    firstPage<AdminUserRow>('admin_list_users_page', { p_search: term, p_role: 'patient' }),
  ]);
  return { doctors, patients };
};

/** Organizations already loaded by the admin frame, matched by name, city or short name. */
export const matchOrganizations = (organizations: Organization[], term: string): FrameSearchGroup<Organization> => {
  const query = normalizeAdminSearch(term).toLowerCase();
  if (!query) return { rows: [], total: 0 };
  const matches = organizations
    .filter(
      (org) =>
        org.name.toLowerCase().includes(query) ||
        (org.city ?? '').toLowerCase().includes(query) ||
        org.slug.toLowerCase().includes(query)
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return { rows: matches.slice(0, FRAME_SEARCH_LIMIT), total: matches.length };
};

/** The page to open, with its search filled. */
export const frameSearchHref = (page: FrameSearchPage, term: string) => `/admin/${page}?q=${encodeURIComponent(term)}`;

/**
 * A page opened from the top-bar search fills its own search with ?q= and then takes it out of
 * the address, so the same search can be opened again.
 */
export function useSearchFromLink(apply: (term: string) => void) {
  const [params, setParams] = useSearchParams();
  const linked = params.get('q');
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });
  useEffect(() => {
    if (linked === null) return;
    applyRef.current(linked);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('q');
        return next;
      },
      { replace: true }
    );
  }, [linked, setParams]);
}
