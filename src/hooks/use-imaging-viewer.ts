import { supabase } from '../lib/supabase';
import { useQuery } from './use-query';

/** QA-641 (B-L09): the image viewer link of one study, for its lab and the ordering doctor. */
export interface ImagingViewerLink {
  url: string | null;
  updated_at: string | null;
  can_edit: boolean;
  /** The addresses a super admin allowed for the lab; only its staff get them. */
  addresses: string[];
}

export interface LabViewerAddresses {
  id: string;
  name: string;
  is_active: boolean;
  addresses: Array<{ host: string; added_at: string; links: number }>;
}

const asLink = (data: unknown): ImagingViewerLink => {
  const link = data as ImagingViewerLink | null;
  // An empty answer is a failure, never "no link" (the function always returns an object).
  if (!link || typeof link !== 'object' || !Array.isArray(link.addresses)) throw new Error('No viewer link was returned.');
  return link;
};

export function useImagingViewerLink(studyId: string | null | undefined) {
  return useQuery<ImagingViewerLink | null>(async () => {
    if (!studyId) return null;
    const { data, error } = await supabase.rpc('imaging_viewer_link', { p_study_id: studyId });
    if (error) throw new Error(error.message);
    return asLink(data);
  }, [studyId]);
}

/** Saves the link, or removes it when url is null. */
export async function setImagingViewerLink(studyId: string, url: string | null): Promise<ImagingViewerLink> {
  const wanted = url?.trim() || null;
  const { data, error } = await supabase.rpc('lab_set_imaging_viewer_link', { p_study_id: studyId, p_url: wanted });
  if (error) throw new Error(error.message);
  const saved = asLink(data);
  if (saved.url !== wanted) throw new Error('The viewer link was not saved.');
  return saved;
}

export function useAdminLabViewerAddresses() {
  return useQuery<LabViewerAddresses[]>(async () => {
    const { data, error } = await supabase.rpc('admin_lab_viewer_addresses');
    if (error) throw new Error(error.message);
    const labs = (data as { labs?: LabViewerAddresses[] } | null)?.labs;
    if (!Array.isArray(labs)) throw new Error('No labs were returned.');
    return labs;
  }, []);
}

export async function setLabViewerAddress(labId: string, host: string, allowed: boolean): Promise<string> {
  const { data, error } = await supabase.rpc('admin_set_lab_viewer_address', { p_lab_id: labId, p_host: host, p_allowed: allowed });
  if (error) throw new Error(error.message);
  const saved = data as { host?: string; allowed?: boolean } | null;
  if (!saved?.host || saved.allowed !== allowed) throw new Error('The viewer address was not saved.');
  return saved.host;
}
