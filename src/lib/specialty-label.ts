import type { TFunction } from 'i18next';

const slugOf = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Doctor specialties are saved in English ("Family Medicine"). In Arabic, show the Arabic name
 * when we have one; anything we do not know stays exactly as saved.
 */
export const specialtyLabel = (t: TFunction, language: string, value: string): string => {
  if (!language.startsWith('ar')) return value;
  return value
    .split(/\s*,\s*/)
    .map((part) => {
      const slug = slugOf(part);
      if (!slug) return part;
      const key = `patientUi.specialties.${slug}`;
      const label = t(key);
      return label === key ? part : label;
    })
    .join('، ');
};
