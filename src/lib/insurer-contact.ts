/** QA-640 (B-M04): the contact details an insurer keeps and its patients see. */
export interface InsurerContact {
  phone: string | null;
  email: string | null;
  website: string | null;
  hours: string | null;
  updated_at: string | null;
}

export interface InsurerContactForm {
  phone: string;
  email: string;
  website: string;
  hours: string;
}

export const INSURER_CONTACT_LIMITS = { phone: 25, email: 254, website: 200, hours: 200 } as const;

export type InsurerContactProblem = 'phone' | 'email' | 'website';

/** "www.insurer.ae" is saved as "https://www.insurer.ae"; other schemes are left for the check to refuse. */
export const normalizeWebsite = (value: string): string => {
  const text = value.trim();
  return !text || /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
};

/** The same rules as insurance_save_contact_details, so a mistake shows before saving. */
export const insurerContactProblems = (form: InsurerContactForm): InsurerContactProblem[] => {
  const phone = form.phone.trim();
  const digits = phone.replace(/[^0-9]/g, '').length;
  const email = form.email.trim();
  const website = normalizeWebsite(form.website);
  const problems: InsurerContactProblem[] = [];
  if (phone && (!/^\+?[0-9() -]{3,25}$/.test(phone) || digits < 3 || digits > 15)) problems.push('phone');
  if (email && !/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(email)) problems.push('email');
  if (website && !/^https:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}(\/[^\s<>"@]*)?$/.test(website)) problems.push('website');
  return problems;
};

/** A dialable address: the saved number may have spaces, brackets and dashes. */
export const telHref = (phone: string): string => `tel:${phone.replace(/[^0-9+]/g, '')}`;

/** Only an https address becomes a link, whatever was saved. */
export const safeWebsite = (website: string | null): string | null => (website?.startsWith('https://') ? website : null);
