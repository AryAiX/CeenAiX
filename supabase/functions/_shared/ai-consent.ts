// Must match AI_DATA_CONSENT_VERSION in src/lib/ai-consent.ts.
export const AI_DATA_CONSENT_VERSION = '2026-11-30';

export const AI_CONSENT_REQUIRED_CODE = 'ai_consent_required';

export const AI_CONSENT_REQUIRED_MESSAGE =
  'Please allow the AI assistant to use your information before sending messages.';

export const hasAiDataConsent = (user: { user_metadata?: Record<string, unknown> | null } | null): boolean => {
  const metadata = user?.user_metadata ?? {};
  return metadata.ai_data_consent_version === AI_DATA_CONSENT_VERSION && Boolean(metadata.ai_data_consent_at);
};
