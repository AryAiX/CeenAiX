/**
 * QA-634: the email switches stay "Coming soon" until VITE_EMAIL_NOTIFICATIONS_ENABLED=true. Set it when the
 * sender is turned on for the environment (docs/runbooks/email-notifications.md); before that no email is sent.
 */
export const isEmailNotificationsEnabled = (): boolean => import.meta.env.VITE_EMAIL_NOTIFICATIONS_ENABLED === 'true';
