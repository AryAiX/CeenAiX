import { useTranslation } from 'react-i18next';

/** Translated name of a role; falls back to the stored value for a role without a text. */
export const useRoleLabel = () => {
  const { t } = useTranslation();
  return (role: string) => t(`admin.portal.roles.${role}`, { defaultValue: role });
};
