import { describe, expect, it, vi } from 'vitest';
import {
  buildNotificationEmail,
  EMAIL_SUBJECT,
  readEmailConfig,
  sendNotificationEmail,
  type EmailPerson,
} from './notification-email.ts';

const config = { apiKey: 're_test', from: 'CeenAiX <no-reply@mail.ceenaix.com>', siteUrl: 'https://uae.ceenaix.com' };
const person: EmailPerson = { email: 'test.patient@mail.ae', role: 'patient', send_key: 'key-1' };
const send = async (status: number, body: unknown = {}) => {
  const fetchImpl = vi.fn<[string, RequestInit], Promise<Response>>().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const log = vi.fn();
  const outcome = await sendNotificationEmail(person, config, fetchImpl as unknown as typeof fetch, log);
  return { fetchImpl, log, outcome };
};

describe('notification email (QA-634)', () => {
  it('sends one request with only the fixed text and the key that stops doubles', async () => {
    const { fetchImpl, outcome } = await send(200, { id: 'x' });
    expect(outcome).toBe('sent');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_test',
      'Idempotency-Key': 'key-1',
      'User-Agent': expect.any(String),
    });
    expect(JSON.parse(String(init.body))).toEqual({
      from: config.from,
      to: ['test.patient@mail.ae'],
      subject: EMAIL_SUBJECT,
      ...buildNotificationEmail('patient', config.siteUrl),
    });
  });

  it('is in English and Arabic, and opens the right portal', () => {
    const patient = buildNotificationEmail('patient', 'https://uae.ceenaix.com/');
    for (const part of [patient.html, patient.text]) {
      expect(part).toContain('You have a new update');
      expect(part).toContain('لديك تحديث جديد');
      expect(part).toContain('https://uae.ceenaix.com/patient/notifications');
      expect(part).toContain('https://uae.ceenaix.com/patient/settings?section=notifications');
    }
    expect(patient.html).toContain('dir="rtl" lang="ar"');
    expect(buildNotificationEmail('doctor', 'https://uae.ceenaix.com').text).toContain('https://uae.ceenaix.com/doctor/notifications');
  });

  it('tries again later after an error, and stops the batch on a limit or a wrong key', async () => {
    expect((await send(500)).outcome).toBe('failed');
    expect((await send(422)).outcome).toBe('failed');
    for (const status of [401, 403, 429]) expect((await send(status)).outcome).toBe('stop');
    const offline = vi.fn().mockRejectedValue(new TypeError('test.patient@mail.ae'));
    const log = vi.fn();
    expect(await sendNotificationEmail(person, config, offline as unknown as typeof fetch, log)).toBe('failed');
    expect(log).toHaveBeenCalledWith('resend TypeError');
  });

  it('never logs the address or the key', async () => {
    const { log } = await send(422, { message: 'Invalid `to`: test.patient@mail.ae' });
    expect(log.mock.calls).toEqual([['resend 422']]);
  });

  it('without a key or a site address nothing can be sent', () => {
    const env: Record<string, string> = { RESEND_API_KEY: 're_test', SITE_URL: 'https://uae.ceenaix.com' };
    expect(readEmailConfig((name) => env[name])).toEqual(config);
    expect(readEmailConfig((name) => ({ ...env, RESEND_API_KEY: ' ' })[name])).toBeNull();
    expect(readEmailConfig((name) => ({ ...env, SITE_URL: '' })[name])).toBeNull();
  });
});
