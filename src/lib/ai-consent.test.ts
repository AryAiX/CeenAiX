import type { User } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { AI_DATA_CONSENT_VERSION, hasAiDataConsent } from './ai-consent';

const userWith = (metadata: Record<string, unknown>) => ({ user_metadata: metadata }) as unknown as User;

describe('hasAiDataConsent', () => {
  it('is false without a user or consent metadata', () => {
    expect(hasAiDataConsent(null)).toBe(false);
    expect(hasAiDataConsent(userWith({}))).toBe(false);
  });

  it('is true for the current consent version', () => {
    expect(
      hasAiDataConsent(
        userWith({ ai_data_consent_version: AI_DATA_CONSENT_VERSION, ai_data_consent_at: '2026-11-30T00:00:00Z' })
      )
    ).toBe(true);
  });

  it('is false for an older version or after withdrawal', () => {
    expect(
      hasAiDataConsent(userWith({ ai_data_consent_version: '2020-01-01', ai_data_consent_at: '2020-01-01T00:00:00Z' }))
    ).toBe(false);
    expect(hasAiDataConsent(userWith({ ai_data_consent_version: null, ai_data_consent_at: null }))).toBe(false);
  });
});
