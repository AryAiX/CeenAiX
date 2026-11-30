import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';

/** Bump when the disclosure text changes materially so users are asked again. */
export const AI_DATA_CONSENT_VERSION = '2026-11-30';

export const AI_CONSENT_REQUIRED_CODE = 'ai_consent_required';

export interface AiDataConsentMetadata {
  ai_data_consent_version?: string | null;
  ai_data_consent_at?: string | null;
}

export const hasAiDataConsent = (user: Pick<User, 'user_metadata'> | null | undefined): boolean => {
  const metadata = (user?.user_metadata ?? {}) as AiDataConsentMetadata;
  return metadata.ai_data_consent_version === AI_DATA_CONSENT_VERSION && Boolean(metadata.ai_data_consent_at);
};

export async function grantAiDataConsent(): Promise<void> {
  const { error } = await supabase.auth.updateUser({
    data: {
      ai_data_consent_version: AI_DATA_CONSENT_VERSION,
      ai_data_consent_at: new Date().toISOString(),
    } satisfies AiDataConsentMetadata,
  });
  if (error) throw error;
}

export async function withdrawAiDataConsent(): Promise<void> {
  const { error } = await supabase.auth.updateUser({
    data: { ai_data_consent_version: null, ai_data_consent_at: null } satisfies AiDataConsentMetadata,
  });
  if (error) throw error;
}
