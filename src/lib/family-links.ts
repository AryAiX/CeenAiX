import { supabase } from './supabase';

export const FAMILY_RELATIONSHIPS = ['spouse', 'parent', 'child', 'sibling', 'other'] as const;
export type FamilyRelationship = (typeof FAMILY_RELATIONSHIPS)[number];

export interface FamilyOverview {
  can_link: 'ok' | 'no_birth_date' | 'under_18' | 'not_available';
  members: { id: string; name: string; relationship: FamilyRelationship; since: string }[];
  incoming: { id: string; name: string; email: string; relationship: FamilyRelationship; expires_at: string }[];
  sent: { id: string; email: string; relationship: FamilyRelationship; expires_at: string }[];
}

export interface FamilyVisit {
  at: string;
  clinic: string | null;
  clinic_ar: string | null;
}

const KNOWN_REASONS = [
  'no_birth_date',
  'under_18',
  'not_available',
  'no_email',
  'bad_email',
  'own_email',
  'already_linked',
  'limit_reached',
  'not_found',
] as const;

/** The database answers with a short reason; anything else is "failed", with no raw text on the page. */
export const familyErrorReason = (error: unknown): (typeof KNOWN_REASONS)[number] | 'failed' => {
  const message = (error as { message?: unknown } | null)?.message;
  return KNOWN_REASONS.find((reason) => reason === message) ?? 'failed';
};

/** QA-646 (B-M02): links, requests to answer and requests sent. An empty answer is a failure, not "none". */
export const fetchFamilyOverview = async (): Promise<FamilyOverview> => {
  const { data, error } = await supabase.rpc('patient_family_overview');
  if (error) throw error;
  if (!data) throw new Error('No family answer.');
  return data as unknown as FamilyOverview;
};

export const fetchFamilyVisits = async (id: string): Promise<FamilyVisit[]> => {
  const { data, error } = await supabase.rpc('patient_family_appointments', { p_id: id });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('No visits answer.');
  return data as unknown as FamilyVisit[];
};

export const requestFamilyLink = async (email: string, relationship: FamilyRelationship): Promise<void> => {
  const { error } = await supabase.rpc('patient_family_request', { p_email: email, p_relationship: relationship });
  if (error) throw error;
};

export const answerFamilyRequest = async (id: string, accept: boolean): Promise<void> => {
  const { error } = await supabase.rpc('patient_family_answer', { p_id: id, p_accept: accept });
  if (error) throw error;
};

export const removeFamilyLink = async (id: string): Promise<void> => {
  const { error } = await supabase.rpc('patient_family_remove', { p_id: id });
  if (error) throw error;
};
