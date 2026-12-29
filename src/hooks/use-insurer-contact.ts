import { supabase } from '../lib/supabase';
import { normalizeWebsite, type InsurerContact, type InsurerContactForm } from '../lib/insurer-contact';
import { useQuery } from './use-query';

/** QA-640: what the insurer portal reads: its details, and whether patients can see them. */
export interface OwnInsurerContact extends InsurerContact {
  linked: boolean;
}

const asObject = <T,>(data: unknown): T => {
  // An empty answer is a failure, never "no details" (the functions always return an object).
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('No contact details were returned.');
  return data as T;
};

export function useInsurerContactDetails(organizationId: string | null | undefined) {
  return useQuery<OwnInsurerContact | null>(async () => {
    if (!organizationId) return null;
    const { data, error } = await supabase.rpc('insurance_contact_details', { p_organization_id: organizationId });
    if (error) throw new Error(error.message);
    return asObject<OwnInsurerContact>(data);
  }, [organizationId]);
}

export async function saveInsurerContactDetails(organizationId: string, form: InsurerContactForm): Promise<OwnInsurerContact> {
  const { data, error } = await supabase.rpc('insurance_save_contact_details', {
    p_organization_id: organizationId,
    p_phone: form.phone.trim() || null,
    p_email: form.email.trim() || null,
    p_website: normalizeWebsite(form.website) || null,
    p_hours: form.hours.trim() || null,
  });
  if (error) throw new Error(error.message);
  return asObject<OwnInsurerContact>(data);
}

/** Contact details by the id of the patient's own insurance record; only links an admin confirmed. */
export function usePatientInsurerContacts(userId: string | null | undefined) {
  return useQuery<Record<string, InsurerContact>>(async () => {
    if (!userId) return {};
    const { data, error } = await supabase.rpc('patient_insurer_contacts');
    if (error) throw new Error(error.message);
    return asObject<Record<string, InsurerContact>>(data);
  }, [userId]);
}

export interface InsurerCompanyLink {
  key: string;
  name: string;
  plans: number;
  patients: number;
  confirmed_at: string | null;
  insurer: { id: string; name: string; status: string; has_details: boolean } | null;
  suggestion: { id: string; name: string } | null;
}

export interface InsurerCompanyLinks {
  companies: InsurerCompanyLink[];
  insurers: Array<{ id: string; name: string }>;
}

export function useAdminInsurerCompanyLinks() {
  return useQuery<InsurerCompanyLinks>(async () => {
    const { data, error } = await supabase.rpc('admin_insurer_company_links');
    if (error) throw new Error(error.message);
    const result = asObject<InsurerCompanyLinks>(data);
    if (!Array.isArray(result.companies) || !Array.isArray(result.insurers)) throw new Error('No insurer links were returned.');
    return result;
  }, []);
}

/** Confirms a link, or removes it when organizationId is null. */
export async function setInsurerCompanyLink(companyName: string, organizationId: string | null): Promise<void> {
  const { data, error } = await supabase.rpc('admin_set_insurer_company_link', {
    p_company_name: companyName,
    p_organization_id: organizationId,
  });
  if (error) throw new Error(error.message);
  if (asObject<{ organization_id: string | null }>(data).organization_id !== organizationId) {
    throw new Error('The link was not saved.');
  }
}
