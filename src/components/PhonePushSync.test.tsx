import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
let auth: { user: { id: string } | null; role: string | null; profile: { notification_preferences: Record<string, unknown> } | null };
vi.mock('../lib/auth-context', () => ({ useAuth: () => auth }));

import i18n from '../i18n';
import { PhonePushSync } from './PhonePushSync';

const postMessage = vi.fn();
const sent = () => postMessage.mock.calls.map(([message]) => JSON.parse(message as string) as { on: boolean; language: string });

beforeEach(() => {
  window.ReactNativeWebView = { postMessage };
  window.CeenAiXApp = { platform: 'ios', push: true };
  vi.stubEnv('VITE_PUSH_NOTIFICATIONS_ENABLED', 'true');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Push follows the signed-in patient (QA-632)', () => {
  it('turns on when the app opens, comes back to the front, and changes language', async () => {
    auth = { user: { id: 'patient-1' }, role: 'patient', profile: { notification_preferences: {} } };
    render(<PhonePushSync />);
    expect(sent()).toEqual([expect.objectContaining({ on: true, language: 'en' })]);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(sent()).toHaveLength(2);
    await act(() => i18n.changeLanguage('ar'));
    expect(sent()[2]).toMatchObject({ on: true, language: 'ar' });
  });

  it('a patient who switched push off is not asked, until it is switched on', () => {
    auth = { user: { id: 'patient-1' }, role: 'patient', profile: { notification_preferences: { push: false } } };
    const { rerender } = render(<PhonePushSync />);
    expect(sent()).toEqual([]);
    auth = { ...auth, profile: { notification_preferences: { push: true } } };
    rerender(<PhonePushSync />);
    expect(sent()).toEqual([expect.objectContaining({ on: true })]);
  });

  it('asks no phone for permission until push is switched on for this environment', () => {
    vi.stubEnv('VITE_PUSH_NOTIFICATIONS_ENABLED', '');
    auth = { user: { id: 'patient-1' }, role: 'patient', profile: { notification_preferences: {} } };
    render(<PhonePushSync />);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('waits for the profile, and leaves push on when a session merely ended', () => {
    auth = { user: { id: 'patient-1' }, role: 'patient', profile: null };
    const { rerender } = render(<PhonePushSync />);
    auth = { user: null, role: null, profile: null };
    rerender(<PhonePushSync />);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('someone who is not a patient turns it off on this phone', () => {
    auth = { user: { id: 'doctor-1' }, role: 'doctor', profile: { notification_preferences: {} } };
    render(<PhonePushSync />);
    expect(sent()).toEqual([expect.objectContaining({ on: false })]);
  });
});
