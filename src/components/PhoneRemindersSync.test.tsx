import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
let auth: { user: { id: string } | null; role: string | null };
vi.mock('../lib/auth-context', () => ({ useAuth: () => auth }));

import i18n from '../i18n';
import { supabase } from '../lib/supabase';
import { PhoneRemindersSync } from './PhoneRemindersSync';

const postMessage = vi.fn();
const sent = () => postMessage.mock.calls.map(([message]) => JSON.parse(message as string) as { times: string[]; language: string });

beforeEach(() => {
  window.ReactNativeWebView = { postMessage };
  window.CeenAiXApp = { platform: 'ios', medicineReminders: true };
  vi.mocked(supabase.from).mockImplementation((() =>
    createSupabaseQueryBuilder({ data: [{ remind_at: '08:00:00' }], error: null })) as never);
});
afterEach(async () => {
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Phone reminders follow the signed-in patient (QA-631)', () => {
  it('sends the times when the app opens, comes back to the front, and changes language', async () => {
    auth = { user: { id: 'patient-1' }, role: 'patient' };
    render(<PhoneRemindersSync />);
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ times: ['08:00'], language: 'en' });

    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(sent()).toHaveLength(2));

    await act(() => i18n.changeLanguage('ar'));
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2].language).toBe('ar');
  });

  it('a session that ended leaves the reminders ringing', () => {
    auth = { user: null, role: null };
    render(<PhoneRemindersSync />);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('someone who is not a patient turns them off on this phone', () => {
    auth = { user: { id: 'doctor-1' }, role: 'doctor' };
    render(<PhoneRemindersSync />);
    expect(sent()).toEqual([expect.objectContaining({ times: [] })]);
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
