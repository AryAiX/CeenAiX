import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';

vi.mock('./supabase', () => ({ supabase: { from: vi.fn() } }));

import { clearPhoneReminders, syncPhoneReminders, validReminderTime } from './medication-reminders';
import { openPhoneNotificationSettings } from './phone-reminders';
import { supabase } from './supabase';

// The app's own check of our messages. It is compiled here, because the website's CI doesn't install
// the app's packages, which mobile/tsconfig.json needs.
let parseMedicineRemindersMessage: (data: string) => { times: string[]; language: string } | null;
let isOpenSettingsMessage: (data: string) => boolean;
beforeAll(async () => {
  const { outputText } = ts.transpileModule(readFileSync('mobile/src/medicine-reminders-message.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const app = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
  ({ parseMedicineRemindersMessage, isOpenSettingsMessage } = app);
});

const postMessage = vi.fn();
const sent = () => postMessage.mock.calls.map(([message]) => message as string);
const answer = (result: { data: unknown; error: unknown }) => {
  const builder = createSupabaseQueryBuilder(result as never);
  vi.mocked(supabase.from).mockReturnValue(builder as never);
  return builder;
};

beforeEach(() => {
  window.ReactNativeWebView = { postMessage };
  window.CeenAiXApp = { platform: 'android', medicineReminders: true };
});
afterEach(() => {
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  vi.clearAllMocks();
});

describe('Medicine reminders on the phone (QA-631)', () => {
  it('sends each time once, only for reminders that are on and prescriptions that are active; the app accepts it', async () => {
    const builder = answer({ data: [{ remind_at: '20:00:00' }, { remind_at: '08:00:00' }, { remind_at: '20:00:00' }], error: null });
    await syncPhoneReminders('patient-1', 'ar-AE');

    expect(builder.eq.mock.calls).toEqual([
      ['patient_id', 'patient-1'],
      ['is_paused', false],
      ['prescription_items.prescriptions.status', 'active'],
      ['prescription_items.prescriptions.is_deleted', false],
    ]);
    expect(sent()).toHaveLength(1);
    expect(parseMedicineRemindersMessage(sent()[0])).toEqual({ times: ['08:00', '20:00'], language: 'ar' });
  });

  it('a failed load leaves the phone as it is', async () => {
    answer({ data: null, error: { message: 'offline' } });
    await expect(syncPhoneReminders('patient-1', 'en')).rejects.toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it('signing out turns reminders off, also when an older load answers later', async () => {
    answer({ data: [{ remind_at: '08:00:00' }], error: null });
    const older = syncPhoneReminders('patient-1', 'en');
    clearPhoneReminders();
    await older;
    expect(sent().map((message) => parseMedicineRemindersMessage(message))).toEqual([{ times: [], language: 'en' }]);
  });

  it('does nothing in a browser or in an app without reminders', async () => {
    answer({ data: [{ remind_at: '08:00:00' }], error: null });
    window.CeenAiXApp = { platform: 'ios' };
    await syncPhoneReminders('patient-1', 'en');
    delete window.ReactNativeWebView;
    await syncPhoneReminders('patient-1', 'en');
    clearPhoneReminders();
    expect(postMessage).not.toHaveBeenCalled();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('the app refuses anything that is not a list of real times', () => {
    const parse = (times: unknown, type = 'ceenaix:medicine-reminders') => parseMedicineRemindersMessage(JSON.stringify({ type, times }));
    expect(parse(['24:00'])).toBeNull();
    expect(parse(['8:00'])).toBeNull();
    expect(parse(['08:00', 5])).toBeNull();
    expect(parse('08:00')).toBeNull();
    expect(parse(['08:00'], 'ceenaix:save-file')).toBeNull();
    expect(parse(Array.from({ length: 49 }, (_, index) => `${String(index % 24).padStart(2, '0')}:${index < 24 ? '00' : index < 48 ? '30' : '45'}`))).toBeNull();
    expect(parseMedicineRemindersMessage('not json')).toBeNull();
    expect(parse([])).toEqual({ times: [], language: 'en' });
  });

  it('opens the phone settings', () => {
    openPhoneNotificationSettings();
    expect(isOpenSettingsMessage(sent()[0])).toBe(true);
    expect(isOpenSettingsMessage('{"type":"other"}')).toBe(false);
  });

  it('checks a typed time', () => {
    expect(['07:15', '07:15:00', '', '25:00'].map(validReminderTime)).toEqual(['07:15', '07:15', null, null]);
  });
});
