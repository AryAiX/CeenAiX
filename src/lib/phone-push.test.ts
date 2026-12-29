import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: { rpc: vi.fn() } }));

import { PUSH_STATUS_EVENT, forgetPhonePush, turnOffPhonePush, turnOnPhonePush } from './phone-push';
import { supabase } from './supabase';

// The app's own check of our message, compiled here because the website's CI doesn't install the app's packages.
let parsePushMessage: (data: string) => { on: boolean; language: string } | null;
beforeAll(async () => {
  const { outputText } = ts.transpileModule(readFileSync('mobile/src/push-message.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const app = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
  ({ parsePushMessage } = app);
});

const TOKEN = 'a'.repeat(64);
const postMessage = vi.fn();
const asked = () => postMessage.mock.calls.map(([message]) => parsePushMessage(message as string));
const phoneAnswers = (token: string | null, permission = 'granted') =>
  window.dispatchEvent(new CustomEvent(PUSH_STATUS_EVENT, { detail: { permission, token } }));
const calls = () => vi.mocked(supabase.rpc).mock.calls as unknown as Array<[string, Record<string, string>]>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  window.ReactNativeWebView = { postMessage };
  window.CeenAiXApp = { platform: 'ios', push: true };
  vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
});
afterEach(async () => {
  vi.useRealTimers();
  turnOffPhonePush();
  await settle();
  delete window.ReactNativeWebView;
  delete window.CeenAiXApp;
  vi.clearAllMocks();
});

describe('Push on this phone (QA-632)', () => {
  it('asks the app, then saves the address it answers with', async () => {
    turnOnPhonePush('ar-AE');
    expect(asked()).toEqual([{ on: true, language: 'ar' }]);
    expect(supabase.rpc).not.toHaveBeenCalled();

    phoneAnswers(TOKEN);
    await settle();
    expect(calls()).toEqual([['register_push_device', { p_token: TOKEN, p_platform: 'ios', p_language: 'ar' }]]);
  });

  it('saves nothing when the person said no', async () => {
    turnOnPhonePush('en');
    phoneAnswers(null, 'denied');
    await settle();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('signing out: the server forgets the phone first, then the phone is turned off', async () => {
    turnOnPhonePush('en');
    phoneAnswers(TOKEN);
    await settle();
    postMessage.mockClear();
    vi.mocked(supabase.rpc).mockImplementation((async () => {
      expect(postMessage).not.toHaveBeenCalled();
      return { data: null, error: null };
    }) as never);

    await forgetPhonePush();
    expect(calls()[1]).toEqual(['unregister_push_device', { p_token: TOKEN }]);
    expect(asked()).toEqual([{ on: false, language: 'en' }]);
  });

  it('an answer that comes after the sign-out does not save the phone again', async () => {
    turnOnPhonePush('en');
    await forgetPhonePush();
    phoneAnswers(TOKEN);
    await settle();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('a dead connection holds a sign-out for 3 seconds at most, and the phone is still turned off', async () => {
    turnOnPhonePush('en');
    phoneAnswers(TOKEN);
    await settle();
    postMessage.mockClear();
    vi.useFakeTimers();
    vi.mocked(supabase.rpc).mockReturnValue(new Promise(() => undefined) as never);
    const done = vi.fn();
    void forgetPhonePush().then(done);
    await vi.advanceTimersByTimeAsync(2900);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalled();
    expect(asked()).toEqual([{ on: false, language: 'en' }]);
  });

  it('does nothing in a browser or in an app without push', async () => {
    window.CeenAiXApp = { platform: 'ios', medicineReminders: true };
    turnOnPhonePush('en');
    await forgetPhonePush();
    delete window.ReactNativeWebView;
    turnOnPhonePush('en');
    turnOffPhonePush();
    expect(postMessage).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('the app refuses anything else', () => {
    expect(parsePushMessage('{"type":"ceenaix:push","on":"yes"}')).toBeNull();
    expect(parsePushMessage('{"type":"ceenaix:save-file","on":true}')).toBeNull();
    expect(parsePushMessage('null')).toBeNull();
    expect(parsePushMessage('not json')).toBeNull();
  });

  it('the app and the sender use the same Android channel and the same tap', () => {
    const app = readFileSync('mobile/src/push.ts', 'utf8') + readFileSync('mobile/src/notifications.ts', 'utf8');
    const sender = readFileSync('supabase/functions/_shared/push.ts', 'utf8');
    expect(app).toContain("CHANNEL_ID = 'updates'");
    expect(sender).toContain("PUSH_CHANNEL_ID = 'updates'");
    expect(app).toContain("open === 'notifications'");
    expect(sender).toContain("open: 'notifications'");
  });
});
